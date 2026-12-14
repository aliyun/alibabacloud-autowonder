package com.aliyun.autowonder.websocket;

import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.conversation.AgentConversationDO;
import com.aliyun.autowonder.conversation.ConversationCapabilityService;
import com.aliyun.autowonder.redis.RedisManager;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.mockito.ArgumentCaptor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.never;

/**
 * Field contract with the executor's daemon/wsclient.ConversationElicitationReplyFrame.
 * Renaming a field on either side must break here.
 */
class WsConversationTransportElicitationTest {

    private final SessionRegistry sessionRegistry = mock(SessionRegistry.class);
    private final RedisManager redisManager = mock(RedisManager.class);
    private final ConversationCapabilityService capabilityService =
            mock(ConversationCapabilityService.class);
    private final WsConversationTransport transport =
            new WsConversationTransport(sessionRegistry, redisManager, capabilityService);

    @ParameterizedTest @ValueSource(booleans = {true, false})
    void reliableReceiptQueryRoutesOriginalExecutorDespiteConversationRebind(boolean local) throws Exception {
        var conv = new AgentConversationDO(); conv.setId(11L); conv.setExecutorId(99L);
        var row = new com.aliyun.autowonder.conversation.AgentConversationElicitationDO();
        row.setConversationId(11L); row.setTurnId(22L); row.setExecutorId(9L); row.setDispatchAttempt(2);
        row.setRequestId("question"); row.setAnswerId("answer"); row.setStatus("ANSWERED");
        row.setReceiptOnly(true); row.setAnswerJson("{}");
        var session = mock(ExecutorSession.class);
        var socket = mock(javax.websocket.Session.class);
        when(session.getSession()).thenReturn(socket); when(socket.isOpen()).thenReturn(true);
        when(sessionRegistry.findByExecutorId(9L)).thenReturn(local ? session : null);
        transport.sendReliableElicitationReply(conv, row, 12345L);
        var payload = ArgumentCaptor.forClass(String.class);
        if (local) {
            verify(session).sendText(payload.capture());
            verifyNoInteractions(redisManager);
        } else {
            verify(redisManager).publish(eq(WsDispatchTransport.BROADCAST_CHANNEL), payload.capture());
            verifyNoInteractions(session);
        }
        verify(sessionRegistry).findByExecutorId(9L);
        verify(sessionRegistry, never()).findByExecutorId(99L);
        var frame = com.aliyun.autowonder.json.JSON.parseObject(payload.getValue());
        assertEquals(9L, frame.getLongValue("executorId")); assertEquals(11L, frame.getLongValue("conversationId"));
        assertEquals(22L, frame.getLongValue("turnId")); assertEquals(2, frame.getIntValue("dispatchAttempt"));
        assertEquals("question", frame.getString("requestId")); assertEquals("answer", frame.getString("answerId"));
        assertTrue(frame.getBooleanValue("receiptOnly")); assertEquals(12345L, frame.getLongValue("remainingTtlMs"));
        assertEquals(99L, conv.getExecutorId());
    }

    @Test
    void acceptFrameMatchesRuntimeContract() {
        JSONObject frame = WsConversationTransport.buildElicitationReplyFrame(
                9L, 11L, 22L, "deadbeef", "accept", "{\"q0\":\"Next.js\"}");

        assertEquals("CONVERSATION_ELICITATION_REPLY", frame.getString("type"));
        assertEquals(11L, frame.getLongValue("conversationId"));
        assertEquals(22L, frame.getLongValue("turnId"));
        assertEquals("deadbeef", frame.getString("requestId"));
        assertEquals("accept", frame.getString("action"));
        assertEquals("Next.js", frame.getJSONObject("content").getString("q0"));
    }

    @Test
    void declineFrameOmitsContent() {
        JSONObject frame = WsConversationTransport.buildElicitationReplyFrame(
                9L, 11L, 22L, "deadbeef", "decline", null);

        assertEquals("decline", frame.getString("action"));
        assertFalse(frame.containsKey("content"),
                "decline must not carry content; the executor would ignore it but the contract must stay clean");
    }

    @Test
    void cancelFrameOmitsBlankContent() {
        JSONObject frame = WsConversationTransport.buildElicitationReplyFrame(
                9L, 11L, 22L, "deadbeef", "cancel", "   ");

        assertEquals("cancel", frame.getString("action"));
        assertFalse(frame.containsKey("content"),
                "a blank answerJson means there is no answer; it must not produce a malformed content");
    }

    /**
     * The Redis broadcast fallback relies on NodeMailboxListener finding the local session by
     * executorId; without executorId in the frame, cross-node delivery is silently dropped.
     */
    @Test
    void frameCarriesExecutorIdForCrossNodeBroadcastRouting() {
        JSONObject frame = WsConversationTransport.buildElicitationReplyFrame(
                9L, 11L, 22L, "deadbeef", "accept", "{\"q0\":\"A\"}");

        assertEquals(9L, frame.getLongValue("executorId"));
    }

    @Test
    void sendElicitationReplyPublishesFrameForBoundExecutor() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setId(11L);
        conv.setExecutorId(9L);
        when(sessionRegistry.findByExecutorId(9L)).thenReturn(null);

        transport.sendElicitationReply(conv, 22L, "deadbeef", "accept", "{\"q0\":\"A\"}");

        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(redisManager).publish(eq(WsDispatchTransport.BROADCAST_CHANNEL), payload.capture());
        String sent = payload.getValue();
        assertTrue(sent.contains("\"type\":\"CONVERSATION_ELICITATION_REPLY\""));
        assertTrue(sent.contains("\"requestId\":\"deadbeef\""));
        assertTrue(sent.contains("\"content\":{\"q0\":\"A\"}"));
        // A card answer does not renegotiate the capability snapshot and must not touch capabilityService.
        verifyNoInteractions(capabilityService);
    }

    /** Without a bound executor there is no delivery target; do not blindly send a frame with nowhere to go. */
    @Test
    void sendElicitationReplyRejectsConversationWithoutExecutor() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setId(11L);

        assertThrows(IllegalArgumentException.class, () -> transport.sendElicitationReply(
                conv, 22L, "deadbeef", "accept", "{\"q0\":\"A\"}"));
        verifyNoInteractions(redisManager);
    }

    /**
     * Closed field-set contract. The executor side has a symmetric assertion
     * (daemon/wsclient TestConversationElicitationReplyFieldSetIsClosed).
     *
     * <p>The cross-repository frame is the only interface without compiler protection; a field
     * quietly added on either side breaks here, forcing additions to be deliberate.
     */
    @Test
    void frameFieldSetStaysClosed() {
        JSONObject frame = WsConversationTransport.buildElicitationReplyFrame(
                7L, 11L, 22L, "deadbeef", "accept", "{\"q0\":\"A\"}");

        Set<String> expected = new HashSet<>(Arrays.asList(
                "type", "executorId", "conversationId", "turnId", "requestId", "action", "content"));
        assertEquals(expected, frame.keySet(),
                "the frame field set changed; update the symmetric contract test on the executor side as well");
    }

    /**
     * executorId is not a business field the executor reads, but the Redis cross-node broadcast
     * fallback uses it to locate the local session; without it, cross-node delivery is silently dropped.
     */
    @Test
    void frameCarriesExecutorIdForCrossNodeDelivery() {
        JSONObject frame = WsConversationTransport.buildElicitationReplyFrame(
                7L, 11L, 22L, "deadbeef", "decline", null);

        assertEquals(7L, frame.getLongValue("executorId"));
    }
}
