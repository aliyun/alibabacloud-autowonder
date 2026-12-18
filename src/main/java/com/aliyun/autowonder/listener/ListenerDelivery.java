package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.DispatchService;
import com.aliyun.autowonder.dispatch.DispatchStatus;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerEvents.Pending;
import com.aliyun.autowonder.listener.ListenerRuns.Run;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.*;
import java.util.stream.Collectors;

/** Serialize delivery with workitem changes, not with network queries. */
final class ListenerDelivery {
    private static final Logger LOG=LoggerFactory.getLogger(ListenerDelivery.class);
    private final ListenerRuns runs;
    private final ListenerActions actions;
    private final WorkitemDao items;
    private final DispatchDao dispatches;
    private final DispatchService sources;

    ListenerDelivery(ListenerRuns runs,ListenerActions actions,WorkitemDao items,
                     DispatchDao dispatches,DispatchService sources) {
        this.runs=runs;
        this.actions=actions;
        this.items=items;
        this.dispatches=dispatches;
        this.sources=sources;
    }

    private record Subject(long tenant,long item) {}

    private List<Run> locked(long tenant,long item) {
        return runs.jdbc.query("SELECT * FROM listener_run WHERE tenant_id=? AND workitem_id=? ORDER BY id FOR UPDATE",
                (rs,n)->new Run(rs),tenant,item);
    }

    void closeFinished(long now) {
        var closed=runs.jdbc.query("SELECT DISTINCT r.tenant_id,r.workitem_id FROM listener_run r "
                + "LEFT JOIN workitem w ON w.id=r.workitem_id AND w.tenant_id=r.tenant_id "
                + "LEFT JOIN status_node n ON n.id=w.status_node_id "
                + "LEFT JOIN workitem_execution_control c ON c.tenant_id=r.tenant_id AND c.workitem_id=r.workitem_id "
                + "WHERE (r.state<>'STOPPED' OR r.action_at>0) AND (w.id IS NULL OR w.is_deleted=1 OR c.closed=1 "
                + "OR UPPER(n.category) IN ('DONE','CANCELED')) LIMIT 80",
                (rs,n)->new Subject(rs.getLong(1),rs.getLong(2)));
        for (var subject:closed) {
            runs.tx.executeWithoutResult(tx->openItem(subject.tenant,subject.item,now));
        }
    }

    WorkitemDO openItem(long tenant,long item,long now) {
        var work=items.findByIdForUpdate(item,tenant);
        var closed=runs.jdbc.queryForList("SELECT closed FROM workitem_execution_control WHERE tenant_id=? "
                + "AND workitem_id=? FOR UPDATE",Integer.class,tenant,item);
        if (work!=null && !Integer.valueOf(1).equals(work.getIsDeleted()) && !closed.contains(1)
                && runs.jdbc.queryForObject("SELECT COUNT(*) FROM status_node WHERE id=? "
                + "AND UPPER(category) IN ('CANCELED','DONE')",Long.class,work.getStatusNodeId())==0) return work;
        for (var run:locked(tenant,item)) {
            if ("STOPPED".equals(run.state) && run.actionAt==0) continue;
            stop(run,"WORKITEM_CLOSED",now);
        }
        return null;
    }

    private void stop(Run run,String reason,long now) {
        if (!"STOPPED".equals(run.state)) run.stop(reason,now);
        runs.events.cancel(run,reason,now);
        runs.save(run);
    }

    void deliver(long now) {
        var subjects=runs.jdbc.query("SELECT tenant_id,workitem_id FROM listener_run WHERE state<>'PAUSED' "
                + "AND action_at BETWEEN 1 AND ? GROUP BY tenant_id,workitem_id ORDER BY MIN(action_at) LIMIT 80",
                (rs,n)->new Subject(rs.getLong(1),rs.getLong(2)),now);
        for (var subject:subjects) {
            // One batch per workitem per transaction. A failing action cannot roll back a
            // successful notification or mark unrelated routes failed.
            List<Pending> attempted=new ArrayList<>();
            try {
                runs.tx.executeWithoutResult(tx->deliver(subject,now,attempted));
            } catch (RuntimeException failure) {
                String code=failure instanceof BizException be ? be.getCode() : "ACTION_FAILED";
                if (attempted.isEmpty()) {
                    LOG.warn("listener delivery unavailable workitem={} code={}",subject.item,code);
                    continue;
                }
                runs.tx.executeWithoutResult(tx->retry(subject,now,attempted,code));
            }
        }
    }

    private void retry(Subject s,long now,List<Pending> attempted,String code) {
        var keys=attempted.stream().map(p->p.run().id+":"+p.hash()).collect(Collectors.toSet());
        if (openItem(s.tenant,s.item,now)==null) return;
        for (var run:locked(s.tenant,s.item)) {
            boolean changed=false;
            for (var p:runs.events.pending(run)) {
                if (!keys.contains(run.id+":"+p.hash())) continue;
                p.event().put("actionError",code);
                p.event().put("retryAt",now+15000);
                p.event().put("attempts",p.event().getIntValue("attempts")+1);
                runs.events.write(p,"FAILED");
                changed=true;
            }
            if (changed) {
                runs.events.refresh(run,now);
                runs.save(run);
            }
        }
    }

