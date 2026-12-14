package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.DispatchService;
import com.aliyun.autowonder.dispatch.DispatchStatus;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.Semaphore;

import static com.aliyun.autowonder.listener.ListenerRuns.Run;

/** The database owns due dates, back pressure and leases. Workers hold no lock during remote I/O. */
@Component
class ListenerPump {
    private static final Logger LOG=LoggerFactory.getLogger(ListenerPump.class);
    private final ListenerRuns runs;
    private final ListenerGateway gateway;
    private final ListenerRegistration registration;
    private final ListenerActions actions;
    private final WorkitemDao items;
    private final DispatchDao dispatches;
    private final DispatchService delivery;
    private final Semaphore workers=new Semaphore(64);
    private final Semaphore sweep=new Semaphore(1);

    ListenerPump(ListenerRuns runs,ListenerGateway gateway,ListenerRegistration registration,
                 ListenerActions actions,WorkitemDao items,DispatchDao dispatches,DispatchService delivery) {
        this.runs=runs;
        this.gateway=gateway;
        this.registration=registration;
        this.actions=actions;
        this.items=items;
        this.dispatches=dispatches;
        this.delivery=delivery;
    }

    @Scheduled(fixedDelayString="${autowonder.listener.tick-ms:2000}")
    public void tick() {
        if (!gateway.enabled() || !sweep.tryAcquire()) return;
        Thread.startVirtualThread(()->{
            try {
                long now=System.currentTimeMillis();
                registration.drain(now);
                deliver(now);
                poll(now);
            } catch (RuntimeException failed) {
                LOG.warn("listener sweep unavailable code={}",failed.getClass().getSimpleName());
            } finally { sweep.release(); }
        });
    }

    private record Due(long workspace,String id,String template) {}

    void poll(long now) {
        var due=runs.jdbc.query("SELECT tenant_id,id,template_key FROM (SELECT tenant_id,id,template_key,due_at,"
                + "ROW_NUMBER() OVER (PARTITION BY tenant_id,template_key ORDER BY due_at,id) AS position_in_queue FROM listener_run "
                + "WHERE state IN ('ACTIVE','WAITING') AND due_at<=? AND lease_until<=? AND (deadline=0 OR deadline>?) "
                + ") q WHERE position_in_queue<=64 ORDER BY position_in_queue,due_at,id LIMIT 500",
                (rs,n)->new Due(rs.getLong(1),rs.getString(2),rs.getString(3)),now,now,now);
        Set<String> full=new HashSet<>();
        for (var d:due) {
            String bucket=d.workspace+":"+d.template;
            if (full.contains(bucket)) continue;
            if (!workers.tryAcquire()) return;
            Run r;
            try {
                r=runs.tx.execute(tx->{
                    if (!runs.hasSlot(d.workspace,d.template,now)) {
                        full.add(bucket);
                        return null;
                    }
                    var job=runs.load(d.workspace,d.id,true);
                    if (!d.template.equals(job.template) || job.leaseUntil>now || job.due>now || !job.active()) return null;
                    job.lease=UUID.randomUUID().toString();
                    job.leaseUntil=now+30000;
                    runs.save(job);
                    return job;
                });
            } catch (RuntimeException e) {
                workers.release();
                throw e;
            }
            if (r==null) {
                workers.release();
                continue;
            }
            Thread.startVirtualThread(()->{
                try { query(r); }
                catch (RuntimeException failed) {
                    LOG.warn("listener lease failed id={} code={}",r.id,failed.getClass().getSimpleName());
                } finally { workers.release(); }
            });
        }
    }

