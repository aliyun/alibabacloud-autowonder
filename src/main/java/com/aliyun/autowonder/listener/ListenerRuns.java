package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.json.JSONArray;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import static com.aliyun.autowonder.listener.ListenerRules.*;
import static com.aliyun.autowonder.listener.ListenerService.*;

/** Mutations run under a row lock. A query lease is a fence, not a long database transaction. */
@Component
class ListenerRuns {
    final JdbcTemplate jdbc;
    final ListenerEvents events;
    final TransactionTemplate tx;
    ListenerRuns(JdbcTemplate jdbc, PlatformTransactionManager manager) {
        this.jdbc=jdbc;
        this.events=new ListenerEvents(jdbc);
        tx=new TransactionTemplate(manager);
    }

    static final class Run {
        String id, template, state, lease;
        long workspace, workitem, version, dispatch, due, actionAt, leaseUntil;
        int templateVersion, round;
        JSONObject data;

        Run(ResultSet row) throws SQLException {
            id=row.getString("id");
            workspace=row.getLong("tenant_id");
            workitem=row.getLong("workitem_id");
            dispatch=row.getLong("dispatch_id");
            template=row.getString("template_key");
            templateVersion=row.getInt("template_version");
            state=row.getString("state");
            version=row.getLong("state_version");
            round=row.getInt("round_no");
            due=row.getLong("due_at");
            lease=row.getString("lease_id");
            leaseUntil=row.getLong("lease_until");
            actionAt=row.getLong("action_at");
            data=JSON.parseObject(row.getString("payload"));
        }

        boolean active() { return "ACTIVE".equals(state); }
        long nextTick(long finished) {
            long start=data.getLongValue("registeredAt");
            long period=definition().getIntValue("defaultIntervalSeconds")*1000L;
            // Skip any elapsed slots, including those missed in the queue or during I/O.
            return start+(Math.max(0,finished-start)/period+1)*period;
        }
        JSONObject binding() { return data.getJSONObject("binding"); }
        JSONObject definition() { return data.getJSONObject("definition"); }
        String queryState(long now) {
            if (!active()) return "IDLE";
            if (leaseUntil>now) return "RUNNING";
            if (due<=now) return "QUEUED";
            return "IDLE";
        }
        void clearLease() { lease=null; leaseUntil=0; }
        // Reject stale replies, without releasing capacity until the physical read returns or expires.
        void invalidateLease() {
            if (lease!=null && !lease.startsWith("!")) lease="!"+lease;
        }
        void stop(String why,long at) {
            invalidateLease();
            state="STOPPED";
            data.remove("verifyCursor");
            data.remove("verifyDue");
            data.put("reason",why);
            data.put("stoppedAt",at);
        }
        JSONObject view() {
            var result = new JSONObject();
            result.put("listenerRunId",id);
            result.put("workitemId",workitem);
            result.put("templateKey",template);
            result.put("templateVersion",templateVersion);
            result.put("state",state);
            result.put("stateVersion",version);
            result.put("queryState",queryState(System.currentTimeMillis()));
            result.put("round",round);
            int count=data.getIntValue("pendingEventCount");
            boolean pending=count>0;
            result.put("pendingAction",pending);
            result.put("handoffState",pending ? "PENDING" : data.containsKey("downstreamDispatchId") ? "CONFIRMED" : "NONE");
            result.put("pendingEventCount",count);
            result.put("dispatchId",dispatch);
            result.put("availableActions", active() ? List.of("check_now","pause","stop")
                    : "PAUSED".equals(state) ? List.of("resume","stop") : List.of());
            if (active()) result.put("nextCheckAt",due);
            if (actionAt>0) result.put("nextActionAt",actionAt);
            for (String field: List.of("reason","lastError","lastActionId","downstreamDispatchId","lastSuccessAt",
                    "target","registeredAt","stepCompletedAt","receipt","stoppedAt","lastCheckAt","durationMs",
                    "lastEventCount","actionError","actionReason","registrationResult","stepId")) {
                if (data.containsKey(field)) result.put(field,data.get(field));
            }
            return result;
        }
    }

