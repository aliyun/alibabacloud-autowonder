package com.aliyun.autowonder.insights.dto;

import lombok.Getter;
import lombok.Setter;

/** List item of work items created within the range; same scope as the "New work items" stat card (including newly created canceled work items). */
@Getter
@Setter
public class CreatedWorkitemVO {
    private long id;
    private String title;
    private String statusName;
    /** Display key of system-seeded status nodes; null for user-created/renamed nodes. */
    private String statusLabelKey;
    /** Current status node category: INIT / IN_PROGRESS / DONE / CANCELED, used for status label coloring. */
    private String statusCategory;
    private int priority;
    /** Creation time (ISO-8601 UTC). */
    private String createdAt;
}
