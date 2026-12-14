package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.artifact.ArtifactDao;
import com.aliyun.autowonder.artifact.DaemonArtifactController;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchWorkflowSnapshotStore;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.storage.ObjectStorage;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.*;

import static com.aliyun.autowonder.listener.ListenerRules.*;

/** Freeze intent beside the accepted result. Read the bounded artifact later, never inside that transaction. */
@Component
public class ListenerRegistration {
    private final ListenerRuns runs;
    private final ListenerService service;
    private final DispatchWorkflowSnapshotStore snapshots;
    private final ArtifactDao artifacts;
    private final ObjectStorage storage;
    private record Intent(long dispatch, long workspace, long item, long time, int handoff, int attempts) {}

    public ListenerRegistration(ListenerRuns runs,ListenerService service,DispatchWorkflowSnapshotStore snapshots,
                                ArtifactDao artifacts,ObjectStorage storage) {
        this.runs=runs;
        this.service=service;
        this.snapshots=snapshots;
        this.artifacts=artifacts;
        this.storage=storage;
    }

    public void capture(DispatchDO d, JSONObject handoff) {
        if (!service.enabled()) return;
        var snapshot=snapshots.find(d.getTenantId(),d.getId());
        if (snapshot==null || !snapshot.document().contains("\"listenerProtocol\"") || snapshot.fencedBy()!=null) return;
        // An unknown-agent fallback is not a formal human review.
        int route=handoff==null ? 0 : "HUMAN".equals(handoff.get("targetType"))
                && "REQUESTED_HUMAN".equals(handoff.get("reasonCode")) ? 1 : -1;
        long now=System.currentTimeMillis();
        runs.jdbc.update("INSERT INTO listener_registration(dispatch_id,tenant_id,workitem_id,registered_at,next_at,human_handoff) "
                + "VALUES(?,?,?,?,?,?)",d.getId(),d.getTenantId(),d.getWorkitemId(),now,now,route);
    }

    void drain(long now) {
        var pending=runs.jdbc.query("SELECT dispatch_id,tenant_id,workitem_id,registered_at,human_handoff,attempts "
                        + "FROM listener_registration WHERE next_at BETWEEN 1 AND ? ORDER BY next_at,dispatch_id LIMIT 20",
                (rs,n)->new Intent(rs.getLong(1),rs.getLong(2),rs.getLong(3),rs.getLong(4),rs.getInt(5),rs.getInt(6)),now);
        for (var i:pending) {
            if (runs.jdbc.update("UPDATE listener_registration SET next_at=?,attempts=attempts+1 "
                    + "WHERE dispatch_id=? AND next_at BETWEEN 1 AND ?",now+60000,i.dispatch,now)!=1) continue;
            try {
                var snapshot=snapshots.find(i.workspace,i.dispatch);
                if (snapshot==null || snapshot.fencedBy()!=null) {
                    finish(i,"SOURCE_SUPERSEDED",false);
                    continue;
                }
                var flow=new JSONObject(snapshot.workflow());
                if (i.handoff<0 || (i.handoff==0 && !flow.containsKey("listenerWait"))) {
                    finish(i,null,false);
                    continue;
                }
                if (!completedWithEvidence(i,flow)) {
                    finish(i,"STEP_EVIDENCE_UNCONFIRMED",true);
                    continue;
                }
                if (i.handoff==1 && !flow.getJSONArray("steps").getJSONObject(0).getJSONObject("gatePolicy").containsKey("listenerBindings")) {
                    finish(i,null,false);
                    continue;
                }
                var files=artifacts.listByDispatch(i.workspace,i.dispatch).stream()
                        .filter(a->Objects.equals(a.getTenantId(),i.workspace) && Objects.equals(a.getDispatchId(),i.dispatch)
                                && Objects.equals(a.getWorkitemId(),i.item) && "WORKITEM".equals(a.getSourceType())
                                && "deliverables/delivery-evidence.json".equals(DaemonArtifactController.logicalPath(a.getName())))
                        .toList();
                if (files.size()!=1) {
                    finish(i,"EVIDENCE_MISSING_OR_AMBIGUOUS",true);
                    continue;
                }
                byte[] bytes=storage.get(files.getFirst().getOssRef(),262144);
                var doc=JSON.parseObject(new String(bytes,StandardCharsets.UTF_8));
                runs.tx.executeWithoutResult(tx->register(i,flow,doc));
            } catch (RuntimeException unavailable) {
                finish(i,"REGISTRATION_FAILED",true);
            }
        }
    }

