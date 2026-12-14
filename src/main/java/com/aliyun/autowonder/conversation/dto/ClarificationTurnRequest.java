package com.aliyun.autowonder.conversation.dto;

import lombok.Data;

import java.util.List;

@Data
public class ClarificationTurnRequest {
    private String content;
    private String clientMessageId;
    /** Attachments already uploaded and waiting to be sent with this message; empty means a plain-text message. */
    private List<Long> attachmentIds;
}
