package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.conversation.dto.ClarificationElicitationVO;
import com.aliyun.autowonder.conversation.dto.PlatformConversationVO;
import com.aliyun.autowonder.conversation.dto.PlatformShareVO;
import com.aliyun.autowonder.conversation.dto.PlatformTurnVO;
import com.aliyun.autowonder.workspace.WorkspaceService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Business entry point for platform assistant conversations.
 *
 * <p>Every method goes through {@link PlatformConversationAccessService} before touching data: reads
 * are admitted directly, writes recognize only the Owner. Once persisted, the conversation owner never
 * changes; renaming, archiving and sharing do not affect it.
 */
@Service
public class PlatformConversationService {
    @org.springframework.beans.factory.annotation.Autowired
    private PlatformConversationImageService imageService;

    private static final String CHANNEL = PlatformConversationChannel.CHANNEL;
    private static final String STATUS_ACTIVE = "ACTIVE";
    private static final String TITLE_SOURCE_USER = "USER";
    private static final String TITLE_SOURCE_AUTO = "AUTO";
    private static final int MAX_TITLE_LENGTH = 255;
    private static final int AUTO_TITLE_LENGTH = 30;
    private static final int DEFAULT_PAGE_SIZE = 50;
    private static final int MAX_PAGE_SIZE = 200;
    private static final String EXTERNAL_MESSAGE_PREFIX = "web-platform:";

    private final AgentConversationDao convDao;
    private final AgentConversationTurnDao turnDao;
    private final ConversationShareDao shareDao;
    private final PlatformConversationAccessService accessService;
    private final AgentConversationService conversationService;
    private final ConversationElicitationService elicitationService;
    private final ConversationCommandsService commandsService;
    private final ConversationRuntimePresence runtimePresence;
    private final AgentDao agentDao;
    private final WorkspaceService workspaceService;
    private final ConversationExecutorRouter executorRouter;

    public PlatformConversationService(AgentConversationDao convDao,
            AgentConversationTurnDao turnDao, ConversationShareDao shareDao,
            PlatformConversationAccessService accessService,
            AgentConversationService conversationService,
            ConversationElicitationService elicitationService,
            ConversationCommandsService commandsService,
            ConversationRuntimePresence runtimePresence, AgentDao agentDao,
            WorkspaceService workspaceService,
            ConversationExecutorRouter executorRouter) {
        this.convDao = convDao;
        this.turnDao = turnDao;
        this.shareDao = shareDao;
        this.accessService = accessService;
        this.conversationService = conversationService;
        this.elicitationService = elicitationService;
        this.commandsService = commandsService;
        this.runtimePresence = runtimePresence;
        this.agentDao = agentDao;
        this.workspaceService = workspaceService;
        this.executorRouter = executorRouter;
    }

    /**
     * Create a conversation; the caller becomes the immutable Owner.
     * Reject outright when the Chief has no usable online version, to avoid creating an empty
     * conversation that cannot send messages.
     */
    @Transactional
    public PlatformConversationVO create(Long tenantId, Long ownerUserId, Long agentId, String title) {
        if (ownerUserId == null || ownerUserId <= 0) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        AgentDO agent = requireUsableChief(tenantId, agentId);
        String normalizedTitle = normalizeUserTitle(title);

        AgentConversationDO conv = new AgentConversationDO();
        conv.setTenantId(tenantId);
        conv.setOwnerUserId(ownerUserId);
        conv.setAgentId(agent.getId());
        conv.setChannel(CHANNEL);
        conv.setChannelConversationId(UUID.randomUUID().toString());
        conv.setTitle(normalizedTitle);
        conv.setTitleSource(normalizedTitle == null ? null : TITLE_SOURCE_USER);
        conv.setAgentVersionId(agent.getOnlineVersionId());
        conv.setExecutorId(executorRouter.selectPlatform(tenantId, agent.getId(),
                agent.getOnlineVersionId(), null));
        conv.setStatus(STATUS_ACTIVE);
        conv.setLastTurnAt(new Date());
        convDao.insert(conv);

        return toVO(conv, ownerUserId);
    }

    public List<PlatformConversationVO> list(Long tenantId, Long ownerUserId, Boolean archived,
            String keyword, Integer pageSize, Integer page) {
        int limit = normalizePageSize(pageSize);
        int offset = Math.max(0, (page == null ? 1 : page) - 1) * limit;
        Map<Long, AgentDO> agentCache = new HashMap<>();
        return convDao.listPlatformByOwner(tenantId, ownerUserId, archived,
                        keyword == null || keyword.isBlank() ? null : keyword.trim(), limit, offset)
                .stream()
                .map(conv -> toVO(conv, ownerUserId, agentCache))
                .collect(Collectors.toList());
    }