    // TASK_PROGRESS may arrive after the accepted result. Require evidence on the actual
    // completed step; an upload alone (including a pre-approval upload) is not sufficient.
    private boolean completedWithEvidence(Intent i,JSONObject flow) {
        var receipts=runs.jdbc.query("SELECT step_id, detail_json FROM dispatch_runtime_event WHERE tenant_id=? "
                        + "AND workitem_id=? AND dispatch_id=? AND event_type='step.completed' "
                        + "ORDER BY seq DESC,id DESC LIMIT 1",
                (rs,n)->Map.entry(rs.getString(1),JSON.parseObject(rs.getString(2))),i.workspace,i.item,i.dispatch);
        if (receipts.isEmpty()) return false;
        var receipt=receipts.getFirst();
        var step=flow.getJSONArray("steps").toJavaList(JSONObject.class).stream()
                .filter(s->receipt.getKey().equals(s.getString("id"))).findFirst().orElse(null);
        if (step==null) return false;
        if (i.handoff==0 && !receipt.getKey().equals(flow.getJSONObject("listenerWait").getString("previousStepId")))
            return false;
        flow.put("steps",List.of(step));
        if (i.handoff==1 && !step.getJSONObject("gatePolicy").containsKey("listenerBindings")) return true;
        var refs=receipt.getValue().getJSONArray("evidenceRefs");
        return refs!=null && refs.contains("deliverables/delivery-evidence.json");
    }

    private void finish(Intent i,String code,boolean retry) {
        finish(i,code==null ? List.of() : List.of(Map.of("dispatchId",i.dispatch,"code",code)),
                retry && i.attempts<4 ? System.currentTimeMillis() + 15000L*(i.attempts+1) : 0L);
    }

    private void finish(Intent i,List<?> issues,long next) {
        runs.jdbc.update("UPDATE listener_registration SET issues_json=?,next_at=? WHERE dispatch_id=? AND attempts=?",
                JSON.toJSONString(issues),next,i.dispatch,i.attempts+1);
    }

    static boolean matches(JSONObject declaration,JSONObject doc) {
        var when=declaration.getJSONObject("when");
        return when==null || when.entrySet().stream().allMatch(e->Objects.equals(doc.get(e.getKey()),e.getValue()));
    }

    private void register(Intent i,JSONObject flow,JSONObject doc) {
        // Same lock order as dispatch completion. A restarted workflow must not install a stale subscription.
        runs.jdbc.queryForList("SELECT id FROM workitem WHERE tenant_id=? AND id=? FOR UPDATE",i.workspace,i.item);
        var latest=snapshots.find(i.workspace,i.dispatch);
        if (latest==null || latest.fencedBy()!=null) {
            finish(i,"SOURCE_SUPERSEDED",false);
            return;
        }
        List<Map<String,Object>> issues=new ArrayList<>();
        var steps=flow.getJSONArray("steps");
        for (int n=0;n<steps.size();n++) {
            var step=steps.getJSONObject(n);
            var gate=step.getJSONObject("gatePolicy");
            if (gate==null) continue;
            var declarations=declarations(gate);
            var bindings=gate.getJSONArray("listenerBindings");
            if (bindings!=null && i.handoff==1) for (int b=0;b<bindings.size();b++) {
                var binding=bindings.getJSONObject(b);
                var decl=declarations.get(binding.getJSONObject("targets").getString("key"));
                if (decl==null || !matches(decl,doc)) continue;
                bind(i,step.getString("id"),binding,decl,doc,null,issues);
            }
            JSONObject wait=flow.getJSONObject("listenerWait");
            if (wait!=null && n==steps.size()-1 && i.handoff==0) {
                var binding=wait.getJSONObject("gatePolicy").getJSONObject("listenerConfig");
                binding.put("bindingKey","wait-"+wait.getString("id"));
                var decl=declarations.get(binding.getJSONObject("target").getString("key"));
                if (decl==null || !matches(decl,doc)) issues.add(Map.of("dispatchId",i.dispatch,"code","WAIT_EVIDENCE_REQUIRED"));
                else bind(i,wait.getString("id"),binding,decl,doc,wait,issues);
            }
        }
        finish(i,issues,0L);
    }

