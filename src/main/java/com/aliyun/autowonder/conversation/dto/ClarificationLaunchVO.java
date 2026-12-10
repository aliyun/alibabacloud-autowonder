package com.aliyun.autowonder.conversation.dto;

import lombok.Builder;
import lombok.Data;

/** Result of starting a clarification conversation via MCP: conversation identity + whether the first message was delivered. */
@Data
@Builder
public class ClarificationLaunchVO {
    private Long conversationId;
    private Long agentId;
    private String agentName;
    private String status;
    private boolean executorOnline;
    private boolean turnSubmitted;
}
