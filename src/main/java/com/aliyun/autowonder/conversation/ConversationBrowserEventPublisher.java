package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.Feature;
import com.aliyun.autowonder.websocket.ConversationRealtimePublisher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Push outlet from conversation events to the browser.
 *
 * <p>Extracted into its own component instead of staying inside {@link ConversationTurnEventService}
 * to break a real Spring circular dependency: the event service needs the card service to dispatch
 * acp_elicitation, while the card service only wants to push an event to the browser when a card
 * reaches a terminal state. Having both depend on this smaller outlet makes the dependency direction
 * one-way.
 */
@Component
public class ConversationBrowserEventPublisher {

    private static final Logger log =
            LoggerFactory.getLogger(ConversationBrowserEventPublisher.class);

    /**
     * Server-pushed event sequence numbers are time-based to avoid colliding with the runtime's
     * eventSeq, which increments from 1 each turn — the frontend deduplicates by (turnId, eventSeq),
     * and a collision would make events get dropped as duplicates.
     */
    private static final AtomicLong SERVER_PUSHED_EVENT_SEQ =
            new AtomicLong(System.currentTimeMillis());

    private ConversationRealtimePublisher conversationRealtimePublisher;
    static final int MAX_REALTIME_FRAME_BYTES = 16 * 1024;
    private final ThreadPoolExecutor displaySender = new ThreadPoolExecutor(2, 2, 0L,
            TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(256), runnable -> {
                Thread thread = new Thread(runnable, "conversation-display-push");
                thread.setDaemon(true);
                return thread;
            }, new ThreadPoolExecutor.AbortPolicy());
    private final AtomicLong rejectedDisplayPushes = new AtomicLong();

    @Autowired(required = false)
    public void setConversationRealtimePublisher(
            ConversationRealtimePublisher conversationRealtimePublisher) {
        this.conversationRealtimePublisher = conversationRealtimePublisher;
    }

