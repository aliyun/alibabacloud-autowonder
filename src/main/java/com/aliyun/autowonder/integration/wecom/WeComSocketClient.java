package com.aliyun.autowonder.integration.wecom;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import okhttp3.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

/** The official intelligent-bot protocol. A successful WebSocket write is not a delivery ACK. */
public class WeComSocketClient extends WebSocketListener implements AutoCloseable {
    static final String ENDPOINT = "wss://openws.work.weixin.qq.com";
    private static final Logger log = LoggerFactory.getLogger(WeComSocketClient.class);
    private final ObjectMapper json;
    private final BiConsumer<WeComSocketClient, JsonNode> inbound;
    private final Map<String, CompletableFuture<JsonNode>> pending = new ConcurrentHashMap<>();
    private final CompletableFuture<JsonNode> authentication = new CompletableFuture<>();
    private volatile WebSocket socket;
    private volatile boolean ready;
    private volatile boolean closed;
    private volatile boolean heartbeatPending;
    private volatile long lastHeartbeat;
    private final String botId;
    private final String secret;

    public WeComSocketClient(OkHttpClient http, ObjectMapper json, String botId, String secret,
            BiConsumer<WeComSocketClient, JsonNode> inbound) {
        this(http, json, botId, secret, inbound, ENDPOINT);
    }
    WeComSocketClient(WebSocket.Factory http, ObjectMapper json, String botId, String secret,
            BiConsumer<WeComSocketClient, JsonNode> inbound, String endpoint) {
        this.json = json; this.botId = botId; this.secret = secret; this.inbound = inbound;
        socket = http.newWebSocket(new Request.Builder().url(endpoint).build(), this);
        authentication.orTimeout(15, TimeUnit.SECONDS).whenComplete((ack, error) -> {
            if (error != null) close();
        });
        if (closed) socket.cancel();
    }
    @Override
    public void onOpen(WebSocket webSocket, Response response) {
        if (closed) { webSocket.cancel(); return; }
        socket = webSocket;
        sendRaw("aibot_subscribe", Map.of("bot_id", botId, "secret", secret))
                .whenComplete((ack, error) -> {
                    if (closed || error != null) {
                        if (!closed) log.warn("wecom subscription failed reason={}", failureCode(error));
                        authentication.completeExceptionally(new WeComTransportException("authentication_failed", false, false));
                        close();
                    } else {
                        ready = true;
                        authentication.complete(ack);
                        log.info("wecom subscription authenticated");
                    }
                });
    }
    public boolean ready() { return ready && !closed; }
    public boolean closed() { return closed; }
    public void heartbeat() {
        if (!ready() || heartbeatPending || System.currentTimeMillis() - lastHeartbeat < 20000) return;
        heartbeatPending = true; lastHeartbeat = System.currentTimeMillis();
        sendRaw("ping", null).whenComplete((ack, error) -> {
            heartbeatPending = false;
            if (error != null) close();
        });
    }
    public CompletableFuture<JsonNode> send(String command, Object body) {
        if (!ready()) return CompletableFuture.failedFuture(new WeComTransportException("not_connected", false, true));
        return sendRaw(command, body);
    }

    CompletableFuture<JsonNode> replyText(String requestId, String content) {
        if (!ready()) return CompletableFuture.failedFuture(new WeComTransportException("not_connected", false, true));
        return sendRaw("aibot_respond_msg", requestId,
                Map.of("msgtype", "stream", "stream",
                        Map.of("id", UUID.randomUUID().toString(), "finish", true, "content", content)));
    }

    private CompletableFuture<JsonNode> sendRaw(String command, Object body) {
        return sendRaw(command, UUID.randomUUID().toString(), body);
    }

    private CompletableFuture<JsonNode> sendRaw(String command, String id, Object body) {
        if (closed || socket == null || pending.size() >= 256) {
            return CompletableFuture.failedFuture(new WeComTransportException("not_connected", false, true));
        }
        var result = new CompletableFuture<JsonNode>();
        if (pending.putIfAbsent(id, result) != null) {
            return CompletableFuture.failedFuture(new WeComTransportException("request_pending", false, false));
        }
        result.orTimeout(8, TimeUnit.SECONDS).whenComplete((ack, error) -> pending.remove(id, result));
        try {
            var frame = json.createObjectNode(); frame.put("cmd", command);
            frame.putObject("headers").put("req_id", id);
            if (body != null) frame.set("body", json.valueToTree(body));
            if (!socket.send(json.writeValueAsString(frame))) {
                result.completeExceptionally(new WeComTransportException("send_rejected", false, true));
            }
        } catch (Exception e) {
            result.completeExceptionally(new WeComTransportException("invalid_frame", false, false));
        }
        return result;
    }
    @Override
    public void onMessage(WebSocket webSocket, String text) {
        if (closed || webSocket != socket || text.length() > 1048576) return;
        try {
            JsonNode frame = json.readTree(text);
            if (frame == null || !frame.isObject()) return;
            String id = frame.path("headers").path("req_id").asText();
            String command = frame.path("cmd").asText();
            if ("aibot_msg_callback".equals(command)) {
                if (ready() && !id.isBlank()) inbound.accept(this, frame);
                else log.debug("wecom message callback ignored ready={} hasRequestId={}", ready(), !id.isBlank());
            } else if ("aibot_event_callback".equals(command)
                    && "disconnected_event".equals(frame.path("body").path("event").path("eventtype").asText())) {
                log.warn("wecom socket displaced by another connection");
                close();
            } else if (frame.has("errcode")) {
                var result = pending.get(id);
                if (result == null) return;
                if (!frame.path("errcode").isIntegralNumber() || !frame.path("errcode").canConvertToInt()) {
                    result.completeExceptionally(new WeComTransportException("invalid_ack", true, false));
                } else if (frame.path("errcode").asInt() == 0) result.complete(frame);
                else result.completeExceptionally(new WeComTransportException("provider_" + frame.path("errcode").asInt(), false, true));
            }
        } catch (Exception e) {
            // Malformed frames never reach admission, and neither the raw frame nor exception is logged.
        }
    }
    @Override public void onFailure(WebSocket ws, Throwable error, Response response) {
        if (!closed) {
            log.warn("wecom socket failed httpStatus={} errorType={}",
                    response == null ? null : response.code(), error.getClass().getSimpleName());
        }
        close();
    }
    @Override public void onClosed(WebSocket ws, int code, String reason) { close(); }
    @Override public void onClosing(WebSocket ws, int code, String reason) { close(); }
    @Override
    public void close() {
        if (closed) return;
        closed = true; ready = false;
        if (socket != null) socket.cancel();
        authentication.completeExceptionally(new WeComTransportException("connection_lost", true, false));
        pending.values().forEach(result -> result.completeExceptionally(new WeComTransportException("connection_lost", true, false)));
        pending.clear();
    }

    static String failureCode(Throwable error) {
        return error instanceof WeComTransportException transport ? transport.code()
                : error instanceof java.util.concurrent.TimeoutException ? "ack_timeout" : "unknown";
    }
}