    public PlatformConversationVO get(Long tenantId, Long conversationId, Long userId) {
        AgentConversationDO conv = accessService.requireBodyRead(tenantId, conversationId, userId);

        AgentConversationTurnDO active = turnDao.findActiveHistoryTurn(tenantId, conversationId);
        var page = historyPage(conv, tenantId, conversationId, null, 50);
        List<PlatformTurnVO> turns = page.items();
        active = ConversationTurnSnapshot.activeInbound(active, turns,
                PlatformTurnVO::getId, PlatformTurnVO::getDirection, PlatformTurnVO::getStatus, PlatformTurnVO::getGmtCreate,
                () -> turnDao.findActiveHistoryTurn(tenantId, conversationId));

        // The list page does not fetch these: pending cards and command snapshots each need extra Redis reads, and per-conversation queries would waste N round trips.
        PlatformConversationVO vo = toVO(conv, userId);
        vo.setTurns(turns);
        vo.setTurnsHasMore(page.hasMore());
        vo.setNextBeforeTurnId(page.nextBeforeTurnId());
        vo.setPendingElicitations(pendingElicitations(tenantId, conversationId));
        vo.setQuestionHistory(List.of());
        vo.setQuestionHistoryPaged(true);
        vo.setAnswerDeliveries(elicitationService.listActiveAnswerDeliveryStatuses(tenantId, conversationId).stream()
                .map(ClarificationElicitationVO::fromDelivery).toList());
        vo.setAvailableCommands(commandsService.snapshot(tenantId, conversationId));
        if (active != null) {
            vo.setProcessingStatus(active.getStatus());
            vo.setProcessingTurnId(active.getId());
        }
        if (accessService.isOwner(conv, userId)) vo.setShares(List.of());
        return ConversationTurnHistory.envelope(page, bounded -> {
            vo.setTurns(bounded.items());
            vo.setTurnsHasMore(bounded.hasMore());
            vo.setNextBeforeTurnId(bounded.nextBeforeTurnId());
            return vo;
        });
    }

    public ConversationTurnHistory.Page<PlatformTurnVO> turnPage(Long tenantId, Long conversationId,
            Long userId, Long beforeTurnId, Integer limit) {
        return turnPage(tenantId, conversationId, userId, beforeTurnId, null, limit);
    }
    public ConversationTurnHistory.Page<PlatformTurnVO> turnPage(Long tenantId, Long conversationId,
            Long userId, Long beforeTurnId, Long afterTurnId, Integer limit) {
        var conv = accessService.requireBodyRead(tenantId, conversationId, userId);
        return historyPage(conv, tenantId, conversationId, beforeTurnId, afterTurnId, limit);
    }

    public ConversationTurnHistory.ContentSegment turnContent(Long tenantId, Long conversationId,
            Long userId, Long turnId, String cursor) {
        accessService.requireBodyRead(tenantId, conversationId, userId);
        return ConversationTurnHistory.content(turnDao, tenantId, conversationId, turnId, cursor, false);
    }
    public ConversationQuestionHistory.Page questionPage(Long tenantId, Long conversationId, Long userId,
            Long turnId, Long beforeId, Long afterId) {
        accessService.requireBodyRead(tenantId, conversationId, userId);
        return elicitationService.questionPage(tenantId, conversationId, turnId, beforeId, afterId);
    }
    public ConversationQuestionHistory.Segment questionContent(Long tenantId, Long conversationId, Long userId,
            Long turnId, Long id, String cursor) {
        accessService.requireBodyRead(tenantId, conversationId, userId);
        return elicitationService.questionContent(tenantId, conversationId, turnId, id, cursor);
    }