    private void query(Run r) {
        ListenerGateway.Reply reply;
        try {
            reply=gateway.query(r.workspace,r.data.getJSONObject("sourceRef"),r.data.getJSONObject("target"),
                    Instant.ofEpochMilli(r.data.getLongValue("registeredAt")));
        } catch (BizException denied) {
            reply=ListenerGateway.Reply.fail(denied.getCode());
        } catch (RuntimeException failed) {
            reply=ListenerGateway.Reply.fail("QUERY_FAILED");
        }
        var result=reply;
        runs.tx.executeWithoutResult(tx->{
            var current=runs.load(r.workspace,r.id,true);
            long now=System.currentTimeMillis();
            if (("!"+r.lease).equals(current.lease)) {
                current.clearLease();
                runs.save(current);
                return;
            }
            if (!current.active() || !r.lease.equals(current.lease) || current.leaseUntil<=now
                    || (current.deadline>0 && current.deadline<=now)) return;
            current.clearLease();
            if (result.error()!=null) fail(current,result.error(),now);
            else {
                try {
                    gateway.requireSource(r.workspace,r.data.getJSONObject("sourceRef"));
                    observe(current,result.data(),now);
                } catch (BizException revoked) {
                    fail(current,revoked.getCode(),now);
                } catch (RuntimeException invalid) {
                    fail(current,"INVALID_RESULT",now);
                }
            }
            runs.save(current);
        });
    }

    static void fail(Run r,String code,long now) {
        r.data.put("lastError",code);
        if (Set.of("FORBIDDEN","INVALID_RESULT","SOURCE_UNAVAILABLE").contains(code)) r.state="PAUSED";
        r.actionAt=0;
        r.due=now+(Set.of("BUSY","NO_EXECUTOR").contains(code)?10000:30000);
    }

    private static Set<String> seen(Run r) {
        var values=r.data.getJSONArray("seen");
        return values==null ? new LinkedHashSet<>() : new LinkedHashSet<>(values.toJavaList(String.class));
    }

    static void observe(Run r,JSONObject sample,long now) {
        var binding=r.binding();
        var def=r.definition();
        var known=seen(r);
        var result=ListenerEvaluation.evaluate(def,sample,Instant.ofEpochMilli(r.data.getLongValue("registeredAt")),
                known,!r.data.containsKey("lastSuccessAt"));
        int period=binding.containsKey("pollIntervalSeconds")?binding.getIntValue("pollIntervalSeconds")
                : def.getIntValue("defaultIntervalSeconds");
        r.due=now+period*1000L;
        r.data.remove("lastError");
        r.data.put("lastSuccessAt",now);
        r.actionAt=0;
        r.data.remove("pending");
        if (result.events().stream().noneMatch(e -> e.containsKey("state"))) r.data.remove("lastStateEvent");
        if (result.events().isEmpty()) {
            if ("snapshot".equals(def.get("startBoundary")) && !r.data.containsKey("seen"))
                r.data.put("seen",result.observed());
            return;
        }
        for (var event:result.events()) {
            if (event.containsKey("state") && event.get("key").equals(r.data.get("lastStateEvent"))) return;
            var route=binding.getJSONObject("onEvent").getJSONObject(event.getString("key"));
            if ("stop_target".equals(route.get("action"))) {
                r.stop(event.getString("key"));
                return;
            }
        }
        // Deliver only events sharing the same route. The next query rechecks all remaining items.
        var routes=binding.getJSONObject("onEvent");
        var route=routes.get(result.events().getFirst().getString("key"));
        var pending=result.events().stream().filter(e->route.equals(routes.get(e.getString("key")))).toList();
        if (pending.size()<result.events().size()) r.due=now+10000;
        r.data.put("pending",pending);
        r.actionAt=now;
    }

    private record Subject(long tenant,long item) {}

    void deliver(long now) {
        var subjects=runs.jdbc.query("SELECT DISTINCT tenant_id,workitem_id FROM listener_run WHERE "
                + "(state IN ('ACTIVE','WAITING') AND action_at BETWEEN 1 AND ?) OR "
                + "(state='WAITING' AND deadline BETWEEN 1 AND ?) LIMIT 80",
                (rs,n)->new Subject(rs.getLong(1),rs.getLong(2)),now,now);
        for (var subject:subjects) {
            try {
                runs.tx.executeWithoutResult(tx -> deliver(subject,now));
            } catch (RuntimeException failure) {
                String reason=failure instanceof BizException be ? be.getCode() : "HANDOFF_FAILED";
                LOG.warn("listener action deferred workitem={} code={}",subject.item,reason);
                runs.tx.executeWithoutResult(tx -> {
                    for (Run r:locked(subject)) {
                        if (r.active() && (r.actionAt>0 && r.actionAt<=now || r.deadline>0 && r.deadline<=now)) {
                            r.data.put("lastError",reason);
                            r.state="PAUSED";
                            r.invalidateLease();
                            runs.save(r);
                        }
                    }
                });
            }
        }
    }

