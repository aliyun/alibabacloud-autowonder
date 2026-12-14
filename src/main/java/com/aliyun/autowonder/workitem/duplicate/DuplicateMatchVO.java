package com.aliyun.autowonder.workitem.duplicate;

import lombok.Getter;
import lombok.Setter;

/** One duplicate hit: same title or same intent. */
@Getter
@Setter
public class DuplicateMatchVO {
    private Long id;
    private String title;
    private String statusName;
    /** Display key of system-seeded status nodes; null for user-created/renamed nodes. */
    private String statusLabelKey;
    private String statusCategory;
    /** Trusted full URL; null when it cannot be generated, in which case callers fall back to the id. */
    private String url;
    /** EXACT_TITLE / SAME_INTENT */
    private String matchType;
}
