package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.artifact.ArtifactDao;
import com.aliyun.autowonder.artifact.DaemonArtifactController;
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
    private record Intent(long dispatch, long workspace, long item, long time, long step, int attempts) {}

    public ListenerRegistration(ListenerRuns runs,ListenerService service,DispatchWorkflowSnapshotStore snapshots,
                                ArtifactDao artifacts,ObjectStorage storage) {
        this.runs=runs;
        this.service=service;
        this.snapshots=snapshots;
        this.artifacts=artifacts;
        this.storage=storage;
    }

    public void capture(DispatchDO d,JSONObject handoff) {
        if (!service.enabled()) return;
        var snapshot = snapshots.find(d.getTenantId(),d.getId());
        if (snapshot==null || snapshot.fencedBy()!=null || !snapshot.document().contains("\"listenerProtocol\"")) return;
        var flow = new JSONObject(snapshot.workflow());
        if (!ListenerGateway.PROTOCOL.equals(flow.get("listenerProtocol"))) return;
        var steps = flow.getJSONArray("steps");
        long now = System.currentTimeMillis();
        for (int n=0;n<steps.size();n++) {
            var step = steps.getJSONObject(n);
            var gate = step.getJSONObject("gatePolicy");
            if (gate==null || !gate.containsKey("listenerBindings")) continue;
            // A final review that instead handed back to an agent or fell back to a human isn't a submission.
            if (n==steps.size()-1 && handoff!=null && !"REQUESTED_HUMAN".equals(handoff.get("reasonCode"))) continue;
            runs.jdbc.update("INSERT INTO listener_registration(dispatch_id,tenant_id,workitem_id,registered_at,next_at,step_id) "
                    + "VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE dispatch_id=dispatch_id",
                    d.getId(),d.getTenantId(),d.getWorkitemId(),now,now,step.getLongValue("id"));
        }
    }

    void drain(long now) {
        var pending = runs.jdbc.query("SELECT dispatch_id,tenant_id,workitem_id,registered_at,step_id,attempts "
                        + "FROM listener_registration WHERE next_at BETWEEN 1 AND ? ORDER BY next_at,dispatch_id,step_id LIMIT 20",
                (rs,n)->new Intent(rs.getLong(1),rs.getLong(2),rs.getLong(3),rs.getLong(4),rs.getLong(5),rs.getInt(6)),now);
        for (var i:pending) {
            if (runs.jdbc.update("UPDATE listener_registration SET next_at=?,attempts=attempts+1 "
                    + "WHERE dispatch_id=? AND step_id=? AND attempts=? AND next_at BETWEEN 1 AND ?",
                    now+60000,i.dispatch,i.step,i.attempts,now)!=1) continue;
            try {
                process(i);
            } catch (RuntimeException unavailable) {
                retry(i,"REGISTRATION_FAILED");
            }
        }
    }

    private record Receipt(long completed,JSONObject data) {}
    private record Batch(JSONObject binding,JSONObject def,ListenerEvidence.Selection rows) {}

    private void process(Intent i) {
        var snapshot = snapshots.find(i.workspace,i.dispatch);
        if (snapshot==null || snapshot.fencedBy()!=null) { finish(i,Set.of(),0); return; }
        var step = new JSONObject(snapshot.workflow()).getJSONArray("steps").toJavaList(JSONObject.class).stream()
                .filter(s->i.step==s.getLongValue("id")).findFirst().orElseThrow();
        // A progress frame may arrive after result acceptance. Match only this dispatch and this completed step.
        var receipts = runs.jdbc.query("SELECT COALESCE(event_time,gmt_create),detail_json FROM dispatch_runtime_event "
                + "WHERE tenant_id=? AND workitem_id=? AND dispatch_id=? AND step_id=? AND event_type='step.completed' "
                + "ORDER BY seq DESC,id DESC LIMIT 1",
                (rs,n)->new Receipt(rs.getTimestamp(1).getTime(),JSON.parseObject(rs.getString(2))),
                i.workspace,i.item,i.dispatch,i.step);
        if (receipts.isEmpty()) { retry(i,"STEP_EVIDENCE_UNCONFIRMED"); return; }
        var receipt = receipts.getFirst();
        var batches = new ArrayList<Batch>();
        List<ListenerEvidence.Document> docs = null;
        for (var binding : step.getJSONObject("gatePolicy").getJSONArray("listenerBindings").toJavaList(JSONObject.class)) {
            var ref = binding.getJSONObject("templateRef");
            var def = service.template(i.workspace,ref).getJSONObject("definition");
            if (!keyTypes(def).isEmpty() && docs==null) {
                docs = documents(i,receipt.data);
                if (docs==null) { retry(i,"EVIDENCE_MISSING_OR_AMBIGUOUS"); return; }
            }
            batches.add(new Batch(binding,def,ListenerEvidence.select(ref.getString("templateKey"),def,docs)));
        }
        runs.tx.executeWithoutResult(tx->register(i,receipt.completed,batches));
    }

    private List<ListenerEvidence.Document> documents(Intent i,JSONObject receipt) {
        Set<String> paths = new LinkedHashSet<>();
        if (receipt!=null && receipt.get("evidenceRefs") instanceof List<?> refs) {
            for (Object ref : refs) {
                if (ref instanceof String path && path.matches("(?i).+\\.(json|md|markdown)")
                        && !path.startsWith("/") && !path.contains("../")) paths.add(DaemonArtifactController.logicalPath(path));
            }
        }
        if (paths.isEmpty()) return List.of();
        require(paths.size()<=32,"evidenceRefs");
        var files = artifacts.listByDispatch(i.workspace,i.dispatch).stream()
                .filter(a->Objects.equals(a.getTenantId(),i.workspace) && Objects.equals(a.getDispatchId(),i.dispatch)
                        && Objects.equals(a.getWorkitemId(),i.item) && "WORKITEM".equals(a.getSourceType()))
                .toList();
        List<ListenerEvidence.Document> docs = new ArrayList<>();
        for (String path : paths) {
            var matches = files.stream().filter(a->path.equals(DaemonArtifactController.logicalPath(a.getName()))).toList();
            if (matches.size()!=1) return null;
            byte[] bytes = storage.get(matches.getFirst().getOssRef(),262144);
            docs.add(new ListenerEvidence.Document(path,new String(bytes,StandardCharsets.UTF_8)));
        }
        return docs;
    }

    private void retry(Intent i,String code) {
        finish(i,Set.of(code),i.attempts<4 ? System.currentTimeMillis()+15000L*(i.attempts+1) : 0);
    }

    private void finish(Intent i,Set<String> codes,long next) {
        var issues = codes.stream().map(code->Map.of("dispatchId",i.dispatch,"stepId",i.step,"code",code)).toList();
        runs.jdbc.update("UPDATE listener_registration SET issues_json=?,next_at=?,status=? "
                + "WHERE dispatch_id=? AND step_id=? AND attempts=?", JSON.toJSONString(issues),next,
                next>0?"PENDING":issues.isEmpty()?"DONE":"FAILED",i.dispatch,i.step,i.attempts+1);
    }

    private void register(Intent i,long completed,List<Batch> batches) {
        // Match the work item lock order of dispatch completion and listener delivery.
        var created = runs.jdbc.queryForObject("SELECT gmt_create FROM workitem WHERE tenant_id=? AND id=? FOR UPDATE",
                java.sql.Timestamp.class,i.workspace,i.item);
        var snapshot = snapshots.find(i.workspace,i.dispatch);
        if (snapshot==null || snapshot.fencedBy()!=null) { finish(i,Set.of(),0); return; }
        Set<String> issues = new LinkedHashSet<>();
        for (var batch : batches) {
            issues.addAll(batch.rows.issues());
            batch.rows.targets().forEach((hash,params)->install(i,created.getTime(),completed,batch,hash,params,issues));
        }
        finish(i,issues,0);
    }

    private void install(Intent i,long created,long completed,Batch batch,String hash,JSONObject params,Set<String> issues) {
        var ref = batch.binding.getJSONObject("templateRef");
        var prior = runs.jdbc.query("SELECT * FROM listener_run WHERE tenant_id=? AND workitem_id=? AND identity_hash=? FOR UPDATE",
                (rs,n)->new ListenerRuns.Run(rs),i.workspace,i.item,hash);
        int version = ref.getIntValue("templateVersion");
        if (prior.isEmpty()) {
            var data = new JSONObject(Map.of("binding",batch.binding,"definition",batch.def,"target",params,"stepId",i.step,
                    "registeredAt",i.time,"workitemCreatedAt",created,"stepCompletedAt",completed,"registrationResult","CREATED"));
            runs.jdbc.update("INSERT INTO listener_run(id,tenant_id,workitem_id,identity_hash,template_key,template_version,"
                            + "dispatch_id,round_no,state_version,state,due_at,payload) VALUES(?,?,?,?,?,?,?,1,1,'ACTIVE',?,?)",
                    "lr-"+UUID.randomUUID(),i.workspace,i.item,hash,ref.getString("templateKey"),version,i.dispatch,
                    i.time+batch.def.getLongValue("defaultIntervalSeconds")*1000L,data.toJSONString());
            return;
        }
        var run = prior.getFirst();
        if (run.dispatch>=i.dispatch) return;
        if ("STOPPED".equals(run.state)) {
            run.data.put("registrationResult","STOPPED");
        } else if (run.templateVersion!=version) {
            issues.add("VERSION_PINNED");
            run.data.put("registrationResult","VERSION_PINNED");
        } else {
            // A delivery refreshes object attributes, never the frozen route, history, start time or next check.
            boolean changed = !run.data.getJSONObject("target").toJSONString().equals(params.toJSONString());
            if (changed) run.invalidateLease();
            run.dispatch=i.dispatch;
            run.round++;
            run.data.put("target",params);
            run.data.put("registrationResult",changed?"UPDATED":"REUSED");
        }
        runs.save(run);
    }
}