    void save(Run r) {
        int changed = jdbc.update("UPDATE listener_run SET state=?,state_version=state_version+1,dispatch_id=?,"
                + "round_no=?,due_at=?,action_at=?,"
                + "lease_id=?,lease_until=?,payload=? WHERE tenant_id=? AND id=? AND state_version=?",
                r.state,r.dispatch,r.round,r.due,r.actionAt,r.lease,r.leaseUntil,r.data.toJSONString(),r.workspace,r.id,r.version);
        if (changed!=1) throw error("VERSION_CONFLICT","stateVersion");
        r.version++;
    }

    Run load(long workspace,String id,boolean lock) {
        var rows=jdbc.query("SELECT * FROM listener_run WHERE tenant_id=? AND id=?" + (lock?" FOR UPDATE":""),
                (rs,n)->new Run(rs),workspace,id);
        if (rows.isEmpty()) throw error("NOT_FOUND","listenerRunId");
        return rows.getFirst();
    }

    JSONObject get(long workspace,String id) {
        var run=load(workspace,id,false);
        var result=run.view();
        result.put("events",events.history(run));
        if (run.data.containsKey("lastResult")) result.put("lastResult",run.data.get("lastResult"));
        if (run.data.containsKey("control")) result.put("control",run.data.get("control"));
        return result;
    }

    void ensureQuota(long workspace,String key,int max) {
        jdbc.update("INSERT INTO listener_quota(tenant_id,template_key,latest,max_concurrency) VALUES(?,?,0,?) "
                + "ON DUPLICATE KEY UPDATE latest=latest", workspace,key,max);
    }

    boolean hasSlot(long workspace,String key,long now) {
        int max=jdbc.queryForObject("SELECT max_concurrency FROM listener_quota WHERE tenant_id=? AND template_key=? FOR UPDATE",
                Integer.class,workspace,key);
        long used=jdbc.queryForObject("SELECT COUNT(*) FROM listener_run WHERE tenant_id=? AND template_key=? AND lease_until>?",
                Long.class,workspace,key,now);
        used+=jdbc.queryForObject("SELECT COUNT(*) FROM listener_preview WHERE tenant_id=? AND template_key=? AND lease_until>?",
                Long.class,workspace,key,now);
        return used < max;
    }

    String previewSlot(long workspace,String key,int max) {
        return tx.execute(status -> {
            ensureQuota(workspace,key,max);
            long now=System.currentTimeMillis();
            if (!hasSlot(workspace,key,now)) return null;
            String ticket=UUID.randomUUID().toString();
            jdbc.update("INSERT INTO listener_preview(id,tenant_id,template_key,lease_until) VALUES(?,?,?,?)",
                    ticket,workspace,key,now+30000);
            return ticket;
        });
    }

    void releasePreview(String id) {
        jdbc.update("DELETE FROM listener_preview WHERE id=? OR lease_until<=?",id,System.currentTimeMillis());
    }

