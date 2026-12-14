package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.websocket.ConversationRealtimePublisher;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * Envelope construction is the single outlet for all browser pushes: one wrong field name and the
 * frontend receives no cards, statuses or events at all, with no exception raised anywhere.
 */
class ConversationBrowserEventPublisherTest {

    private final ConversationRealtimePublisher realtime = mock(ConversationRealtimePublisher.class);
    private final ConversationBrowserEventPublisher publisher = publisherWith(realtime);

    @org.junit.jupiter.api.AfterEach
    void stopSender() {
        publisher.stopDisplaySender();
    }

    @Test
    void displayFastPathWaitsForCommitButDoesNotBlockOnTheTransport() throws Exception {
        CountDownLatch sent = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        org.mockito.Mockito.doAnswer(call -> {
            sent.countDown();
            release.await(5, TimeUnit.SECONDS);
            return null;
        }).when(realtime).publish(anyString(), anyString(), any());
        org.springframework.transaction.support.TransactionSynchronizationManager.initSynchronization();
        org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            publisher.publishDisplay(1, 10, 20, 2, 7, "text", "{\"content\":\"hello\"}");
            org.mockito.Mockito.verifyNoInteractions(realtime);
            org.junit.jupiter.api.Assertions.assertTimeout(java.time.Duration.ofMillis(500), () -> {
                org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations()
                        .forEach(org.springframework.transaction.support.TransactionSynchronization::afterCommit);
            });
            assertTrue(sent.await(2, TimeUnit.SECONDS));
        } finally {
            release.countDown();
            org.springframework.transaction.support.TransactionSynchronizationManager.clearSynchronization();
            org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(false);
        }
    }

    @Test
    void rollbackDoesNotQueueDisplayAndEncodedEnvelopeCannotExceedTheByteBudget() {
        org.springframework.transaction.support.TransactionSynchronizationManager.initSynchronization();
        org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            publisher.publishDisplay(1, 10, 20, 2, 7, "text", "{\"content\":\"hello\"}");
            org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations()
                    .forEach(callback -> callback.afterCompletion(
                            org.springframework.transaction.support.TransactionSynchronization.STATUS_ROLLED_BACK));
        } finally {
            org.springframework.transaction.support.TransactionSynchronizationManager.clearSynchronization();
            org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(false);
        }
        publisher.publishDisplay(1, 10, 20, 2, 8, "text",
                "{\"content\":\"" + "a".repeat(16 * 1024 - 20) + "\"}");
        org.mockito.Mockito.verifyNoInteractions(realtime);
    }

    private ConversationBrowserEventPublisher publisherWith(ConversationRealtimePublisher target) {
        ConversationBrowserEventPublisher created = new ConversationBrowserEventPublisher();
        if (target != null) {
            created.setConversationRealtimePublisher(target);
        }
        return created;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> capturePublished() {
        ArgumentCaptor<Object> event = ArgumentCaptor.forClass(Object.class);
        verify(realtime).publish(anyString(), anyString(), event.capture());
        return (Map<String, Object>) event.getValue();
    }

    /** The topic and event name are the frontend subscription contract; the payload must be a parsed object, not a string. */
    @Test
    void committedCardPublishesExactlyOnce() {
        org.springframework.transaction.support.TransactionSynchronizationManager.initSynchronization();
        org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            publisher.publish(1L, 10L, 20L, 2, 1L, "acp_elicitation", "{}");
            org.mockito.Mockito.verifyNoInteractions(realtime);
            var callbacks = org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations();
            callbacks.forEach(org.springframework.transaction.support.TransactionSynchronization::afterCommit);
            assertEquals(2, capturePublished().get("dispatchAttempt"));
            assertEquals(1, org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations().size());
        } finally {
            org.springframework.transaction.support.TransactionSynchronizationManager.clearSynchronization();
            org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(false);
        }
    }

    @Test
    void terminalStatusWaitsForCommitAndRollbackDoesNotBroadcast() {
        org.springframework.transaction.support.TransactionSynchronizationManager.initSynchronization();
        org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            publisher.publishStatusEvent(1L, 10L, 20L, "completed");
            org.mockito.Mockito.verifyNoInteractions(realtime);
            var callbacks = org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations();
            callbacks.forEach(c -> c.afterCompletion(org.springframework.transaction.support.TransactionSynchronization.STATUS_ROLLED_BACK));
            org.mockito.Mockito.verifyNoInteractions(realtime);
        } finally { org.springframework.transaction.support.TransactionSynchronizationManager.clearSynchronization();
            org.springframework.transaction.support.TransactionSynchronizationManager.setActualTransactionActive(false); }
    }

    @Test
    void publishesEnvelopeOnConversationTopic() {
        publisher.publish(1L, 10L, 20L, 7L, "text", "{\"type\":\"text\",\"content\":\"Hello\"}");

        verify(realtime).publish(org.mockito.ArgumentMatchers.eq("conversation:10"),
                org.mockito.ArgumentMatchers.eq("CONVERSATION_TURN_EVENT"), any());
        Map<String, Object> event = capturePublished();
        assertEquals(10L, event.get("conversationId"));
        assertEquals(20L, event.get("turnId"));
        assertEquals(7L, event.get("eventSeq"));
        assertEquals("text", event.get("eventType"));
        assertEquals("Hello",
                ((Map<String, Object>) event.get("payload")).get("content"));
    }

    /** Events without a payload must not carry a null field; the frontend checks key presence. */
    @Test
    void omitsPayloadWhenNull() {
        publisher.publish(1L, 10L, 20L, 7L, "turn_end", null);

        assertFalse(capturePublished().containsKey("payload"));
    }

    /**
     * Work item 53308: the question order of a multi-question card exists only in the key order of
     * requestedSchema.properties. The payload is parsed here and serialized once more by
     * ConversationRealtimePublisher before reaching the browser, so asserting the key order of the
     * final pushed text is what matches the question order the user actually sees.
     */
    @Test
    void preservesMultiQuestionOrderInPushedPayload() {
        publisher.publish(1L, 10L, 20L, 7L, "acp_elicitation", multiQuestionPayload());

        assertQuestionOrder(JSON.toJSONString(capturePublished()),
                "verify", "collab", "deploy", "scope", "owner");
    }

    /** Key order must also be stable: pushing the same payload repeatedly must yield the same order, otherwise the questions change on every receipt. */
    @Test
    void preservesSameQuestionOrderOnEveryPush() {
        for (int i = 0; i < 20; i++) {
            publisher.publish(1L, 10L, 20L, i, "acp_elicitation", multiQuestionPayload());
        }

        ArgumentCaptor<Object> event = ArgumentCaptor.forClass(Object.class);
        verify(realtime, org.mockito.Mockito.times(20))
                .publish(anyString(), anyString(), event.capture());
        for (Object captured : event.getAllValues()) {
            assertQuestionOrder(JSON.toJSONString(captured),
                    "verify", "collab", "deploy", "scope", "owner");
        }
    }

    /** Single-question cards are the existing main path; the order-preserving change must not deform the payload pushed to the frontend. */
    @Test
    void preservesSingleQuestionPayload() {
        publisher.publish(1L, 10L, 20L, 7L, "acp_elicitation",
                "{\"type\":\"acp_elicitation\",\"data\":{\"requestId\":\"req-1\","
                        + "\"requestedSchema\":{\"type\":\"object\","
                        + "\"properties\":{\"only\":{\"type\":\"string\",\"title\":\"Verification method\"}}}}}");

        Map<String, Object> event = capturePublished();
        assertEquals("acp_elicitation", event.get("eventType"));
        String pushed = JSON.toJSONString(event);
        assertTrue(pushed.contains("\"requestId\":\"req-1\""), pushed);
        assertQuestionOrder(pushed, "only");
    }

    /** Order preservation changes only key order, not payload types: array payloads must still be pushed to the frontend as arrays. */
    @Test
    void keepsArrayPayloadAsArray() {
        publisher.publish(1L, 10L, 20L, 7L, "batch", "[{\"b\":1},{\"a\":2}]");

        Object payload = capturePublished().get("payload");
        assertTrue(payload instanceof List, String.valueOf(payload));
        assertEquals(2, ((List<?>) payload).size());
    }

    /** Payload of one elicitation carrying multiple questions: the questions live together in requestedSchema.properties, and key order is question order. */
    private String multiQuestionPayload() {
        return "{\"type\":\"acp_elicitation\",\"data\":{\"requestId\":\"req-1\",\"mode\":\"form\","
                + "\"message\":\"Please confirm the following questions\","
                + "\"requestedSchema\":{\"type\":\"object\",\"title\":\"Requirement clarification\","
                + "\"properties\":{"
                + "\"verify\":{\"type\":\"string\",\"title\":\"Verification method\"},"
                + "\"collab\":{\"type\":\"string\",\"title\":\"Collaboration mode\"},"
                + "\"deploy\":{\"type\":\"string\",\"title\":\"Deployment environment\"},"
                + "\"scope\":{\"type\":\"string\",\"title\":\"Impact scope\"},"
                + "\"owner\":{\"type\":\"string\",\"title\":\"Owner\"}},"
                + "\"required\":[\"verify\"]}}}";
    }

    /**
     * Assert question key order in the pushed text. Deliberately not parsing it back for comparison:
     * the parser's own reordering would mask the problem, and this text is what the browser actually
     * receives and renders from.
     */
    private static void assertQuestionOrder(String pushedJson, String... expected) {
        int previous = -1;
        for (String key : expected) {
            int at = pushedJson.indexOf("\"" + key + "\"");
            assertTrue(at > previous, "Wrong order for question " + key + ": " + pushedJson);
            previous = at;
        }
    }

    /** The status event envelope is built here in one place; callers should not hand-assemble JSON themselves. */
    @Test
    void buildsStatusEventPayload() {
        publisher.publishStatusEvent(1L, 10L, 20L, "canceled");

        Map<String, Object> event = capturePublished();
        assertEquals("status", event.get("eventType"));
        Map<String, Object> payload = (Map<String, Object>) event.get("payload");
        assertEquals("status", payload.get("type"));
        assertEquals("canceled", payload.get("status"));
    }

    /**
     * Server-pushed eventSeq must stay clear of the runtime's per-turn sequence incrementing from 1:
     * the frontend deduplicates by (turnId, eventSeq), and a collision makes events get silently
     * dropped as duplicates.
     */
    @Test
    void serverPushedEventSeqIsMonotonicAndFarAboveRuntimeSeq() {
        publisher.publishServerEvent(1L, 10L, 20L, "acp_elicitation_resolved", "{}");
        publisher.publishServerEvent(1L, 10L, 20L, "acp_elicitation_resolved", "{}");

        ArgumentCaptor<Object> event = ArgumentCaptor.forClass(Object.class);
        verify(realtime, org.mockito.Mockito.times(2))
                .publish(anyString(), anyString(), event.capture());
        long first = (Long) ((Map<String, Object>) event.getAllValues().get(0)).get("eventSeq");
        long second = (Long) ((Map<String, Object>) event.getAllValues().get(1)).get("eventSeq");
        assertTrue(second > first, first + " -> " + second);
        assertTrue(first > 1_000_000L, "Server sequence numbers must stay far above the runtime's small ones: " + first);
    }

    /** An invalid payload should drop only this one push, never overturn the caller's business flow. */
    @Test
    void swallowsUnparsablePayload() {
        publisher.publish(1L, 10L, 20L, 7L, "text", "not json");

        verify(realtime, never()).publish(anyString(), anyString(), any());
    }

    /** Exceptions from the push channel itself must not escape either: the state is persisted, and pushing is best-effort. */
    @Test
    void swallowsRealtimePublisherFailure() {
        doThrow(new IllegalStateException("ws down")).when(realtime)
                .publish(anyString(), anyString(), any());

        publisher.publish(1L, 10L, 20L, 7L, "text", "{}");
    }

    /** Slim deployments have no WS component; event pushing degrades as a whole instead of erroring. */
    @Test
    void isNoopWithoutRealtimePublisher() {
        publisherWith(null).publish(1L, 10L, 20L, 7L, "text", "{}");

        verify(realtime, never()).publish(anyString(), anyString(), any());
    }

    @Test
    void businessControlTypesKeepTheOriginalProtocol() {
        assertTrue(ConversationBrowserEventPublisher.isBusinessControlType("status"));
        assertTrue(ConversationBrowserEventPublisher.isBusinessControlType("error"));
        assertTrue(ConversationBrowserEventPublisher.isBusinessControlType("acp_commands"));
        assertTrue(ConversationBrowserEventPublisher.isBusinessControlType("acp_elicitation_resolved"));
        assertFalse(ConversationBrowserEventPublisher.isBusinessControlType("text"));
        assertFalse(ConversationBrowserEventPublisher.isBusinessControlType("tool_result"));
        assertFalse(ConversationBrowserEventPublisher.isBusinessControlType(null));
    }

    @Test
    void displayNotificationCarriesOnlyAReferenceNotThePayload() {
        publisher.publishDisplayAvailable(10L, 20L, 30L, 4L, "READY", "PARTIAL", "tool_result");

        var event = capturePublished();
        assertEquals(10L, event.get("conversationId"));
        assertEquals(20L, event.get("turnId"));
        assertEquals(30L, event.get("eventId"));
        assertEquals(4L, event.get("revision"));
        assertEquals("READY", event.get("state"));
        assertEquals("PARTIAL", event.get("preparationStatus"));
        assertEquals("tool_result", event.get("eventType"));
        assertFalse(event.containsKey("payload"));
        assertTrue(JSON.toJSONString(event).getBytes(java.nio.charset.StandardCharsets.UTF_8).length
                <= ConversationEventDisplayBudget.NOTIFICATION_MAX_BYTES);
        verify(realtime).publish(org.mockito.ArgumentMatchers.eq("conversation:10"),
                org.mockito.ArgumentMatchers.eq(ConversationEventDisplayBudget.DISPLAY_AVAILABLE_TYPE), any());
    }

    @Test
    void displayNotificationIsNoopWithoutRealtimePublisher() {
        publisherWith(null).publishDisplayAvailable(10L, 20L, 30L, 4L, "READY", "READY", "text");

        verify(realtime, never()).publish(anyString(), anyString(), any());
    }

    @Test
    void displayNotificationSwallowsTransportFailure() {
        doThrow(new IllegalStateException("redis down")).when(realtime)
                .publish(anyString(), anyString(), any());

        publisher.publishDisplayAvailable(10L, 20L, 30L, 4L, "READY", "READY", "text");
    }
}
