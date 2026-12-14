package com.aliyun.autowonder.insights.dto;

import lombok.Getter;
import lombok.Setter;

/** List item of the current user's pending work items. See {@code DeliveryOverviewService} for the status and reason scope. */
@Getter
@Setter
public class PendingWorkitemVO {
    private long id;
    private String title;
    private String statusName;
    /** Display key of system-seeded status nodes; null for user-created/renamed nodes. */
    private String statusLabelKey;
    /** Unified dashboard category: NEW / IN_PROGRESS / PENDING_DECISION (the pending scope excludes DONE and CANCELED). */
    private String statusCategory;
    private int priority;
    /** Pending reason: AWAITING_DECISION / AWAITING_HANDLING / IN_PROGRESS. */
    private String reason;
    private String gmtModified;
}
