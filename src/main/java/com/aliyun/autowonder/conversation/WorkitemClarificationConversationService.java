package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.error.KeyedIllegalArgumentException;

import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.conversation.dto.ClarificationAttachmentVO;
import com.aliyun.autowonder.conversation.dto.ClarificationConversationVO;
import com.aliyun.autowonder.conversation.dto.ClarificationElicitationVO;
import com.aliyun.autowonder.conversation.dto.ClarificationSlashCommandVO;
import com.aliyun.autowonder.conversation.dto.ClarificationTurnVO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class WorkitemClarificationConversationService {

    private static final Logger log = LoggerFactory.getLogger(WorkitemClarificationConversationService.class);
    static final String CHANNEL = "WORKITEM_CLARIFICATION";
    static final String BIZ_REF_TYPE = "WORKITEM";

    private final AgentConversationDao convDao;
    private final AgentConversationTurnDao turnDao;
    private final AgentConversationService conversationService;
    private final AgentDao agentDao;
    private final ConversationRuntimePresence runtimePresence;
    private final ConversationElicitationService elicitationService;
    private final ConversationCommandsService commandsService;
    private final ConversationExecutorRouter executorRouter;
    private final ClarificationAttachmentService attachmentService;

    public WorkitemClarificationConversationService(AgentConversationDao convDao,
            AgentConversationTurnDao turnDao, AgentConversationService conversationService,
            AgentDao agentDao,
            ConversationRuntimePresence runtimePresence,
            ConversationElicitationService elicitationService,
            ConversationCommandsService commandsService,
            ConversationExecutorRouter executorRouter,
            ClarificationAttachmentService attachmentService) {
        this.convDao = convDao;
        this.turnDao = turnDao;
        this.conversationService = conversationService;
        this.agentDao = agentDao;
        this.runtimePresence = runtimePresence;
        this.elicitationService = elicitationService;
        this.commandsService = commandsService;
        this.executorRouter = executorRouter;
        this.attachmentService = attachmentService;
    }

    public void verifyConversationBelongsToWorkitem(Long tenantId, Long workitemId, Long conversationId) {
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null) {
            throw new KeyedIllegalArgumentException("conversation.not_found", null, "conversation not found");
        }
        if (!CHANNEL.equals(conv.getChannel()) || !BIZ_REF_TYPE.equals(conv.getBizRefType())
                || !workitemId.equals(conv.getBizRefId())) {
            throw new KeyedIllegalArgumentException("conversation.workitem_mismatch", null, "conversation does not belong to this workitem");
        }
    }

    public List<ClarificationConversationVO> listConversations(Long tenantId, Long workitemId, Long agentId) {
        List<AgentConversationDO> conversations = convDao.listByBizRef(
                tenantId, CHANNEL, BIZ_REF_TYPE, workitemId, agentId);
        return conversations.stream()
                .map(c -> toVO(c, null))
                .collect(Collectors.toList());
    }

    /**
     * The latest clarification conversation for the work item: lets the frontend settle identity and
     * conversation immediately when entering the panel. Picks one across agents by most recent activity;
     * returns null (not an error) when the work item has no conversations.
     */
    public ClarificationConversationVO getLatestConversation(Long tenantId, Long workitemId) {
        AgentConversationDO conv = convDao.findLatestByBizRefWithoutAgent(
                tenantId, CHANNEL, BIZ_REF_TYPE, workitemId);
        return conv == null ? null : toVO(conv, List.of());
    }

    public ClarificationConversationVO getConversation(Long tenantId, Long workitemId, Long conversationId) {
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null) {
            throw new KeyedIllegalArgumentException("conversation.not_found", null, "conversation not found");
        }
        if (!CHANNEL.equals(conv.getChannel()) || !BIZ_REF_TYPE.equals(conv.getBizRefType())
                || !workitemId.equals(conv.getBizRefId())) {
            throw new KeyedIllegalArgumentException("conversation.workitem_mismatch", null, "conversation does not belong to this workitem");
        }
        // History content is the core value of the detail API; a read failure must throw explicitly:
        // degrading to empty turns would disguise "read failed" as "no history" (one form of work item 55411's defect).
        AgentConversationTurnDO processing = turnDao.findActiveHistoryTurn(tenantId, conversationId);
        var page = turnPage(tenantId, workitemId, conversationId, null, 50);
        processing = ConversationTurnSnapshot.activeInbound(processing, page.items(),
                ClarificationTurnVO::getId, ClarificationTurnVO::getDirection, ClarificationTurnVO::getStatus, ClarificationTurnVO::getGmtCreate,
                () -> turnDao.findActiveHistoryTurn(tenantId, conversationId));
        var vo = toVO(conv, page.items(), processing,
                pendingElicitationsQuietly(tenantId, conversationId),
                commandsSnapshotQuietly(tenantId, conversationId));
        vo.setTurnsHasMore(page.hasMore());
        vo.setNextBeforeTurnId(page.nextBeforeTurnId());
        if (elicitationService != null) {
            vo.setQuestionHistory(List.of());
            vo.setQuestionHistoryPaged(true);
            vo.setAnswerDeliveries(elicitationService.listActiveAnswerDeliveryStatuses(tenantId, conversationId).stream()
                    .map(ClarificationElicitationVO::fromDelivery).toList());
        }
        return ConversationTurnHistory.envelope(page, bounded -> {
            vo.setTurns(bounded.items());
            vo.setTurnsHasMore(bounded.hasMore());
            vo.setNextBeforeTurnId(bounded.nextBeforeTurnId());
            return vo;
        });
    }

    public ConversationTurnHistory.ContentSegment turnContent(Long tenantId, Long workitemId,
            Long conversationId, Long turnId, String cursor) {
        verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        return ConversationTurnHistory.content(turnDao, tenantId, conversationId, turnId, cursor, false);
    }
    public ConversationQuestionHistory.Page questionPage(Long tenantId, Long workitemId, Long conversationId,
            Long turnId, Long beforeId, Long afterId) {
        verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        return elicitationService.questionPage(tenantId, conversationId, turnId, beforeId, afterId);
    }
    public ConversationQuestionHistory.Segment questionContent(Long tenantId, Long workitemId, Long conversationId,
            Long turnId, Long id, String cursor) {
        verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        return elicitationService.questionContent(tenantId, conversationId, turnId, id, cursor);
    }

    public ConversationTurnHistory.Page<ClarificationTurnVO> turnPage(Long tenantId, Long workitemId,
            Long conversationId, Long beforeTurnId, Integer limit) {
        return turnPage(tenantId, workitemId, conversationId, beforeTurnId, null, limit);
    }
    public ConversationTurnHistory.Page<ClarificationTurnVO> turnPage(Long tenantId, Long workitemId,
            Long conversationId, Long beforeTurnId, Long afterTurnId, Integer limit) {
        verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        var page = ConversationTurnHistory.page(turnDao, tenantId, conversationId, beforeTurnId, afterTurnId, limit, false);
        List<AgentConversationTurnDO> turns = page.items();
        List<Long> turnIds = turns.stream()
                .map(AgentConversationTurnDO::getId)
                .filter(id -> id != null)
                .collect(Collectors.toList());
        Map<Long, List<ClarificationAttachmentVO>> attachmentsByTurn =
                attachmentService.listByTurnIds(tenantId, conversationId, turnIds);
        return page.map(t -> ClarificationTurnVO.builder()
                        .id(t.getId())
                        .direction(t.getDirection())
                        .content(t.getContent())
                        .contentHasMore(t.isContentHasMore())
                        .status(t.getStatus())
                        .error(t.getError())
                        .display(ConversationTurnDisplay.project(CHANNEL, t.getSourceContext()))
                        .attachments(attachmentsByTurn.getOrDefault(t.getId(), List.of()))
                        .gmtCreate(t.getGmtCreate())
                        .build());
    }

    /** Pending cards are helper information: degrade to an empty list on failure; existing history still returns normally. */
    private List<ClarificationElicitationVO> pendingElicitationsQuietly(Long tenantId, Long conversationId) {
        try {
            return pendingElicitationVOs(tenantId, conversationId);
        } catch (RuntimeException e) {
            log.warn("pending elicitations degraded tenantId={} conversationId={}: {}", tenantId,
                    conversationId, e.getMessage());
            return List.of();
        }
    }

    /** The command snapshot (Redis seed) is helper information: degrade to an empty list on failure; existing history still returns normally. */
    private List<ClarificationSlashCommandVO> commandsSnapshotQuietly(Long tenantId, Long conversationId) {
        try {
            return commandsService.snapshot(tenantId, conversationId);
        } catch (RuntimeException e) {
            log.warn("commands snapshot degraded tenantId={} conversationId={}: {}", tenantId,
                    conversationId, e.getMessage());
            return List.of();
        }
    }

    private List<ClarificationElicitationVO> pendingElicitationVOs(Long tenantId, Long conversationId) {
        return elicitationService.listPending(tenantId, conversationId).stream()
                .map(record -> ClarificationElicitationVO.builder()
                        .requestId(record.getRequestId())
                        .turnId(record.getTurnId())
                        .mode(record.getMode())
                        .message(record.getMessage())
                        .requestedSchema(record.getSchemaJson())
                        .status(record.getStatus())
                        .gmtCreate(record.getGmtCreate())
                        .build())
                .collect(Collectors.toList());
    }

    /** Submit an answer to a question card. Ownership validation precedes card operations to prevent guessing conversationIds across work items. */
    public void replyElicitation(Long tenantId, Long workitemId, Long conversationId,
            String requestId, String action, String content) {
        replyElicitation(tenantId, workitemId, conversationId, requestId, action, content, null);
    }

    public void replyElicitation(Long tenantId, Long workitemId, Long conversationId,
            String requestId, String action, String content, Long respondingUserId) {
        verifyConversationBelongsToWorkitem(tenantId, workitemId, conversationId);
        elicitationService.reply(tenantId, conversationId, requestId, action, content, respondingUserId);
    }

    @Transactional
    public ClarificationConversationVO getOrCreateConversation(Long tenantId, Long workitemId, Long agentId) {
        AgentConversationDO existing = convDao.findLatestByBizRef(
                tenantId, CHANNEL, BIZ_REF_TYPE, workitemId, agentId);
        if (existing != null) {
            return getConversation(tenantId, workitemId, existing.getId());
        }
        return createConversation(tenantId, workitemId, agentId);
    }

    @Transactional
    public ClarificationConversationVO createConversation(Long tenantId, Long workitemId, Long agentId) {
        AgentDO agent = agentDao.findById(agentId);
        if (agent == null) {
            throw new KeyedIllegalArgumentException("conversation.agent_not_found", null, "agent not found");
        }
        Long executorId = executorRouter.select(tenantId, agentId,
                requireOnlineVersion(agent), null);

        AgentConversationDO conv = new AgentConversationDO();
        conv.setTenantId(tenantId);
        conv.setAgentId(agentId);
        conv.setAgentVersionId(agent.getOnlineVersionId());
        conv.setChannel(CHANNEL);
        conv.setBizRefType(BIZ_REF_TYPE);
        conv.setBizRefId(workitemId);
        conv.setChannelConversationId(UUID.randomUUID().toString());
        conv.setExecutorId(executorId);
        conv.setStatus("ACTIVE");
        // A newly created empty conversation has no dialogue record: do not write last_turn_at; default conversation selection only recognizes conversations that were "recently talked in".
        convDao.insert(conv);

        return toVO(conv, List.of());
    }

    @Transactional
    public void submitTurn(Long tenantId, Long workitemId, Long conversationId, Long userId,
            String content, String clientMessageId, List<Long> attachmentIds) {
        if (userId == null || userId <= 0) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null) {
            throw new KeyedIllegalArgumentException("conversation.not_found", null, "conversation not found");
        }
        if (!CHANNEL.equals(conv.getChannel()) || !BIZ_REF_TYPE.equals(conv.getBizRefType())
                || !workitemId.equals(conv.getBizRefId())) {
            throw new KeyedIllegalArgumentException("conversation.workitem_mismatch", null, "conversation does not belong to this workitem");
        }
        boolean hasAttachments = attachmentIds != null && !attachmentIds.isEmpty();
        if ((content == null || content.trim().isEmpty()) && !hasAttachments) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        // With attachments we must be able to locate exactly one message, otherwise retries would double-bind / double-deliver.
        if (hasAttachments && (clientMessageId == null || clientMessageId.isBlank())) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        String externalMsgId = "web-clarification:" + conversationId + ":"
                + (clientMessageId == null || clientMessageId.isBlank()
                        ? java.util.UUID.randomUUID().toString() : clientMessageId);
        AgentConversationTurnDO existing = turnDao.findByExternalMsgId(tenantId, externalMsgId);
        if (existing == null && clientMessageId != null && !clientMessageId.isBlank()) {
            AgentConversationTurnDO legacy = turnDao.findByExternalMsgId(
                    tenantId, "web-clarification:" + clientMessageId);
            if (legacy != null && conversationId.equals(legacy.getConversationId())) {
                existing = legacy;
            }
        }
        if (existing != null) {
            if (!conversationId.equals(existing.getConversationId())
                    || !userId.equals(existing.getSubmittedUserId())
                    || !"IN".equals(existing.getDirection())) {
                throw new BizException(ErrorCode.CONFLICT);
            }
            List<Long> unbound = attachmentService.verifyReplay(
                    tenantId, conversationId, userId, attachmentIds, existing.getId());
            // On retry, complete the binding of attachments from the previous attempt that may not have bound, onto this already-persisted message (idempotent).
            attachmentService.bindToTurn(tenantId, conversationId, userId, unbound, existing.getId());
            return;
        }
        AgentDO agent = agentDao.findById(conv.getAgentId());
        Long executorId = executorRouter.select(tenantId, conv.getAgentId(),
                requireOnlineVersion(agent), conv.getExecutorId());
        if (executorId == null && !executorRouter.canQueueOnOwner(tenantId, conv.getAgentId(),
                requireOnlineVersion(agent), conv.getExecutorId(), false)) {
            throw new BizException(ErrorCode.CLARIFICATION_EXECUTOR_OFFLINE);
        }
        if (executorId != null && !executorId.equals(conv.getExecutorId())) {
            convDao.updateExecutor(tenantId, conversationId, executorId);
        }
        List<Long> bindableIds = attachmentService.requireBindableIds(
                tenantId, conversationId, userId, attachmentIds);
        String normalizedContent = content == null || content.isBlank() ? "" : content;
        conversationService.submitTurn(tenantId, conv.getAgentId(), CHANNEL,
                conv.getChannelConversationId(), normalizedContent, externalMsgId, null, userId);
        AgentConversationTurnDO turn = turnDao.findByExternalMsgId(tenantId, externalMsgId);
        if (turn == null) {
            throw new IllegalStateException("clarification turn was not persisted");
        }
        // Persisting the user message already counts as a conversation: default selection uses last_turn_at and must not wait for the executor ack or the reply to finish.
        convDao.updateLastTurnAt(tenantId, conversationId, new Date());
        // Bind in the same transaction as the message: a binding failure (attachment concurrently deleted/sent) rolls back everything, avoiding a delivered message with lost attachments.
        attachmentService.bindToTurn(tenantId, conversationId, userId, bindableIds, turn.getId());
    }

    public void cancelTurn(Long tenantId, Long workitemId, Long conversationId, Long turnId) {
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null) {
            throw new KeyedIllegalArgumentException("conversation.not_found", null, "conversation not found");
        }
        if (!CHANNEL.equals(conv.getChannel()) || !BIZ_REF_TYPE.equals(conv.getBizRefType())
                || !workitemId.equals(conv.getBizRefId())) {
            throw new KeyedIllegalArgumentException("conversation.workitem_mismatch", null, "conversation does not belong to this workitem");
        }
        conversationService.requestTurnCancel(tenantId, conversationId, turnId);
    }

    private Long requireOnlineVersion(AgentDO agent) {
        if (agent == null || agent.getOnlineVersionId() == null) {
            throw new IllegalStateException("agent has no online version");
        }
        return agent.getOnlineVersionId();
    }

    private ClarificationConversationVO toVO(AgentConversationDO conv, List<ClarificationTurnVO> turns) {
        return toVO(conv, turns, null, List.of(), List.of());
    }

    private ClarificationConversationVO toVO(AgentConversationDO conv, List<ClarificationTurnVO> turns,
            AgentConversationTurnDO processing, List<ClarificationElicitationVO> pendingElicitations,
            List<ClarificationSlashCommandVO> availableCommands) {
        boolean executorOnline = executorOnlineQuietly(conv.getExecutorId());
        boolean streamingSupported = executorOnline
                && protocolFeatureQuietly(conv.getExecutorId(), "CONVERSATION_TURN_EVENT");
        boolean cancelSupported = executorOnline
                && protocolFeatureQuietly(conv.getExecutorId(), "CONVERSATION_TURN_CANCEL");
        // While offline, card submission is bound to fail (the answer needs a dispatched frame), so the entry should not light up either.
        boolean acpInteractionSupported = executorOnline
                && protocolFeatureQuietly(conv.getExecutorId(),
                        "CONVERSATION_ACP_INTERACTION_V1");
        AgentDO agent = agentDao.findById(conv.getAgentId());
        return ClarificationConversationVO.builder()
                .id(conv.getId())
                .agentId(conv.getAgentId())
                .agentName(agent != null ? agent.getName() : null)
                .channelConversationId(conv.getChannelConversationId())
                .status(conv.getStatus())
                .executorOnline(executorOnline)
                .streamingSupported(streamingSupported)
                .cancelSupported(cancelSupported)
                .acpInteractionSupported(acpInteractionSupported)
                .cliSessionRef(conv.getCliSessionRef())
                .processingStatus(processing != null ? processing.getStatus() : null)
                .processingTurnId(processing != null ? processing.getId() : null)
                .lastTurnAt(conv.getLastTurnAt())
                .gmtCreate(conv.getGmtCreate())
                .turns(turns)
                .pendingElicitations(pendingElicitations)
                .availableCommands(availableCommands)
                .build();
    }

    /** Online status is a helper capability: a failed query degrades to offline with a diagnostic log and never blocks returning history. */
    private boolean executorOnlineQuietly(Long executorId) {
        if (executorId == null || runtimePresence == null) {
            return false;
        }
        try {
            return runtimePresence.isExecutorOnline(executorId);
        } catch (RuntimeException e) {
            log.warn("executor presence degraded executorId={}: {}", executorId, e.getMessage());
            return false;
        }
    }

    /** Protocol feature negotiation is also helper information: failures degrade to unsupported and never block returning history. */
    private boolean protocolFeatureQuietly(Long executorId, String feature) {
        if (executorId == null || runtimePresence == null) {
            return false;
        }
        try {
            return runtimePresence.supportsProtocolFeature(executorId, feature);
        } catch (RuntimeException e) {
            log.warn("protocol feature degraded executorId={} feature={}: {}", executorId, feature,
                    e.getMessage());
            return false;
        }
    }
}