    public void publishDisplay(long tenantId, long conversationId, long turnId, int dispatchAttempt,
            long eventSeq, String eventType, String payloadJson) {
        if (conversationRealtimePublisher == null || payloadJson == null
                || ConversationEventDisplayBudget.utf8Length(payloadJson) > MAX_REALTIME_FRAME_BYTES) {
            return;
        }
        final Map<String, Object> event;
        try {
            event = browserEvent(conversationId, turnId, dispatchAttempt, eventSeq, eventType, payloadJson);
            event.put("projectionVersion", ConversationEventDisplayBudget.PROJECTION_VERSION);
            event.put("segmentIndex", 0);
            event.put("segmentCount", 1);
            Map<String, Object> frame = Map.of("channel", "conversation:" + conversationId,
                    "type", "CONVERSATION_TURN_EVENT", "payload", event, "timestamp", Long.MAX_VALUE);
            if (ConversationEventDisplayBudget.encodedLength(frame) > MAX_REALTIME_FRAME_BYTES) return;
        } catch (RuntimeException invalidPayload) {
            return;
        }
        Runnable enqueue = () -> {
            try {
                displaySender.execute(() -> {
                    try {
                        conversationRealtimePublisher.publish("conversation:" + conversationId,
                                "CONVERSATION_TURN_EVENT", event);
                    } catch (RuntimeException failure) {
                        log.warn("display fast push failed conversationId={} turnId={}", conversationId, turnId);
                    }
                });
            } catch (RejectedExecutionException full) {
                long rejected = rejectedDisplayPushes.incrementAndGet();
                if (rejected == 1 || rejected % 100 == 0) {
                    log.warn("display fast push queue full rejected={}; durable feed will recover", rejected);
                }
            }
        };
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()
                && org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override public void afterCommit() { enqueue.run(); }
                    });
        } else {
            enqueue.run();
        }
    }

    @javax.annotation.PreDestroy
    public void stopDisplaySender() {
        displaySender.shutdownNow();
    }

    /** Push a persisted event (reusing the eventSeq reported by the runtime). */
    public void publish(long tenantId, long conversationId, long turnId, long eventSeq,
            String eventType, String payloadJson) {
        publish(tenantId, conversationId, turnId, 0, eventSeq, eventType, payloadJson);
    }

    public void publish(long tenantId, long conversationId, long turnId, int dispatchAttempt,
            long eventSeq, String eventType, String payloadJson) {
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()
                && org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override public void afterCommit() {
                            publishCommitted(conversationId, turnId, dispatchAttempt, eventSeq, eventType, payloadJson);
                        }
                    });
            return;
        }
        publishCommitted(conversationId, turnId, dispatchAttempt, eventSeq, eventType, payloadJson);
    }

    private void publishCommitted(long conversationId, long turnId, int dispatchAttempt,
            long eventSeq, String eventType, String payloadJson) {
        if (conversationRealtimePublisher == null) {
            return;
        }
        try {
            Map<String, Object> event = browserEvent(conversationId, turnId, dispatchAttempt,
                    eventSeq, eventType, payloadJson);
            conversationRealtimePublisher.publish(
                    "conversation:" + conversationId, "CONVERSATION_TURN_EVENT", event);
        } catch (Exception e) {
            log.warn("conversation event browser publish failed conversationId={} turnId={} eventSeq={}: {}",
                    conversationId, turnId, eventSeq, e.getMessage());
        }
    }

    private static Map<String, Object> browserEvent(long conversationId, long turnId,
            int dispatchAttempt, long eventSeq, String eventType, String payloadJson) {
        Map<String, Object> event = new LinkedHashMap<>();
        event.put("conversationId", conversationId);
        event.put("turnId", turnId);
        event.put("dispatchAttempt", dispatchAttempt);
        event.put("eventSeq", eventSeq);
        event.put("eventType", eventType);
        if (payloadJson != null) {
            // Card question order lives in requestedSchema.properties.
            event.put("payload", JSON.parse(payloadJson, Feature.OrderedField));
        }
        return event;
    }

    /** Already-committed system effects must not register a second afterCommit callback. */
    void publishCommittedServerEvent(long tenantId, long conversationId, long turnId,
            String eventType, String payloadJson) {
        publishCommitted(conversationId, turnId, 0, SERVER_PUSHED_EVENT_SEQ.incrementAndGet(), eventType, payloadJson);
    }

    /**
     * Push a turn status event (for scenarios like cancellation where the frontend must learn the
     * terminal state immediately).
     *
     * <p>The envelope is built here in one place so callers do not each hand-assemble this JSON.
     */
    public void publishStatusEvent(long tenantId, long conversationId, long turnId, String status) {
        publishServerEvent(tenantId, conversationId, turnId, "status",
                "{\"type\":\"status\",\"status\":\"" + status + "\"}");
    }

    /** Push a server-generated event that is not persisted (cancellation, card terminal states, etc.). */
    public void publishServerEvent(long tenantId, long conversationId, long turnId,
            String eventType, String payloadJson) {
        publish(tenantId, conversationId, turnId,
                SERVER_PUSHED_EVENT_SEQ.incrementAndGet(), eventType, payloadJson);
    }

    /** Business control messages keep their original full push and do not migrate to droppable display notifications. */
    public static boolean isBusinessControlType(String eventType) {
        if (eventType == null) {
            return false;
        }
        return "status".equals(eventType) || "error".equals(eventType)
                || "acp_commands".equals(eventType)
                || eventType.startsWith(ConversationElicitationService.EVENT_TYPE_PREFIX);
    }

    /**
     * Bounded display notification: carries only references and state; the client continues reading
     * serially via the summary API, and content never goes through the push channel.
     */
    public void publishDisplayAvailable(long conversationId, long turnId, long eventId,
            long publicationSeq, String state, String preparationStatus, String eventType) {
        if (conversationRealtimePublisher == null) {
            return;
        }
        try {
            Map<String, Object> event = new LinkedHashMap<>();
            event.put("conversationId", conversationId);
            event.put("turnId", turnId);
            event.put("eventId", eventId);
            event.put("revision", publicationSeq);
            event.put("state", state);
            event.put("preparationStatus", preparationStatus);
            event.put("eventType", eventType);
            byte[] encoded = JSON.toJSONString(event).getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if (encoded.length > ConversationEventDisplayBudget.NOTIFICATION_MAX_BYTES) {
                event.remove("eventType");
                encoded = JSON.toJSONString(event).getBytes(java.nio.charset.StandardCharsets.UTF_8);
            }
            if (encoded.length > ConversationEventDisplayBudget.NOTIFICATION_MAX_BYTES) {
                log.warn("display notification dropped conversationId={} turnId={} eventId={} bytes={}",
                        conversationId, turnId, eventId, encoded.length);
                return;
            }
            conversationRealtimePublisher.publish("conversation:" + conversationId,
                    ConversationEventDisplayBudget.DISPLAY_AVAILABLE_TYPE, event);
        } catch (Exception e) {
            log.warn("display notification failed conversationId={} turnId={} eventId={}: {}",
                    conversationId, turnId, eventId, e.getMessage());
        }
    }
}