    private ConversationTurnHistory.Page<PlatformTurnVO> historyPage(AgentConversationDO conv,
            Long tenantId, Long conversationId, Long beforeTurnId, Integer limit) {
        return historyPage(conv, tenantId, conversationId, beforeTurnId, null, limit);
    }
    private ConversationTurnHistory.Page<PlatformTurnVO> historyPage(AgentConversationDO conv,
            Long tenantId, Long conversationId, Long beforeTurnId, Long afterTurnId, Integer limit) {
        return ConversationTurnHistory.page(turnDao, tenantId, conversationId, beforeTurnId, afterTurnId, limit, false)
                .map(t -> PlatformTurnVO.builder()
                        .id(t.getId())
                        .direction(t.getDirection())
                        .content(t.getContent())
                        .contentHasMore(t.isContentHasMore())
                        .images(imageService==null ? List.of() : imageService.images(t.getSourceContext(),tenantId,conv.getOwnerUserId(),conversationId))
                        .status(t.getStatus())
                        .error(t.getError())
                        .display(ConversationTurnDisplay.project(conv.getChannel(), t.getSourceContext()))
                        .gmtCreate(t.getGmtCreate())
                        .build());
    }

    /** After a page refresh, restore the "replying" state from this without waiting for the next pushed event. */
    private void applyProcessing(PlatformConversationVO vo, List<AgentConversationTurnDO> history) {
        // A later status query can observe completion while these history rows still lack its reply.
        AgentConversationTurnDO processing = ConversationTurnSnapshot.activeInbound(history);
        if (processing != null) {
            vo.setProcessingStatus(processing.getStatus());
            vo.setProcessingTurnId(processing.getId());
        }
    }

