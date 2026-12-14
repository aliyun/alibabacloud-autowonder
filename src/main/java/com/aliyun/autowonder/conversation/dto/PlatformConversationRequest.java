package com.aliyun.autowonder.conversation.dto;

import lombok.Data;

@Data
public class PlatformConversationRequest {
    private Long agentId;
    /** Optional: when omitted the server auto-generates a title from the first message. */
    private String title;
}