    private List<Run> locked(Subject s) {
        return runs.jdbc.query("SELECT * FROM listener_run WHERE tenant_id=? AND workitem_id=? "
                + "AND state IN ('ACTIVE','WAITING') ORDER BY id FOR UPDATE",(rs,n)->new Run(rs),s.tenant,s.item);
    }

    private void deliver(Subject s,long now) {
        var work=items.findByIdForUpdate(s.item,s.tenant);
        var closed=runs.jdbc.queryForList("SELECT closed FROM workitem_execution_control WHERE tenant_id=? "
                + "AND workitem_id=? FOR UPDATE",Integer.class,s.tenant,s.item);
        var batch=locked(s);
        if (work==null || closed.contains(1) || runs.jdbc.queryForObject("SELECT COUNT(*) FROM status_node "
                + "WHERE id=? AND UPPER(category) IN ('CANCELED','DONE')",Long.class,work.getStatusNodeId())>0) {
            for (var r:batch) {
                r.stop("WORKITEM_CLOSED");
                runs.save(r);
            }
            return;
        }
        boolean busy=dispatches.listByWorkitem(s.tenant,s.item).stream().anyMatch(d->!DispatchStatus.isTerminal(d.getStatus()));
        Map<JSONObject,List<Run>> groups=new LinkedHashMap<>();
        for (Run r:batch) {
            boolean expired=r.deadline>0 && r.deadline<=now;
            if (!expired && (r.actionAt<=0 || r.actionAt>now || r.leaseUntil>now)) continue;
            if (!delivery.listenerSourceCurrent(r.workspace,r.workitem,r.dispatch)) {
                r.stop("SOURCE_SUPERSEDED");
                runs.save(r);
                continue;
            }
            if (busy) {
                // A discussion may have been resolved while another employee was working.
                if (!expired) {
                    r.actionAt=0;
                    r.due=now+15000;
                    runs.save(r);
                }
                continue;
            }
            if (!expired && r.deadline==0 && (r.data.getLongValue("lastSuccessAt")+30000<now || r.due<=now)) {
                r.actionAt=0;
                r.due=now;
                runs.save(r);
                continue;
            }
            var route=expired ? r.binding().getJSONObject("onTimeout") :
                    r.binding().getJSONObject("onEvent").getJSONObject(r.data.getJSONArray("pending").getJSONObject(0).getString("key"));
            if (r.deadline>0) {
                route=new JSONObject(route);
                route.put("waitId",r.id);
            }
            groups.computeIfAbsent(route,k->new ArrayList<>()).add(r);
        }
        for (var entry:groups.entrySet()) {
            var route=entry.getKey();
            var group=entry.getValue();
            if ("handoff".equals(route.get("action")) && batch.stream().anyMatch(peer->
                    peer.deadline==0 && (peer.leaseUntil>now || peer.due<=now) && !group.contains(peer))) continue;
            String actionId=UUID.randomUUID().toString();
            Long child=actions.perform(work,group,route,actionId);
            for (Run r:group) {
                var known=seen(r);
                var pending=r.data.getJSONArray("pending");
                if (pending!=null && pending.isEmpty()) {
                    r.actionAt=0;
                    r.data.remove("pending");
                    runs.save(r);
                    continue;
                }
                if (pending!=null) for (var event:pending.toJavaList(JSONObject.class)) {
                    String id=event.getString("id");
                    if (id!=null) known.add(id.length()+":"+id+event.getString("revision"));
                    else if (event.containsKey("state")) r.data.put("lastStateEvent", event.getString("key"));
                }
                r.data.put("seen",known);
                r.data.put("lastActionId",actionId);
                r.data.put("receipt",route.get("action"));
                if (child!=null) r.data.put("downstreamDispatchId",child);
                r.data.remove("pending");
                r.actionAt=0;
                if (r.deadline>0) r.stop(route.getString("action"));
                runs.save(r);
            }
            if (child!=null || "request_human_review".equals(route.get("action"))) break;
        }
    }
}
