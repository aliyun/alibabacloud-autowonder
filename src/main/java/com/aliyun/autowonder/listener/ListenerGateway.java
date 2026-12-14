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

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.TimeUnit;

/** Non-agent request/reply. The trusted catalog contains only public descriptors, never command lines. */
@Component
public class ListenerGateway {
    private final String catalog;
    private final ExecutorDao executors;
    private final PresenceManager presence;
    private final SessionRegistry sessions;
    private final RedisManager redis;

    public ListenerGateway(@Value("${autowonder.listener.catalog:}") String catalog, ExecutorDao executors,
                           PresenceManager presence, SessionRegistry sessions, RedisManager redis) {
        this.catalog = catalog;
        this.executors = executors;
        this.presence = presence;
        this.sessions = sessions;
        this.redis = redis;
    }

    boolean enabled() { return !catalog.isBlank(); }

    List<JSONObject> sources(long workspace) {
        if (!enabled()) return List.of();
        try {
            List<JSONObject> result = new ArrayList<>();
            for (var source : JSON.parseArray(Files.readString(Path.of(catalog)), JSONObject.class)) {
                if (source.getLongValue("workspaceId") != workspace || !Boolean.TRUE.equals(source.get("readOnly"))
                        || Boolean.FALSE.equals(source.get("enabled"))) continue;
                source.keySet().retainAll(Set.of("sourceRef", "name", "parameterSchema", "fieldMap",
                        "executorIds", "modes", "sample", "supportsRegistration", "supportsRevision"));
                result.add(source);
            }
            return result;
        } catch (Exception unavailable) {
            throw ListenerService.error("SOURCE_UNAVAILABLE", "catalog");
        }
    }

    JSONObject requireSource(long workspace, JSONObject ref) {
        return sources(workspace).stream().filter(s -> ref.equals(s.get("sourceRef"))).findFirst()
                .orElseThrow(() -> ListenerService.error("FORBIDDEN", "sourceRef"));
    }

    record Reply(JSONObject data, String error) {
        static Reply fail(String reason) { return new Reply(null, reason); }
    }

    Reply query(long workspace, JSONObject ref, JSONObject params, Instant boundary) {
        var source = requireSource(workspace, ref);
        var pool = source.getJSONArray("executorIds").toJavaList(Long.class);
        Collections.shuffle(pool);
        for (long id : pool) {
            var row = executors.findById(id);
            if (row == null || !Objects.equals(row.getTenantId(), workspace)
                    || !presence.isExecutorOnline(id) || !presence.supportsProtocolFeature(id, "LISTENER_QUERY_V1")) continue;
            String key = UUID.randomUUID().toString();
            var frame = new JSONObject(Map.of("type", "LISTENER_QUERY", "queryId", key, "workspaceId", workspace,
                    "executorId", id, "sourceRef", ref, "parameters", params,
                    "scope", Map.of("registeredAt", boundary.toString()), "timeoutSeconds", 15));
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
        return "listener:v1:" + workspace + ":" + executor + ":" + id;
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
