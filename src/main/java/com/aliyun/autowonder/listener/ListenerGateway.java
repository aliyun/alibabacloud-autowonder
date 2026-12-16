package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.executor.ExecutorDao;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.redis.RedisManager;
import com.aliyun.autowonder.websocket.PresenceManager;
import com.aliyun.autowonder.websocket.SessionRegistry;
import com.aliyun.autowonder.websocket.WsDispatchTransport;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Stateless, non-agent checks. Only explicitly enabled workspace executors can receive scripts. */
@Component
public class ListenerGateway {
    public static final String PROTOCOL = "LISTENER_SCRIPT_V2";
    private final boolean enabled;
    private final ExecutorDao executors;
    private final PresenceManager presence;
    private final SessionRegistry sessions;
    private final RedisManager redis;

    public ListenerGateway(@Value("${autowonder.listener.enabled:true}") boolean enabled, ExecutorDao executors,
                           PresenceManager presence, SessionRegistry sessions, RedisManager redis) {
        this.enabled = enabled;
        this.executors = executors;
        this.presence = presence;
        this.sessions = sessions;
        this.redis = redis;
    }

    boolean enabled() { return enabled; }

    private List<Long> pool(long workspace) {
        if (!enabled) return List.of();
        var ids = executors.listAll(workspace,null).stream().filter(e -> Objects.equals(workspace,e.getTenantId()))
                .map(e -> e.getId()).toList();
        var states = presence.presenceStates(ids);
        var result = new ArrayList<Long>();
        for (var id : ids) {
            var current = states.get(id);
            if (current != null && current.online() && current.protocolFeatures().contains(PROTOCOL)) result.add(id);
        }
        return result;
    }

    boolean ready(long workspace) { return !pool(workspace).isEmpty(); }

    static JSONObject frame(long workspace, long executor, String key, JSONObject definition, JSONObject params) {
        var types = definition.getJSONArray("events").toJavaList(JSONObject.class).stream()
                .map(e -> e.getString("key")).toList();
        return new JSONObject(Map.of("type","LISTENER_QUERY","queryId",key,"workspaceId",workspace,
                "executorId",executor,"script",definition.getString("script"),"parameters",params,
                "eventTypes",types,"timeoutSeconds",15));
    }

    record Reply(JSONObject data, String error) {
        static Reply fail(String reason) { return new Reply(null, reason); }
    }

    Reply query(long workspace, JSONObject definition, JSONObject params) {
        var pool = pool(workspace);
        Collections.shuffle(pool);
        for (long id : pool) {
            String key = UUID.randomUUID().toString();
            var frame = frame(workspace,id,key,definition,params);
            if (frame.toJSONString().getBytes(StandardCharsets.UTF_8).length > 65536) return Reply.fail("INPUT_TOO_LARGE");
            String token = ticket(workspace, id, key);
            if (!redis.set(token, "pending", 22)) return Reply.fail("QUERY_FAILED");
            try {
                var local = sessions.findByExecutorId(id);
                if (local != null && local.getSession().isOpen() && local.getTenantId() == workspace)
                    local.sendText(frame.toJSONString());
                else redis.publish(WsDispatchTransport.BROADCAST_CHANNEL, frame.toJSONString());
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(18);
                while (System.nanoTime() < deadline) {
                    String value = redis.getAndDelete(token + ":result");
                    if (value != null) {
                        var response = JSON.parseObject(value);
                        return new Reply(response.getJSONObject("data"), response.getString("error"));
                    }
                    Thread.sleep(100);
                }
                return Reply.fail("TIMEOUT");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return Reply.fail("QUERY_FAILED");
            } catch (java.io.IOException failure) {
                return Reply.fail("QUERY_FAILED");
            } finally {
                redis.del(token);
            }
        }
        return Reply.fail("NO_EXECUTOR");
    }

    private static String ticket(long workspace, long executor, String id) {
        return "listener:v2:" + workspace + ":" + executor + ":" + id;
    }

    public void complete(long workspace, long executor, JSONObject message) {
        String id = message.getString("queryId");
        if (id == null || !id.matches("[0-9a-f-]{36}")) return;
        String key = ticket(workspace, executor, id);
        if (!"pending".equals(redis.getAndDelete(key))) return;
        JSONObject response = new JSONObject();
        if (!Boolean.TRUE.equals(message.get("success"))) {
            String code = Objects.toString(message.get("errorCode"), "");
            response.put("error", Set.of("SOURCE_UNAVAILABLE", "FORBIDDEN", "INVALID_RESULT", "INCOMPLETE", "TIMEOUT", "BUSY")
                    .contains(code) ? code : "QUERY_FAILED");
        } else if (!Boolean.TRUE.equals(message.get("complete"))) response.put("error", "INCOMPLETE");
        else if (message.get("data") instanceof JSONObject data && data.toJSONString().length() <= 262144)
            response.put("data", data);
        else response.put("error", "INVALID_RESULT");
        redis.set(key + ":result", response.toJSONString(), 22);
    }
}
