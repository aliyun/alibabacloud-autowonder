package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.DispatchService;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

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
    private final ListenerDelivery delivery;
    private final Semaphore workers=new Semaphore(64);
    private final Semaphore sweep=new Semaphore(1);

    ListenerPump(ListenerRuns runs,ListenerGateway gateway,ListenerRegistration registration,
                 ListenerActions actions,WorkitemDao items,DispatchDao dispatches,DispatchService sources) {
        this.runs=runs;
        this.gateway=gateway;
        this.registration=registration;
        this.delivery=new ListenerDelivery(runs,actions,items,dispatches,sources);
    }

    @Scheduled(fixedDelayString="${autowonder.listener.tick-ms:2000}")
    public void tick() {
        if (!gateway.enabled() || !sweep.tryAcquire()) return;
        Thread.startVirtualThread(()->{
            try {
                registration.drain(System.currentTimeMillis());
                delivery.closeFinished(System.currentTimeMillis());
                deliver(System.currentTimeMillis());
                poll(System.currentTimeMillis());
            } catch (RuntimeException failed) {
                LOG.warn("listener sweep unavailable code={}",failed.getClass().getSimpleName());
            } finally { sweep.release(); }
        });
    }

    void deliver(long now) { delivery.deliver(now); }

    private record Due(long workspace,long workitem,String id,String template) {}

    void poll(long now) {
        var due=runs.jdbc.query("SELECT tenant_id,workitem_id,id,template_key FROM (SELECT tenant_id,workitem_id,id,template_key,due_at,"
                + "ROW_NUMBER() OVER (PARTITION BY tenant_id,template_key ORDER BY due_at,id) AS position_in_queue FROM listener_run "
                + "WHERE state='ACTIVE' AND due_at<=? AND lease_until<=? "
                + ") q WHERE position_in_queue<=64 ORDER BY position_in_queue,due_at,id LIMIT 500",
                (rs,n)->new Due(rs.getLong(1),rs.getLong(2),rs.getString(3),rs.getString(4)),now,now);
        Set<String> full=new HashSet<>();
        for (var d:due) {
            String bucket=d.workspace+":"+d.template;
            if (full.contains(bucket)) continue;
            if (!workers.tryAcquire()) return;
            Run r;
            try {
                r=runs.tx.execute(tx->{
                    // Take the quota lock before the first snapshot read. Otherwise a second
                    // MySQL REPEATABLE READ transaction could observe a pre-lease slot count.
                    if (!runs.hasSlot(d.workspace,d.template,now)) {
                        full.add(bucket);
                        return null;
                    }
                    if (delivery.openItem(d.workspace,d.workitem,now)==null) return null;
                    var job=runs.load(d.workspace,d.id,true);
                    if (!d.template.equals(job.template) || job.leaseUntil>now || job.due>now || !job.active()) return null;
                    job.lease=UUID.randomUUID().toString();
                    job.leaseUntil=System.currentTimeMillis()+30000;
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

    private static long cursor(Run run) {
        if (run.data.containsKey("verifyCursor")) return run.data.getLongValue("verifyCursor");
        return run.data.getLongValue(run.data.containsKey("lastSuccessAt")?"lastSuccessAt":"registeredAt");
    }

    void query(Run r) {
        long started=System.currentTimeMillis();
        ListenerGateway.Reply reply;
        try {
            var system=ListenerRules.context(r.workitem,r.data.getLongValue("workitemCreatedAt"),
                    r.data.getLongValue("stepCompletedAt"),r.data.getLongValue("registeredAt"),cursor(r));
            var params=ListenerRules.inputs(r.definition(),r.data.getJSONObject("target"),system);
            reply=gateway.query(r.workspace,r.definition(),params);
        } catch (BizException denied) {
            reply=ListenerGateway.Reply.fail(denied.getCode());
        } catch (RuntimeException failed) {
            reply=ListenerGateway.Reply.fail("QUERY_FAILED");
        }
        var result=reply;
        runs.tx.executeWithoutResult(tx->{
            long now=System.currentTimeMillis();
            delivery.openItem(r.workspace,r.workitem,now);
            var current=runs.load(r.workspace,r.id,true);
            if (("!"+r.lease).equals(current.lease)) {
                current.clearLease();
                runs.save(current);
                return;
            }
            if (!current.active() || !r.lease.equals(current.lease) || current.leaseUntil<=now) return;
            current.clearLease();
            if (!Objects.equals(r.data.get("target"),current.data.get("target"))) {
                runs.save(current);
                return;
            }
            current.data.put("lastCheckAt",started);
            current.data.put("durationMs",now-started);
            if (result.error()!=null) fail(current,result.error(),now);
            else observe(current,result.data(),started,now);
            runs.save(current);
        });
    }

    static void fail(Run r,String code,long now) {
        r.data.put("lastError",code);
        r.due=r.data.containsKey("verifyDue") ? r.data.getLongValue("verifyDue"):r.nextTick(now);
        r.data.remove("verifyCursor");
        r.data.remove("verifyDue");
    }

    void observe(Run r,JSONObject sample,long started,long finished) {
        List<JSONObject> events;
        try {
            events=ListenerEvaluation.events(r.definition(),sample);
        } catch (RuntimeException invalid) {
            fail(r,"INVALID_RESULT",finished);
            return;
        }
        r.due=r.nextTick(finished);
        r.data.remove("lastError");
        // A replay can reveal a terminal event or new feedback, too. Persist those events
        // but keep the normal incremental cursor and previously scheduled due time.
        if (r.data.containsKey("verifyCursor")) {
            long window=cursor(r);
            r.due=r.data.getLongValue("verifyDue");
            r.data.remove("verifyDue");
            runs.events.revalidate(r,events,finished);
            runs.events.record(r,events,window,finished);
            return;
        }
        runs.events.record(r,events,cursor(r),finished);
        r.data.put("lastEventCount",events.size());
        r.data.put("lastResult",Map.of("events",events));
        r.data.put("lastSuccessAt",started);
    }
}