    /**
     * A single PATCH may carry both a rename and an archive; they must land in the same transaction
     * and the same update.
     *
     * <p>Split into "rename first, then archive" calls, the first commits and the second throws,
     * leaving the conversation half-updated ("renamed but not archived") while the client receives a
     * failure response.
     */
    @Transactional
    public PlatformConversationVO patch(Long tenantId, Long conversationId, Long userId,
            String title, Boolean archived) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, userId);
        if (title == null && archived == null) {
            // An empty PATCH should not write to the database for nothing: version and gmt_modified would bump while nothing changed.
            return toVO(conv, userId);
        }
        String nextTitle = null;
        String nextTitleSource = conv.getTitleSource();
        if (title != null) {
            nextTitle = normalizeUserTitle(title);
            if (nextTitle == null) {
                throw new BizException(ErrorCode.PLATFORM_CONVERSATION_TITLE_INVALID);
            }
            nextTitleSource = TITLE_SOURCE_USER;
        }
        Date nextArchivedAt = archived == null
                ? conv.getArchivedAt()
                : (archived ? new Date() : null);
        convDao.updatePlatformMetadata(tenantId, conversationId, conv.getOwnerUserId(),
                nextTitle, nextTitleSource, nextArchivedAt);
        if (nextTitle != null) {
            conv.setTitle(nextTitle);
            conv.setTitleSource(TITLE_SOURCE_USER);
        }
        conv.setArchivedAt(nextArchivedAt);
        return toVO(conv, userId);
    }

    @Transactional
    public PlatformConversationVO rename(Long tenantId, Long conversationId, Long userId, String title) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, userId);
        String normalized = normalizeUserTitle(title);
        if (normalized == null) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_TITLE_INVALID);
        }
        convDao.updatePlatformMetadata(tenantId, conversationId, conv.getOwnerUserId(),
                normalized, TITLE_SOURCE_USER, conv.getArchivedAt());
        conv.setTitle(normalized);
        conv.setTitleSource(TITLE_SOURCE_USER);
        return toVO(conv, userId);
    }

    /** Archiving only tucks the conversation away from the default list; the Owner can unarchive and keep chatting at any time. */
    @Transactional
    public PlatformConversationVO archive(Long tenantId, Long conversationId, Long userId,
            boolean archived) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, userId);
        Date archivedAt = archived ? new Date() : null;
        convDao.updatePlatformMetadata(tenantId, conversationId, conv.getOwnerUserId(),
                null, conv.getTitleSource(), archivedAt);
        conv.setArchivedAt(archivedAt);
        return toVO(conv, userId);
    }

    @Transactional
    public void delete(Long tenantId, Long conversationId, Long userId) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, userId);
        convDao.markPlatformDeleted(tenantId, conversationId, conv.getOwnerUserId(), new Date());
    }

    /** Sharing grants read-only access: the grantee can see the body but cannot continue the chat, rename, or confirm any write operation. */
    @Transactional
    public List<PlatformShareVO> share(Long tenantId, Long conversationId, Long ownerUserId,
            Long granteeUserId) {
        accessService.requireBodyWrite(tenantId, conversationId, ownerUserId);
        throw new BizException(ErrorCode.NO_PERMISSION);
    }

    @Transactional
    public List<PlatformShareVO> revokeShare(Long tenantId, Long conversationId, Long ownerUserId,
            Long granteeUserId) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, ownerUserId);
        shareDao.revoke(tenantId, conversationId, granteeUserId, conv.getOwnerUserId(), new Date());
        return List.of();
    }

    public List<PlatformShareVO> listShares(Long tenantId, Long conversationId, Long userId) {
        accessService.requireBodyWrite(tenantId, conversationId, userId);
        return List.of();
    }

    @Transactional
    public void submitTurn(Long tenantId, Long conversationId, Long userId, String content,
            String clientMessageId) {
        submitTurn(tenantId, conversationId, userId, content, clientMessageId, null);
    }

    @Transactional
    public void submitTurn(Long tenantId, Long conversationId, Long userId, String content,
            String clientMessageId, String sourceContext) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, userId);
        if (conv.getArchivedAt() != null) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_ARCHIVED);
        }
        if (!STATUS_ACTIVE.equals(conv.getStatus())) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_DELETED);
        }
        if (content == null || content.isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "conversation.message_required", null, "Message content must not be blank.");
        }
        AgentDO agent = requireUsableChief(tenantId, conv.getAgentId());
        Long executorId = executorRouter.selectPlatform(tenantId, conv.getAgentId(),
                agent.getOnlineVersionId(), conv.getExecutorId());
        if (executorId == null && !executorRouter.canQueueOnOwner(tenantId, conv.getAgentId(),
                agent.getOnlineVersionId(), conv.getExecutorId(), true)) {
            throw new IllegalStateException("RUNTIME_OFFLINE");
        }
        if (executorId != null && !executorId.equals(conv.getExecutorId())) {
            convDao.updateExecutor(tenantId, conversationId, executorId);
        }
        // uk_external_msg is (tenant_id, external_msg_id), so the idempotency key must carry the
        // conversation identity: concatenating only the client-supplied clientMessageId would collide
        // when two conversations in the same tenant reuse one id, and the later message would be
        // silently dropped as a duplicate — the user message vanishes without any error.
        String externalMsgId = EXTERNAL_MESSAGE_PREFIX + conversationId + ":"
                + (clientMessageId == null || clientMessageId.isBlank()
                        ? UUID.randomUUID().toString() : clientMessageId);
        conversationService.submitTurn(tenantId, conv.getAgentId(), CHANNEL,
                conv.getChannelConversationId(), content, externalMsgId, sourceContext, userId);
        applyAutoTitle(tenantId, conv, content);
    }

    @Transactional
    public void cancelTurn(Long tenantId, Long conversationId, Long userId, Long turnId) {
        AgentConversationDO conv = accessService.requireBodyWrite(tenantId, conversationId, userId);
        AgentConversationTurnDO turn = turnDao.findByConversationTurn(tenantId, conversationId, turnId);
        if (turn == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "conversation.turn_not_found", null, "Conversation turn not found.");
        }
        conversationService.requestTurnCancel(tenantId, conv.getId(), turnId);
    }

    /** Answering a card drives the pending Agent to continue this turn; it is a write operation and recognizes only the Owner. */
    @Transactional
    public void replyElicitation(Long tenantId, Long conversationId, Long userId, String requestId,
            String action, String content) {
        accessService.requireBodyWrite(tenantId, conversationId, userId);
        elicitationService.reply(tenantId, conversationId, requestId, action, content, userId);
    }

    /**
     * Never overwrite a title the user has set; otherwise generate a recognizable title from the first
     * message so the conversation list is not full of blank rows.
     */
    private void applyAutoTitle(Long tenantId, AgentConversationDO conv, String content) {
        if (TITLE_SOURCE_USER.equals(conv.getTitleSource())
                || (conv.getTitle() != null && !conv.getTitle().isBlank())) {
            return;
        }
        String flattened = content.strip().replaceAll("\\s+", " ");
        String title = flattened.length() <= AUTO_TITLE_LENGTH
                ? flattened
                : flattened.substring(0, AUTO_TITLE_LENGTH) + "…";
        convDao.updatePlatformMetadata(tenantId, conv.getId(), conv.getOwnerUserId(),
                title, TITLE_SOURCE_AUTO, conv.getArchivedAt());
    }

    private AgentDO requireUsableChief(Long tenantId, Long agentId) {
        AgentDO agent = agentId == null ? null : agentDao.findById(agentId);
        if (agent == null || !"PLATFORM".equals(agent.getKind()) || !Objects.equals(agent.getTenantId(), tenantId)
                || Objects.equals(agent.getIsDeleted(), 1)) {
            throw new BizException(ErrorCode.AGENT_NOT_FOUND);
        }
        if (agent.getOnlineVersionId() == null) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_READY);
        }
        return agent;
    }

    private List<PlatformShareVO> shares(Long tenantId, Long conversationId) {
        return shareDao.listActive(tenantId, conversationId).stream()
                .map(share -> PlatformShareVO.builder()
                        .granteeUserId(share.getGranteeUserId())
                        .permission(share.getPermission())
                        .gmtCreate(share.getGmtCreate())
                        .build())
                .collect(Collectors.toList());
    }

    private List<ClarificationElicitationVO> pendingElicitations(Long tenantId, Long conversationId) {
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

    private String normalizeUserTitle(String title) {
        if (title == null || title.isBlank()) {
            return null;
        }
        String trimmed = title.strip();
        if (trimmed.length() > MAX_TITLE_LENGTH) {
            throw new BizException(ErrorCode.PLATFORM_CONVERSATION_TITLE_INVALID);
        }
        return trimmed;
    }

    private int normalizePageSize(Integer pageSize) {
        if (pageSize == null || pageSize <= 0) {
            return DEFAULT_PAGE_SIZE;
        }
        return Math.min(pageSize, MAX_PAGE_SIZE);
    }

    private PlatformConversationVO toVO(AgentConversationDO conv, Long userId) {
        return toVO(conv, userId, new HashMap<>());
    }

    /**
     * @param agentCache per-call Agent lookup cache, used by the list page to eliminate per-row queries
     */
    private PlatformConversationVO toVO(AgentConversationDO conv, Long userId,
            Map<Long, AgentDO> agentCache) {
        Long executorId = conv.getExecutorId();
        boolean executorOnline = executorId != null && runtimePresence != null
                && runtimePresence.isExecutorOnline(executorId);
        AgentDO agent = cachedAgent(agentCache, conv.getAgentId());
        return PlatformConversationVO.builder()
                .id(conv.getId())
                .ownerUserId(conv.getOwnerUserId())
                .owner(accessService.isOwner(conv, userId))
                .agentId(conv.getAgentId())
                .agentName(agent != null ? agent.getName() : null)
                .channelConversationId(conv.getChannelConversationId())
                .title(conv.getTitle())
                .titleSource(conv.getTitleSource())
                .status(conv.getStatus())
                .executorOnline(executorOnline)
                .streamingSupported(supports(executorOnline, executorId,
                        ConversationProtocolFeatures.TURN_EVENT))
                .cancelSupported(supports(executorOnline, executorId,
                        ConversationProtocolFeatures.TURN_CANCEL))
                .acpInteractionSupported(supports(executorOnline, executorId,
                        ConversationProtocolFeatures.ACP_INTERACTION))
                .attachmentManifestSupported(supports(executorOnline, executorId,
                        ConversationProtocolFeatures.ATTACHMENT_MANIFEST_V1))
                .artifactOutputSupported(supports(executorOnline, executorId,
                        ConversationProtocolFeatures.ARTIFACT_OUTPUT_V1))
                // When the capability is missing the frontend must hide the write-operation entry entirely, not let the user click and then get an error.
                .actionPlanSupported(supports(executorOnline, executorId,
                        ConversationProtocolFeatures.ACTION_PLAN_V1))
                .cliSessionRef(conv.getCliSessionRef())
                .archivedAt(conv.getArchivedAt())
                .lastTurnAt(conv.getLastTurnAt())
                .gmtCreate(conv.getGmtCreate())
                .build();
    }

    private AgentDO cachedAgent(Map<Long, AgentDO> cache, Long agentId) {
        // Use containsKey instead of computeIfAbsent: the null returned for a missing agent must also
        // be cached, otherwise a deleted Chief makes every list row re-query the database.
        if (!cache.containsKey(agentId)) {
            cache.put(agentId, agentDao.findById(agentId));
        }
        return cache.get(agentId);
    }

    private boolean supports(boolean executorOnline, Long executorId, String feature) {
        return executorOnline && runtimePresence.supportsProtocolFeature(executorId, feature);
    }

    /** For the Controller to validate ownership before admitting the event stream. */
    public void verifyReadable(Long tenantId, Long conversationId, Long userId) {
        accessService.requireBodyRead(tenantId, conversationId, userId);
    }
}
