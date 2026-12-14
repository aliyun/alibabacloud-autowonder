package com.aliyun.autowonder.workspace.guide.dto;

import lombok.Getter;
import lombok.Setter;

/** Guide eligibility and progress; when not eligible, eligible=false and the other fields keep their defaults. */
@Getter
@Setter
public class WorkspaceGuideVO {
    private boolean eligible;
    private String status;
    private Integer stage;
    private Integer substep;
    private Long conversationId;
    private String clientMessageId;
    private Integer version;
    /** Account-level "don't show again" preference; meaningful only when the read succeeds — a read failure fails the whole endpoint. */
    private boolean globallyDisabled;
    /** Whether the 57450 workspace initialization capability is installed with the platform skill catalog; when missing, the guide must not claim it can take over. */
    private boolean capabilityReady;
}