    JSONObject control(long workspace,long user,JSONObject args) {
        var r=load(workspace,key(args,"listenerRunId"),true);
        String action=key(args,"action");
        long now=System.currentTimeMillis();
        if ("stop".equals(action) && "STOPPED".equals(r.state)) {
            return new JSONObject(Map.of("accepted",true,"stateVersion",r.version,"state",r.state));
        }
        if (r.version!=args.getLongValue("expectedVersion")) throw error("VERSION_CONFLICT","expectedVersion");
        require(!"STOPPED".equals(r.state),"state");
        require(args.get("reason") instanceof String reason && !reason.isBlank() && reason.length()<=500,"reason");
        switch (action) {
            case "check_now" -> {
                require(r.active(),"state");
                if (r.leaseUntil<=now) r.due=Math.min(now,r.due);
            }
            case "pause" -> {
                require(r.active(),"state");
                r.state="PAUSED";
                r.invalidateLease();
            }
            case "resume" -> {
                require("PAUSED".equals(r.state),"state");
                r.state="ACTIVE";
                r.due=now;
            }
            case "stop" -> {
                String ref=args.getString("confirmationRef");
                if (ref==null) {
                    String token=UUID.randomUUID().toString();
                    jdbc.update("INSERT INTO listener_request(tenant_id,user_id,op,idem,digest,response_json) VALUES(?,?,?,?,?,?)",
                            workspace,user,"confirm_stop",token,digest(r.id+":"+r.version),String.valueOf(now+120000));
                    return new JSONObject(Map.of("code","CONFIRMATION_REQUIRED","confirmationRef",token));
                }
                var expires=jdbc.queryForList("SELECT response_json FROM listener_request WHERE tenant_id=? AND user_id=? "
                        + "AND op='confirm_stop' AND idem=? AND digest=? FOR UPDATE", String.class,
                        workspace,user,ref,digest(r.id+":"+r.version));
                require(expires.size()==1 && Long.parseLong(expires.getFirst())>now,"confirmationRef");
                jdbc.update("DELETE FROM listener_request WHERE tenant_id=? AND user_id=? AND op='confirm_stop' AND idem=?",
                        workspace,user,ref);
                r.stop("MANUAL",now);
                events.cancel(r,"MANUAL",now);
            }
            default -> throw error("INVALID_ARGUMENT","action");
        }
        String op=UUID.randomUUID().toString();
        r.data.put("control",Map.of("operationId",op,"actor",user,"action",action,"at",now,"reason",args.get("reason")));
        save(r);
        return new JSONObject(Map.of("accepted",true,"stateVersion",r.version,"operationId",op));
    }

    JSONObject list(long workspace,JSONObject args) {
        var sql=new StringBuilder("SELECT * FROM listener_run WHERE tenant_id=?");
        List<Object> params=new ArrayList<>();
        params.add(workspace);
        if ("workitem".equals(args.get("scope"))) {
            require(args.getLongValue("workitemId")>0,"workitemId");
            sql.append(" AND workitem_id=?");
            params.add(args.getLong("workitemId"));
        } else require("workspace".equals(args.get("scope")),"scope");
        if (args.containsKey("state")) {
            sql.append(" AND state=?");
            params.add(key(args,"state"));
        }
        if (args.containsKey("templateKey")) {
            sql.append(" AND template_key=?");
            params.add(key(args,"templateKey"));
        }
        String prefix=filterHash(workspace,args);
        String cursor=args.getString("cursor");
        if (cursor!=null) {
            require(cursor.startsWith(prefix),"cursor");
            sql.append(" AND id>?");
            params.add(cursor.substring(prefix.length()));
        }
        sql.append(" ORDER BY id LIMIT ?");
        int max=limit(args);
        params.add(max+1);
        var rows=jdbc.query(sql.toString(),(rs,n)->new Run(rs),params.toArray());
        var result=new JSONObject();
        if (rows.size()>max) {
            rows.removeLast();
            result.put("nextCursor",prefix+rows.getLast().id);
        }
        var views=rows.stream().map(Run::view)
                .filter(v->!args.containsKey("queryState") || Objects.equals(v.get("queryState"),args.get("queryState")))
                .filter(v->!args.containsKey("handoffState") || Objects.equals(v.get("handoffState"),args.get("handoffState")))
                .filter(v->!args.containsKey("pendingAction") || Objects.equals(v.get("pendingAction"),args.get("pendingAction")))
                .toList();
        result.put("items",views);
        return result;
    }

    JSONObject recovery(long workspace,long workitem) {
        var rows=jdbc.query("SELECT * FROM listener_run WHERE tenant_id=? AND workitem_id=? ORDER BY id",
                (rs,n)->new Run(rs).view(),workspace,workitem);
        var issues=new JSONArray();
        jdbc.query("SELECT dispatch_id,issues_json,status,step_id FROM listener_registration WHERE tenant_id=? AND workitem_id=? "
                + "ORDER BY dispatch_id DESC LIMIT 20",rs->{
            if (rs.getString(2)!=null) issues.addAll(JSON.parseArray(rs.getString(2)));
            else if ("PENDING".equals(rs.getString(3))) {
                issues.add(Map.of("dispatchId",rs.getLong(1),"stepId",rs.getLong(4),"code","REGISTRATION_PENDING"));
            }
        },workspace,workitem);
        return new JSONObject(Map.of("listenerRunRefs",rows,"registrationIssues",issues));
    }
}
