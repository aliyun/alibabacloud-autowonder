package com.aliyun.autowonder.conversation.dto;

import lombok.Data;

@Data
public class PlatformTurnRequest {
    private String content;
    private java.util.List<String> imageIds;
    private String pagePath;
    /** Frontend-generated idempotency key; the server deduplicates refresh-resends with it. */
    private String clientMessageId;
}
