package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.agent.AgentService;
import com.aliyun.autowonder.agent.dto.AgentVO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.conversation.dto.ClarificationConversationVO;
import com.aliyun.autowonder.conversation.dto.ClarificationLaunchVO;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Objects;

/**
 * Entry point for external systems to trigger work item clarification: create (or reuse) a
 * clarification conversation and deliver the first message on demand. Only responsible for
 * "start conversation + first message"; it does not dispatch delivery or take over follow-up Q&A.
 */
@Service
public class WorkitemClarificationLaunchService {

    private final WorkitemDao workitemDao;
    private final AgentService agentService;
    private final WorkitemClarificationConversationService conversationService;

    public WorkitemClarificationLaunchService(WorkitemDao workitemDao, AgentService agentService,
            WorkitemClarificationConversationService conversationService) {
        this.workitemDao = workitemDao;
        this.agentService = agentService;
        this.conversationService = conversationService;
    }

    /**
     * Both the work item and the agent must belong to the caller's workspace, preventing cross-workspace
     * id guessing to start conversations. The conversation reuses the latest one for "this work item +
     * this agent", so retrying the same clientMessageId neither creates a new conversation nor double-delivers.
     */
    public ClarificationLaunchVO start(long tenantId, long workitemId, long agentId, long userId,
            String content, String clientMessageId, List<Long> attachmentIds) {
        WorkitemDO workitem = workitemDao.findById(workitemId);
        if (workitem == null || !Objects.equals(workitem.getTenantId(), tenantId)) {
            throw new BizException(ErrorCode.WORKITEM_NOT_FOUND);
        }
        AgentVO agent = agentService.get(agentId, tenantId);
        if (agent.getOnlineVersionId() == null) {
            throw new BizException(ErrorCode.AGENT_NOT_ONLINE);
        }
        ClarificationConversationVO conversation =
                conversationService.getOrCreateConversation(tenantId, workitemId, agentId);
        boolean hasAttachments = attachmentIds != null && !attachmentIds.isEmpty();
        boolean turnSubmitted = hasAttachments || (content != null && !content.isBlank());
        if (turnSubmitted) {
            conversationService.submitTurn(tenantId, workitemId, conversation.getId(), userId,
                    content, clientMessageId, attachmentIds);
        }
        return ClarificationLaunchVO.builder()
                .conversationId(conversation.getId())
                .agentId(conversation.getAgentId())
                .agentName(conversation.getAgentName())
                .status(conversation.getStatus())
                .executorOnline(conversation.isExecutorOnline())
                .turnSubmitted(turnSubmitted)
                .build();
    }
}
