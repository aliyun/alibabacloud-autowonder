package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.*;

import static com.aliyun.autowonder.listener.ListenerRuns.Run;
import static com.aliyun.autowonder.listener.ListenerService.digest;

/**
 * The event ledger is also the action outbox. All writes (including cursor advancement)
 * share the transaction and row lock of the parent run. No unbounded seen-id list in the run.
 */
final class ListenerEvents {
    private final JdbcTemplate jdbc;

    ListenerEvents(JdbcTemplate jdbc) {
        this.jdbc=jdbc;
    }

    record Pending(Run run,String hash,JSONObject event) {
        String action() { return event.getString("action"); }
        JSONObject route() { return run.binding().getJSONObject("onEvent").getJSONObject(event.getString("type")); }
        boolean isHandoff() { return "handoff".equals(action()); }
    }

    static String key(JSONObject event) {
        return digest(JSON.toJSONString(List.of(event.get("type"),event.get("id"))));
    }

    List<JSONObject> history(Run r) {
        return jdbc.query("SELECT status,payload FROM listener_event WHERE run_id=? ORDER BY created_at DESC,event_hash",
                (rs,n)->{
                    var event=JSON.parseObject(rs.getString(2));
                    event.put("status",rs.getString(1));
                    event.keySet().removeAll(Set.of("cursor","verifiedAt","round","retryAt","needsReview"));
                    return event;
                },r.id);
    }

    List<Pending> pending(Run r) {
        return jdbc.query("SELECT event_hash,payload FROM listener_event WHERE run_id=? "
                + "AND status IN ('PENDING','FAILED') ORDER BY created_at,event_hash",
                (rs,n)->new Pending(r,rs.getString(1),JSON.parseObject(rs.getString(2))),r.id);
    }

    void record(Run r,List<JSONObject> result,long cursor,long at) {
        Set<String> terminal=new HashSet<>();
        for (var spec:r.definition().getJSONArray("events").toJavaList(JSONObject.class)) {
            if (spec.getBooleanValue("stop")) terminal.add(spec.getString("key"));
        }
        String stop=result.stream().map(e->e.getString("type")).filter(terminal::contains).findFirst().orElse(null);
        if (stop!=null) {
            // A terminal reading supersedes older queued feedback. Terminal routes still run.
            for (Pending old:pending(r)) {
                if (old.isHandoff() || "complete".equals(old.action())) cancel(old,"OBJECT_STOPPED",at);
            }
            r.stop(stop,at);
        }
        var routes=r.binding().getJSONObject("onEvent");
        for (var value:result) {
            String type=value.getString("type");
            JSONObject route=routes.getJSONObject(type);
            String action=route==null ? "record":route.getString("action");
            var event=new JSONObject(value);
            event.put("action",action);
            event.put("createdAt",at);
            if ("handoff".equals(action)) {
                event.put("cursor",cursor);
                event.put("verifiedAt",at);
                event.put("round",r.round);
            }
            String status="record".equals(action) ? "RECORDED" : "PENDING";
            jdbc.update("INSERT INTO listener_event(run_id,event_hash,created_at,status,payload) VALUES(?,?,?,?,?) "
                            + "ON DUPLICATE KEY UPDATE event_hash=event_hash",
                    r.id,key(value),at,status,event.toJSONString());
        }
        refresh(r,at);
    }

    void revalidate(Run r,List<JSONObject> result,long at) {
        Set<String> current=new HashSet<>();
        result.forEach(event->current.add(key(event)));
        for (Pending p:pending(r)) {
            if (!p.isHandoff()) continue;
            if (!current.contains(p.hash)) {
                cancel(p,"EVENT_SUPERSEDED",at);
            } else {
                p.event.put("verifiedAt",at);
                p.event.put("round",r.round);
                p.event.remove("needsReview");
                write(p,p.event.containsKey("actionError") ? "FAILED":"PENDING");
            }
        }
        r.data.remove("verifyCursor");
    }

    void cancel(Run r,String reason,long at) {
        for (Pending p:pending(r)) cancel(p,reason,at);
        refresh(r,at);
    }

    private void cancel(Pending p,String reason,long at) {
        p.event.put("reason",reason);
        p.event.put("finishedAt",at);
        write(p,"CANCELED");
    }

    void write(Pending p,String status) {
        jdbc.update("UPDATE listener_event SET status=?,payload=? WHERE run_id=? AND event_hash=?",
                status,p.event.toJSONString(),p.run.id,p.hash);
    }

    void refresh(Run r,long now) {
        var queued=pending(r);
        r.data.put("pendingEventCount",queued.size());
        r.data.remove("actionError");
        r.data.remove("actionReason");
        r.actionAt=0;
        for (var p:queued) {
            var event=p.event;
            if (event.containsKey("actionError")) r.data.put("actionError",event.get("actionError"));
            if (event.containsKey("reason")) r.data.put("actionReason",event.get("reason"));
            long next=Math.max(now,event.getLongValue("retryAt"));
            if (r.actionAt==0 || next<r.actionAt) r.actionAt=next;
        }
    }
}