    private void deliver(Subject s,long now,List<Pending> attempted) {
        var work=openItem(s.tenant,s.item,now);
        if (work==null) return;
        var peers=locked(s.tenant,s.item);
        var pending=peers.stream().filter(r->r.actionAt>0)
                .flatMap(r->runs.events.pending(r).stream()).toList();
        var first=pending.stream().filter(p->!"PAUSED".equals(p.run().state)
                        && p.event().getLongValue("retryAt")<=now)
                .min(Comparator.comparingInt(p->switch (p.action()) {
                    case "complete" -> 2;
                    case "handoff" -> 1;
                    default -> 0;
                })).orElse(null);
        if (first==null) return;

        var group=pending.stream().filter(p->!"PAUSED".equals(p.run().state) && p.route().equals(first.route())).toList();
        var members=group.stream().map(Pending::run).distinct().toList();
        String reason=blocked(s,work,first,peers,members,pending,now);
        if (reason!=null) {
            defer(group,reason,now);
            return;
        }
        for (Run r:members) {
            if (!sources.listenerSourceCurrent(r.workspace,r.workitem,r.dispatch)) {
                stop(r,"SOURCE_SUPERSEDED",now);
                return;
            }
        }
        if (first.isHandoff() && recheck(group,now)) return;

        String actionId=ListenerService.digest(group.stream().map(p->p.run().id+":"+p.hash()).sorted()
                .collect(Collectors.joining(",")));
        attempted.addAll(group);
        Long child=actions.perform(work,group,first.route(),actionId);
        for (var p:group) {
            var event=p.event();
            event.keySet().removeAll(Set.of("reason","actionError","needsReview"));
            event.put("actionId",actionId);
            event.put("finishedAt",now);
            event.put("attempts",event.getIntValue("attempts")+1);
            if (child!=null) event.put("downstreamDispatchId",child);
            runs.events.write(p,"SUCCEEDED");
        }
        for (var run:members) {
            run.data.put("lastActionId",actionId);
            run.data.put("receipt",first.action());
            if (child!=null) run.data.put("downstreamDispatchId",child);
            if ("complete".equals(first.action()) && run.active()) run.stop("WORKITEM_CLOSED",now);
            runs.events.refresh(run,now);
            runs.save(run);
        }
    }

    private void defer(List<Pending> group,String reason,long now) {
        for (var p:group) {
            var event=p.event();
            event.put("reason",reason);
            event.put("retryAt",now+10000);
            if (p.isHandoff() && !"CHECK_PENDING".equals(reason)) event.put("needsReview",true);
            runs.events.write(p,event.containsKey("actionError")?"FAILED":"PENDING");
        }
        group.stream().map(Pending::run).distinct().forEach(run->{
            runs.events.refresh(run,now);
            runs.save(run);
        });
    }

    private boolean recheck(List<Pending> group,long now) {
        boolean queued=false;
        for (var entry:group.stream().collect(Collectors.groupingBy(Pending::run)).entrySet()) {
            var run=entry.getKey();
            if (!run.active()) continue;
            if (entry.getValue().stream().anyMatch(p->p.event().getBooleanValue("needsReview")
                    || p.event().getIntValue("round")!=run.round || p.event().getLongValue("verifiedAt")+30000<now)) {
                // A normal incremental check would not return an older queued comment.
                long from=entry.getValue().stream().mapToLong(p->p.event().getLongValue("cursor")).min().orElseThrow();
                run.data.put("verifyCursor",from);
                run.data.put("verifyDue",run.due);
                run.due=Math.min(now,run.due);
                run.actionAt=now+10000;
                run.data.put("actionReason","CHECK_PENDING");
                runs.save(run);
                queued=true;
            }
        }
        return queued;
    }

    private String blocked(Subject s,WorkitemDO work,Pending first,List<Run> peers,
                           List<Run> members,List<Pending> pending,long now) {
        boolean complete="complete".equals(first.action());
        if (!complete && !first.isHandoff()) return null;
        if (complete && members.size()!=peers.size()) return "OBJECTS_INCOMPLETE";
        if (!items.listPendingHumanRequestWorkitemIds(s.tenant,List.of(s.item)).isEmpty()) return "APPROVAL_PENDING";
        if (dispatches.listByWorkitem(s.tenant,s.item).stream().anyMatch(d->!DispatchStatus.isTerminal(d.getStatus()))
                || runs.jdbc.queryForObject("SELECT COUNT(*) FROM workitem_comment_delivery WHERE tenant_id=? AND workitem_id=? "
                + "AND source_type='WORKITEM' AND status IN ('QUEUED','DELIVERED')",Long.class,s.tenant,s.item)>0) {
            return "WORKITEM_BUSY";
        }
        if (peers.stream().anyMatch(r->r.active() && (r.leaseUntil>now || r.due<=now || r.data.containsKey("verifyCursor")))) {
            return "CHECK_PENDING";
        }
        var statuses=runs.jdbc.queryForList("SELECT status FROM listener_registration cur WHERE tenant_id=? AND workitem_id=? "
                        + "AND NOT EXISTS (SELECT 1 FROM listener_registration later WHERE later.tenant_id=cur.tenant_id "
                        + "AND later.workitem_id=cur.workitem_id AND later.step_id=cur.step_id AND later.dispatch_id>cur.dispatch_id)",
                String.class,s.tenant,s.item);
        if (statuses.contains("PENDING")) return "REGISTRATION_PENDING";
        if (complete) {
            if (statuses.contains("FAILED")) return "REGISTRATION_AMBIGUOUS";
            if (pending.stream().anyMatch(p->!"complete".equals(p.action()))
                    || work.getScheduledStartAt()!=null && work.getScheduledStartTriggeredAt()==null) return "WORKITEM_BUSY";
        }
        return null;
    }
}
