package com.aliyun.autowonder.integration.wecom;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import okhttp3.*;
import org.junit.jupiter.api.Test;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class WeComSocketClientTest {
    private final ObjectMapper json = new ObjectMapper();
    private final WebSocket socket = mock(WebSocket.class);
    private final List<String> sent = new ArrayList<>();
    private final List<JsonNode> received = new ArrayList<>();
    private final AtomicReference<WebSocketListener> listener = new AtomicReference<>();
    private WeComSocketClient connect() {
        when(socket.send(anyString())).thenAnswer(call -> { sent.add(call.getArgument(0)); return true; });
        WebSocket.Factory factory = (request, receiver) -> { listener.set(receiver); return socket; };
        var client = new WeComSocketClient(factory, json, "bot-1", "test-secret",
                (source, frame) -> received.add(frame), "wss://example.invalid");
        listener.get().onOpen(socket, null);
        return client;
    }
    private void ack(int index, int code) throws Exception {
        String id = json.readTree(sent.get(index)).path("headers").path("req_id").asText();
        listener.get().onMessage(socket, json.writeValueAsString(Map.of("headers", Map.of("req_id", id), "errcode", code)));
    }
    @Test void authenticatesBeforeAcceptingCallbacksAndWaitsForMatchingDeliveryAck() throws Exception {
        try (var client = connect()) {
            assertFalse(client.ready());
            var subscribe = json.readTree(sent.get(0));
            assertEquals("aibot_subscribe", subscribe.path("cmd").asText());
            assertEquals("bot-1", subscribe.path("body").path("bot_id").asText());
            assertEquals("test-secret", subscribe.path("body").path("secret").asText());
            String callback = "{\"cmd\":\"aibot_msg_callback\",\"headers\":{\"req_id\":\"callback\"},\"body\":{\"msgtype\":\"text\"}}";
            listener.get().onMessage(socket, callback); assertTrue(received.isEmpty());
            ack(0, 0); assertTrue(client.ready());
            listener.get().onMessage(socket, callback); assertEquals(1, received.size());
            var sentMessage = client.send("aibot_send_msg", Map.of("chatid", "group-1", "msgtype", "markdown", "markdown", Map.of("content", "你好")));
            assertFalse(sentMessage.isDone());
            listener.get().onMessage(socket, "{\"headers\":{\"req_id\":\"wrong\"},\"errcode\":0}");
            assertFalse(sentMessage.isDone());
            ack(1, 0); assertTrue(sentMessage.isDone()); assertEquals(0, sentMessage.join().path("errcode").asInt());
        }
    }
    @Test void stoppingAnUnfinishedHandshakeCancelsTheUnderlyingConnection() {
        WebSocket.Factory factory = (request, receiver) -> socket;
        try (var client = new WeComSocketClient(factory, json, "bot-1", "test-secret",
                (source, frame) -> received.add(frame), "wss://example.invalid")) {
            client.close();
            assertTrue(client.closed());
            verify(socket).cancel();
            verify(socket, never()).send(anyString());
        }
    }
    @Test void repliesToTheOriginalRequestAndWaitsForItsAck() throws Exception {
        try (var client = connect()) {
            ack(0, 0);
            listener.get().onMessage(socket, """
                    {"cmd":"aibot_msg_callback","headers":{"req_id":"callback-req"},"errcode":0,"body":{"msgtype":"text"}}
                    """);
            String requestId = received.getFirst().path("headers").path("req_id").asText();
            var reply = client.replyText(requestId, "企业微信群 ID：group-1");
            var frame = json.readTree(sent.get(1));
            assertEquals("aibot_respond_msg", frame.path("cmd").asText());
            assertEquals("callback-req", frame.path("headers").path("req_id").asText());
            assertEquals("stream", frame.path("body").path("msgtype").asText());
            assertTrue(frame.path("body").path("stream").path("finish").asBoolean());
            assertEquals("企业微信群 ID：group-1", frame.path("body").path("stream").path("content").asText());
            assertFalse(reply.isDone());
            ack(1, 0);
            assertEquals(0, reply.join().path("errcode").asInt());
        }
    }
    @Test void rejectsFailedAuthenticationWithoutExposingServerText() throws Exception {
        try (var client = connect()) {
            ack(0, 40001); assertFalse(client.ready()); assertTrue(client.closed());
            assertTrue(client.send("aibot_send_msg", Map.of()).isCompletedExceptionally());
        }
    }
    @Test void connectionLossMakesPendingDeliveryUnknownAndClosesSocket() throws Exception {
        try (var client = connect()) {
            ack(0, 0);
            var pending = client.send("aibot_send_msg", Map.of("chatid", "group-1"));
            listener.get().onFailure(socket, new RuntimeException("private transport details"), null);
            var exception = assertThrows(java.util.concurrent.CompletionException.class, pending::join);
            var known = assertInstanceOf(WeComTransportException.class, exception.getCause());
            assertTrue(known.unknown()); assertFalse(known.getMessage().contains("private"));
            assertFalse(client.ready());
        }
    }
    @Test void providerBusinessRejectionIsDefiniteAndHeartbeatUsesProtocolPing() throws Exception {
        try (var client = connect()) {
            ack(0, 0); client.heartbeat();
            assertEquals("ping", json.readTree(sent.get(1)).path("cmd").asText()); ack(1, 0);
            var pending = client.send("aibot_send_msg", Map.of("chatid", "group-1")); ack(2, 846608);
            var exception = assertThrows(java.util.concurrent.CompletionException.class, pending::join);
            var known = assertInstanceOf(WeComTransportException.class, exception.getCause());
            assertFalse(known.unknown()); assertEquals("provider_846608", known.code());
        }
    }
}
