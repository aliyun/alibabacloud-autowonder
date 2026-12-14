package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.json.Feature;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * Lifecycle of ACP question cards: accept executor uplink events, take user answers, link with turn
 * cancellation, and apply the 30-minute fallback expiry.
 *
 * <p>The answer, cancel and expiry paths race for the same PENDING → terminal transition, all funneled
 * through {@link AgentConversationElicitationDao#settleIfPending}; only the winner of the transition
 * produces follow-up side effects. System expiry only stops execution; it never sends a synthetic answer.
 *
 * <p>Logs are <b>strictly forbidden</b> from printing {@code answerJson} and {@code schemaJson}: both
 * carry user-entered business content and agent-generated question text, which may be sensitive.
 */
@Service
public class ConversationElicitationService {

    private static final Logger log = LoggerFactory.getLogger(ConversationElicitationService.class);

    /** Type prefix for card events, matching the dispatch condition in ConversationTurnEventService. */
    public static final String EVENT_TYPE_PREFIX = "acp_elicitation";
    private static final String EVENT_OPENED = "acp_elicitation";
    private static final String EVENT_RESOLVED = "acp_elicitation_resolved";

    private static final String STATUS_PENDING = "PENDING";
    private static final String STATUS_ANSWERED = "ANSWERED";
    private static final String STATUS_DECLINED = "DECLINED";
    private static final String STATUS_CANCELED = "CANCELED";
    private static final String STATUS_EXPIRED = "EXPIRED";

    private static final String ACTION_ACCEPT = "accept";
    private static final String ACTION_DECLINE = "decline";
    private static final String ACTION_CANCEL = "cancel";

    private static final String DEFAULT_MODE = "form";
    /** Aligned with VARCHAR(1024) of agent_conversation_elicitation.message. */
    private static final int MAX_MESSAGE_LENGTH = 1024;

    private static final String TURN_STATUS_PROCESSING = "PROCESSING";

    private final AgentConversationElicitationDao elicitationDao;
    private final AgentConversationDao convDao;
    private final ConversationTransport transport;
    private final ConversationRuntimePresence runtimePresence;
    private final AgentConversationTurnDao turnDao;
    /** Setter injection: ConversationTurnEventService also holds this service, so constructor injection would create a cycle. */
    private ConversationBrowserEventPublisher browserEventPublisher;
    private ConversationAnswerDeliveryService answerDeliveryService;
    private long expiryCursor;
    @Autowired(required = false)
    public void setAnswerDeliveryService(ConversationAnswerDeliveryService service) { this.answerDeliveryService=service; }

    public ConversationElicitationService(AgentConversationElicitationDao elicitationDao,
            AgentConversationDao convDao, ConversationTransport transport,
            ConversationRuntimePresence runtimePresence, AgentConversationTurnDao turnDao) {
        this.elicitationDao = elicitationDao;
        this.convDao = convDao;
        this.transport = transport;
        this.runtimePresence = runtimePresence;
        this.turnDao = turnDao;
    }

    @Autowired(required = false)
    public void setBrowserEventPublisher(
            ConversationBrowserEventPublisher browserEventPublisher) {
        this.browserEventPublisher = browserEventPublisher;
    }

    /**
     * Accept {@code acp_elicitation*} events uplinked by the executor.
     *
     * <p>This runs on the event hot path: one malformed event must not interrupt the whole event
     * stream, so all parsing and state problems only log a warn and never throw.
     */
    @org.springframework.transaction.annotation.Transactional
    public String onEvent(long tenantId, long conversationId, long turnId, String eventType,
            String payload) {
        String requestId;
        JSONObject data;
        try {
            // All questions of one elicitation are stored together in the JSON object
            // schema_json.requestedSchema.properties; the table has no order/seq column, so question
            // order exists only in key order. fastjson backs JSONObject with a HashMap by default, and
            // toJSONString before persisting would reorder keys into hash-bucket order, scrambling the
            // questions the user sees — order-preserving parsing is mandatory here.
            JSONObject root = payload == null ? null
                    : JSON.parseObject(payload, Feature.OrderedField);
            data = root == null ? null : root.getJSONObject("data");
            requestId = data == null ? null : data.getString("requestId");
        } catch (RuntimeException e) {
            log.warn("acp elicitation event payload unparsable conversationId={} turnId={} type={}",
                    conversationId, turnId, eventType);
            return null;
        }
        if (requestId == null || requestId.isBlank()) {
            log.warn("acp elicitation event without requestId conversationId={} turnId={} type={}",
                    conversationId, turnId, eventType);
            return null;
        }
        if (EVENT_OPENED.equals(eventType)) {
            return openPending(tenantId, conversationId, turnId, requestId, data);
        } else if (EVENT_RESOLVED.equals(eventType)) {
            settleFromRuntime(tenantId, conversationId, requestId, data.getString("action"));
        } else {
            log.info("acp elicitation event type not handled conversationId={} type={}",
                    conversationId, eventType);
        }
        return null;
    }

    private String openPending(long tenantId, long conversationId, long turnId, String requestId,
            JSONObject data) {
        AgentConversationElicitationDO record = new AgentConversationElicitationDO();
        record.setTenantId(tenantId);
        record.setConversationId(conversationId);
        record.setTurnId(turnId);
        record.setRequestId(requestId);
        String mode = data.getString("mode");
        record.setMode(mode == null || mode.isBlank() ? DEFAULT_MODE : mode);
        record.setMessage(truncateMessage(data.getString("message")));
        JSONObject requestedSchema = data.getJSONObject("requestedSchema");
        record.setSchemaJson(requestedSchema == null ? null : requestedSchema.toJSONString());
        record.setStatus(STATUS_PENDING);
        {
            AgentConversationTurnDO turn = turnDao.findByConversationTurnForUpdate(tenantId, conversationId, turnId);
            if (AgentConversationService.questionExpiryStop(turn) != null) record.setStatus(STATUS_CANCELED);
            AgentConversationDO conv = convDao.findById(tenantId, conversationId);
            if (turn != null && turn.getDispatchAttempt() != null && turn.getDispatchAttempt() > 0
                    && conv != null && conv.getExecutorId() != null) {
                if (data.getIntValue("answerProtocolVersion") == 1) record.setAnswerProtocolVersion(1);
                record.setDispatchAttempt(turn.getDispatchAttempt());
                record.setExecutorId(conv.getExecutorId());
            }
        }
        // Idempotency relies on INSERT IGNORE against uk_conv_request; no extra query on the hot path.
        int inserted = elicitationDao.insertIfAbsent(record);
        if (STATUS_CANCELED.equals(record.getStatus())) {
            boolean settled = inserted == 1 || elicitationDao.settleIfPending(tenantId, conversationId,
                    requestId, STATUS_CANCELED, null) == 1;
            if (settled) afterCommit(() -> notifySystemStopped(List.of(record)));
        }
        log.info("acp elicitation opened conversationId={} turnId={} requestId={} mode={}",
                conversationId, turnId, requestId, record.getMode());
        return record.getStatus();
    }

    private void settleFromRuntime(long tenantId, long conversationId, String requestId,
            String action) {
        String status = terminalStatusOf(action);
        if (status == null) {
            log.warn("acp elicitation resolved with unknown action conversationId={} requestId={} action={}",
                    conversationId, requestId, action);
            return;
        }
        // answerJson passes null: the answer was already persisted by reply(); resolved is only the
        // executor's confirmation echo. Records already terminal cannot win this transition, so the
        // answer in the database is never overwritten.
        int settled = elicitationDao.settleIfPending(tenantId, conversationId, requestId, status, null);
        log.info("acp elicitation resolved conversationId={} requestId={} status={} settled={}",
                conversationId, requestId, status, settled);
    }

    /**
     * User submits an answer. After validation passes, first win the state transition; only the winner
     * dispatches the frame.
     *
     * @param action accept or decline; cancel is a server-internal cancellation linkage action and is not accepted from external submissions
     */
    public void reply(long tenantId, long conversationId, String requestId, String action,
            String answerJson) {
        reply(tenantId, conversationId, requestId, action, answerJson, null);
    }

    public void reply(long tenantId, long conversationId, String requestId, String action,
            String answerJson, Long respondingUserId) {
        AgentConversationElicitationDO record =
                elicitationDao.findByRequestId(tenantId, conversationId, requestId);
        if (record == null) {
            // findByRequestId is scoped by conversationId; cross-conversation requestId guesses land here.
            throw BizException.keyed(ErrorCode.NOT_FOUND, "conversation.elicitation_not_found",
                    new Object[]{requestId}, "elicitation not found in this conversation: " + requestId);
        }
        AgentConversationTurnDO origin = turnDao.findByConversationTurn(tenantId, conversationId, record.getTurnId());
        if (origin != null && origin.getSubmittedUserId() != null
                && !origin.getSubmittedUserId().equals(respondingUserId)) {
            throw BizException.keyed(ErrorCode.NO_PERMISSION, "conversation.actor_reply_forbidden", null,
                    "only the original message sender may answer this question");
        }
        if (Integer.valueOf(1).equals(record.getAnswerProtocolVersion()) && answerDeliveryService != null) {
            String normalized = normalizeReply(record.getSchemaJson(), action, answerJson);
            answerDeliveryService.submit(tenantId, conversationId, requestId, action, normalized);
            return;
        }
        if (!STATUS_PENDING.equals(record.getStatus())) {
            throw BizException.keyed(ErrorCode.CONFLICT, "conversation.elicitation_settled",
                    new Object[]{record.getStatus()}, "elicitation already settled: " + record.getStatus());
        }
        String normalizedAnswer = normalizeReply(record.getSchemaJson(), action, answerJson);
        AgentConversationDO conv = requireOnlineConversation(tenantId, conversationId);

        String status = ACTION_ACCEPT.equals(action) ? STATUS_ANSWERED : STATUS_DECLINED;
        int settled = legacyAnswerTransaction(() -> {
            requireProcessingTurn(tenantId, conversationId, record.getTurnId());
            return elicitationDao.settleIfPending(tenantId, conversationId, requestId, status, normalizedAnswer);
        });
        if (settled != 1) {
            // The expiry task or cancellation linkage just won first; the answer has nowhere to go.
            throw BizException.keyed(ErrorCode.CONFLICT, "conversation.elicitation_concurrent",
                    new Object[]{requestId}, "elicitation was settled concurrently: " + requestId);
        }
        try {
            transport.sendElicitationReply(conv, record.getTurnId(), requestId, action,
                    normalizedAnswer);
        } catch (RuntimeException e) {
            // The card is already terminal but the answer was not delivered; without compensating back
            // to PENDING the user could never answer again. Only roll back records still sitting in the
            // terminal state this call just wrote, to avoid overwriting a concurrent winner.
            int restored = legacyAnswerTransaction(() -> {
                var current = turnDao.findByConversationTurnForUpdate(tenantId, conversationId, record.getTurnId());
                // The admitted human answer is history if a later stop won. Never reopen its request.
                if (AgentConversationService.questionExpiryStop(current) != null) return 0;
                return elicitationDao.restorePendingIfStatus(tenantId, conversationId, requestId, status);
            });
            log.warn("acp elicitation reply delivery failed, restored={} conversationId={} "
                    + "requestId={}: {}", restored, conversationId, requestId, e.getMessage());
            throw e;
        }
        log.info("acp elicitation replied conversationId={} turnId={} requestId={} action={}",
                conversationId, record.getTurnId(), requestId, action);
    }

    private org.springframework.transaction.support.TransactionTemplate legacyAnswerAdmission;

    @Autowired
    void configureLegacyAnswerTransaction(org.springframework.transaction.PlatformTransactionManager manager) {
        legacyAnswerAdmission = new org.springframework.transaction.support.TransactionTemplate(manager);
        legacyAnswerAdmission.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    private int legacyAnswerTransaction(java.util.function.Supplier<Integer> action) {
        // The caller's authorization read may have a transaction; do not carry answer row locks
        // into legacy transport. Only admission and conditional compensation happen here.
        return legacyAnswerAdmission == null ? action.get() : legacyAnswerAdmission.execute(status -> action.get());
    }

    /**
     * When the turn is no longer PROCESSING, the executor-side pending JSON-RPC request is long gone
     * and the answer would fall into a black hole. Intercept before settling to a terminal state,
     * otherwise the card becomes ANSWERED while the Agent never receives it.
     */
    private void requireProcessingTurn(long tenantId, long conversationId, long turnId) {
        AgentConversationTurnDO turn = turnDao.findByConversationTurnForUpdate(tenantId, conversationId,
                turnId);
        if (turn == null || !TURN_STATUS_PROCESSING.equals(turn.getStatus())
                || AgentConversationService.questionExpiryStop(turn) != null) {
            throw BizException.keyed(ErrorCode.CONFLICT, "conversation.elicitation_turn_inactive",
                    new Object[]{String.valueOf(turnId)}, "elicitation turn is no longer processing: " + turnId);
        }
    }

    /**
     * Validate and normalize the answer payload. decline never carries an answer — the user clicked
     * "skip", and form content left over in the UI must not be handed to the Agent as an answer.
     *
     * <p>accept also needs a fallback check against the card's own schema: a frontend that only blocks
     * required may still send partial answers as complete ones; re-check against the declared fields
     * before settling, otherwise the agent continues executing with an incomplete answer sheet.
     */
    private String normalizeReply(String schemaJson, String action, String answerJson) {
        if (ACTION_DECLINE.equals(action)) {
            return null;
        }
        if (!ACTION_ACCEPT.equals(action)) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "conversation.elicitation_action_unsupported",
                    new Object[]{action}, "unsupported elicitation action: " + action);
        }
        if (answerJson == null || answerJson.isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "conversation.elicitation_answer_required", null, "elicitation answer is required");
        }
        // content must be a JSON object: frame construction puts it under the content key; arrays, bare
        // scalars and literal null all blow up at delivery time, when the card has already settled to ANSWERED.
        Object parsed;
        try {
            parsed = JSON.parse(answerJson);
        } catch (RuntimeException e) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "conversation.elicitation_answer_object", null, "elicitation answer must be a JSON object");
        }
        if (!(parsed instanceof JSONObject)) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "conversation.elicitation_answer_object", null, "elicitation answer must be a JSON object");
        }
        ElicitationAnswerValidator.validate(schemaJson, (JSONObject) parsed);
        return answerJson;
    }

    private AgentConversationDO requireOnlineConversation(long tenantId, long conversationId) {
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null || conv.getExecutorId() == null
                || !runtimePresence.isExecutorOnline(conv.getExecutorId())) {
            // Check online before settling: otherwise the card becomes ANSWERED while the executor never
            // receives the answer, and the user can neither see progress nor answer again.
            throw new IllegalStateException("RUNTIME_OFFLINE");
        }
        return conv;
    }

    /**
     * Before turn cancellation, set all pending cards of the turn to CANCELED, <b>writing to the
     * database only, with no side effects</b>.
     *
     * <p>Split into two steps because callers are all inside transactions: the state transition must
     * commit atomically with the turn status and be rollbackable with the transaction, while the cancel
     * frame sent to the executor is not rollbackable — if the transaction rolls back after the frame
     * went out, the card returns to PENDING while the executor-side requestId is already canceled, and
     * a later user answer would be accepted by the server but never delivered.
     *
     * <p>Returns the records that actually won the state transition; the caller must use them to call
     * {@link #notifyCanceled(List)} <b>after commit</b>.
     */
    public List<AgentConversationElicitationDO> settlePendingForTurn(long tenantId,
            long conversationId, long turnId) {
        turnDao.findByConversationTurnForUpdate(tenantId, conversationId, turnId);
        elicitationDao.closeAnswerDeliveriesForTurn(tenantId, conversationId, turnId);
        List<AgentConversationElicitationDO> settled = new ArrayList<>();
        for (AgentConversationElicitationDO record : elicitationDao.listPendingByTurn(tenantId, turnId)) {
            if (elicitationDao.settleIfPending(record.getTenantId(), record.getConversationId(),
                    record.getRequestId(), STATUS_CANCELED, null) == 1) {
                settled.add(record);
            }
            // Losing the race means the user answered at the same moment and the answer was already dispatched; do not send a contradictory action.
        }
        return settled;
    }

    /** Emit the side effects accumulated by {@link #settlePendingForTurn}. Must be called after the transaction commits. */
    public void notifyCanceled(List<AgentConversationElicitationDO> settled) {
        for (AgentConversationElicitationDO record : settled) {
            notifyRuntimeBestEffort(record, ACTION_CANCEL, STATUS_CANCELED);
            notifyBrowserBestEffort(record, ACTION_CANCEL, STATUS_CANCELED);
        }
    }

    /** System expiry stops the execution; it never fabricates an ACP answer. */
    public synchronized void expirePending(Date cutoff, int limit) {
        int boundedLimit = Math.max(1, limit);
        var page = elicitationDao.listPendingOlderThan(cutoff, expiryCursor, boundedLimit);
        for (var record : page) {
            // Advance even for permanently unprovable identities or transient per-row failures.
            expiryCursor = record.getId();
            try {
                if (answerDeliveryService != null) answerDeliveryService.expireQuestion(record, cutoff);
            } catch (RuntimeException e) {
                log.warn("question expiry deferred conversationId={} turnId={}", record.getConversationId(), record.getTurnId(), e);
            }
        }
        if (page.size() < boundedLimit) expiryCursor = 0;
    }

    /** Caller holds conversation coordination, then the current turn row lock. */
    List<AgentConversationElicitationDO> expireForAttempt(AgentConversationElicitationDO candidate,
            Date cutoff, AgentConversationTurnDO turn, AgentConversationDO conv) {
        var row = elicitationDao.findByRequestIdForUpdate(candidate.getTenantId(),
                candidate.getConversationId(), candidate.getRequestId());
        if (row == null || !STATUS_PENDING.equals(row.getStatus()) || row.getGmtCreate() == null
                || !row.getGmtCreate().before(cutoff)
                || !java.util.Objects.equals(row.getTurnId(), turn.getId())
                || !java.util.Objects.equals(row.getDispatchAttempt(), candidate.getDispatchAttempt())
                || !java.util.Objects.equals(row.getExecutorId(), candidate.getExecutorId())) return List.of();
        if (row.getDispatchAttempt() == null && row.getExecutorId() == null) {
            // Old legacy rows have no identity. Missing timestamps prove nothing.
            // TIMESTAMP precision is seconds, so equal seconds remain a valid first dispatch.
            if (turn.getLastDispatchAt() == null
                    || turn.getLastDispatchAt().getTime() / 1000 > row.getGmtCreate().getTime() / 1000) return List.of();
        } else if (!java.util.Objects.equals(row.getDispatchAttempt(), turn.getDispatchAttempt())
                || !java.util.Objects.equals(row.getExecutorId(), conv.getExecutorId())) return List.of();
        if (elicitationDao.settleIfPending(row.getTenantId(), row.getConversationId(),
                row.getRequestId(), STATUS_EXPIRED, row.getAnswerJson()) != 1) return List.of();
        row.setStatus(STATUS_EXPIRED);
        List<AgentConversationElicitationDO> settled = new ArrayList<>();
        settled.add(row);
        // Preserve real answers and truthful uncertainty. This path sends no question replies.
        settled.addAll(settlePendingForTurn(row.getTenantId(), row.getConversationId(), row.getTurnId()));
        return settled;
    }

    private void afterCommit(Runnable effect) {
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()
                && org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive()) {
            org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                    new org.springframework.transaction.support.TransactionSynchronization() {
                        @Override public void afterCommit() { effect.run(); }
                    });
        } else effect.run();
    }

    void notifySystemStopped(List<AgentConversationElicitationDO> settled) {
        for (var row : settled) {
            notifyBrowserBestEffort(row, ACTION_CANCEL,
                    STATUS_EXPIRED.equals(row.getStatus()) ? STATUS_EXPIRED : STATUS_CANCELED, true);
        }
    }

    /**
     * Push an {@code acp_elicitation_resolved} to the browser when a card reaches a terminal state.
     *
     * <p>Without the push, after the executor goes offline or times out the frontend card stays
     * unresolved forever: the user cannot see that the card is invalid and keeps filling in a form
     * whose answers nobody receives.
     *
     * <p>Best-effort like the executor frame: the state is already persisted, and a push failure must
     * not stall the remaining cards or the subsequent cancel / expiry flow.
     */
    private void notifyBrowserBestEffort(AgentConversationElicitationDO record, String action,
            String status) {
        notifyBrowserBestEffort(record, action, status, false);
    }

    private void notifyBrowserBestEffort(AgentConversationElicitationDO record, String action,
            String status, boolean committed) {
        if (browserEventPublisher == null) {
            return;
        }
        JSONObject data = new JSONObject();
        data.put("requestId", record.getRequestId());
        data.put("action", action);
        data.put("status", status);
        JSONObject payload = new JSONObject();
        payload.put("type", EVENT_RESOLVED);
        payload.put("data", data);
        try {
            if (committed) {
                browserEventPublisher.publishCommittedServerEvent(record.getTenantId(),
                        record.getConversationId(), record.getTurnId(), EVENT_RESOLVED, payload.toJSONString());
            } else {
                browserEventPublisher.publishServerEvent(record.getTenantId(),
                        record.getConversationId(), record.getTurnId(), EVENT_RESOLVED, payload.toJSONString());
            }
        } catch (RuntimeException e) {
            log.warn("acp elicitation {} browser push failed conversationId={} requestId={}: {}",
                    status, record.getConversationId(), record.getRequestId(), e.getMessage());
        }
    }

    /**
     * Delivery on the batch path is best-effort: states are already terminal, and one card's delivery
     * failure must not stall the remaining cards or the subsequent cancel / expiry flow. The executor
     * side has its own 30-minute timeout fallback.
     */
    private void notifyRuntimeBestEffort(AgentConversationElicitationDO record, String action,
            String status) {
        AgentConversationDO conv = convDao.findById(record.getTenantId(),
                record.getConversationId());
        if (conv == null || conv.getExecutorId() == null) {
            log.info("acp elicitation {} not delivered: conversation or executor gone "
                            + "conversationId={} requestId={}",
                    status, record.getConversationId(), record.getRequestId());
            return;
        }
        try {
            transport.sendElicitationReply(conv, record.getTurnId(), record.getRequestId(),
                    action, null);
            log.info("acp elicitation {} delivered conversationId={} turnId={} requestId={}",
                    status, record.getConversationId(), record.getTurnId(), record.getRequestId());
        } catch (RuntimeException e) {
            log.warn("acp elicitation {} delivery failed conversationId={} requestId={}: {}",
                    status, record.getConversationId(), record.getRequestId(), e.getMessage());
        }
    }

    /** For conversation detail to echo unresolved cards; the browser restores cards from this after a refresh. */
    public List<AgentConversationElicitationDO> listPending(long tenantId, long conversationId) {
        return elicitationDao.listPendingByConversation(tenantId, conversationId);
    }

    public List<AgentConversationElicitationDO> listQuestionHistory(long tenantId, long conversationId) {
        return elicitationDao.listQuestionHistory(tenantId, conversationId);
    }
    public List<AgentConversationElicitationDO> listActiveAnswerDeliveryStatuses(long tenantId, long conversationId) {
        return elicitationDao.listActiveAnswerDeliveryStatuses(tenantId, conversationId);
    }
    public ConversationQuestionHistory.Page questionPage(long tenantId, long conversationId, long turnId,
            Long beforeId, Long afterId) {
        return ConversationQuestionHistory.page(elicitationDao, tenantId, conversationId, turnId, beforeId, afterId);
    }
    public ConversationQuestionHistory.Segment questionContent(long tenantId, long conversationId, long turnId,
            long id, String cursor) {
        return ConversationQuestionHistory.content(elicitationDao, tenantId, conversationId, turnId, id, cursor);
    }

    public List<AgentConversationElicitationDO> listAnswerDeliveries(long tenantId, long conversationId) {
        return elicitationDao.listAnswerDeliveries(tenantId, conversationId);
    }

    private String terminalStatusOf(String action) {
        if (ACTION_ACCEPT.equals(action)) {
            return STATUS_ANSWERED;
        }
        if (ACTION_DECLINE.equals(action)) {
            return STATUS_DECLINED;
        }
        if (ACTION_CANCEL.equals(action)) {
            return STATUS_CANCELED;
        }
        return null;
    }

    private String truncateMessage(String message) {
        if (message == null || message.length() <= MAX_MESSAGE_LENGTH) {
            return message;
        }
        return message.substring(0, MAX_MESSAGE_LENGTH);
    }
}
