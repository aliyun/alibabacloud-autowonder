package com.aliyun.autowonder.conversation.dto;

import lombok.Data;

/**
 * Answer input for a question card.
 *
 * <p>{@code content} is carried as a String rather than a Map: ACP's requestedSchema is arbitrary
 * JSON Schema, the answer structure is entirely up to the Agent, and the server neither interprets
 * nor reorders it — passing it through verbatim to the executor is safest.
 */
@Data
public class ElicitationReplyRequest {
    /** accept or decline (the user clicked "skip"). */
    private String action;
    /** The answer JSON object string, required on accept; ignored on decline. */
    private String content;
}