    private void bind(Intent i, String step, JSONObject binding, JSONObject decl, JSONObject doc, JSONObject wait,
                      List<Map<String,Object>> issues) {
        var key=binding.getString("bindingKey");
        var evidence=doc.getJSONArray("evidence");
        var records=evidence==null ? List.<JSONObject>of() : evidence.toJavaList(JSONObject.class).stream()
                .filter(e->decl.get("kind").equals(e.get("kind")))
                .filter(e->!e.containsKey("key") || decl.get("key").equals(e.get("key"))).toList();
        if (records.isEmpty() || ("one".equals(decl.get("cardinality")) && records.size()!=1)) {
            issues.add(Map.of("dispatchId",i.dispatch,"bindingKey",key,"code","EVIDENCE_CARDINALITY"));
            return;
        }
        JSONObject def=service.template(i.workspace,binding.getJSONObject("templateRef")).getJSONObject("definition");
        Set<String> unique=new HashSet<>();
        for (int index=0;index<records.size();index++) {
            var record=records.get(index);
            try {
                for (Object field:decl.getJSONArray("requiredFields")) {
                    require(record.get(field)!=null && !record.getString(field.toString()).isBlank(),"evidence");
                }
                var params=new JSONObject();
                var mapping=binding.getJSONObject("parameterBindings");
                for (String name:mapping.keySet()) {
                    Object value=record.get(mapping.getJSONObject(name).getString("field"));
                    if (value!=null) params.put(name,value);
                }
                parameters(def,params);
                Map<String,Object> identity=new TreeMap<>();
                if (wait==null) {
                    for (Object name:binding.getJSONObject("targets").getJSONArray("keyFields")) {
                        identity.put(name.toString(),record.get(name));
                    }
                } else identity.put("dispatch",i.dispatch);
                String hash=ListenerService.digest(JSON.toJSONString(List.of(step,key,new TreeMap<>(def.getJSONObject("sourceRef")),identity)));
                require(unique.add(hash),"duplicate");
                install(i,binding,def,params,hash,wait,record);
            } catch (BizException invalid) {
                issues.add(Map.of("dispatchId",i.dispatch,"bindingKey",key,"index",index,"code","EVIDENCE_INVALID"));
            }
        }
    }

    private void install(Intent i,JSONObject binding,JSONObject def,JSONObject params,String hash,JSONObject wait,JSONObject record) {
        JSONObject ref=binding.getJSONObject("templateRef");
        var prior=runs.jdbc.query("SELECT * FROM listener_run WHERE tenant_id=? AND workitem_id=? AND identity_hash=? FOR UPDATE",
                (rs,n)->new ListenerRuns.Run(rs),i.workspace,i.item,hash);
        var data=new JSONObject(Map.of("binding",binding,"definition",def,"target",params,
                "sourceRef",def.get("sourceRef"),"registeredAt",i.time));
        String source=def.getJSONObject("sourceRef").getString("key");
        for (String field:List.of("commit","reviewBaseSha")) {
            if (record.get(field) instanceof String sha && sha.matches("[0-9a-fA-F]{7,64}")) data.put(field,sha);
        }
        String name=ref.getString("templateKey");
        int version=ref.getIntValue("templateVersion");
        if (prior.isEmpty()) {
            long deadline=wait==null ? 0 : i.time+wait.getLongValue("timeoutSeconds")*1000L;
            if (wait!=null) data.put("wait",wait);
            runs.jdbc.update("INSERT INTO listener_run(id,tenant_id,workitem_id,identity_hash,template_key,template_version,"
                            + "source_key,dispatch_id,round_no,state_version,state,due_at,deadline,payload) "
                            + "VALUES(?,?,?,?,?,?,?,?,1,1,?,?,?,?)",
                    "lr-"+UUID.randomUUID(),i.workspace,i.item,hash,name,version,source,i.dispatch,
                    wait==null?"ACTIVE":"WAITING",i.time,deadline,data.toJSONString());
            return;
        }
        var run=prior.getFirst();
        if (run.dispatch>=i.dispatch || "STOPPED".equals(run.state)) return;
        run.round++;
        run.dispatch=i.dispatch;
        run.template=name;
        run.templateVersion=version;
        run.invalidateLease();
        // Existing cursor and original registration boundary survive the next submission.
        data.remove("registeredAt");
        run.data.keySet().removeAll(Set.of("commit","reviewBaseSha"));
        run.data.putAll(data);
        run.due=i.time;
        run.actionAt=0;
        runs.save(run);
    }
}
