package com.aliyun.autowonder.workspace.guide.dto;

import lombok.Getter;
import lombok.Setter;

/** Advances guide progress. Only IN_PROGRESS / COMPLETED are accepted for status; terminal states are reached only through skip or completion. */
@Getter
@Setter
public class UpdateWorkspaceGuideRequest {
    private String status;
    private Integer stage;
    private Integer substep;
    private Integer version;
    /** Guide conversation reserved before sending; reused on retries and refresh recovery to avoid creating duplicate conversations. */
    private Long conversationId;
    /** Dedup id of the initialization prompt; retries of the same send must reuse the same value. */
    private String clientMessageId;
}
