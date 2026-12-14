package com.aliyun.autowonder.workitem.dto;

import lombok.Getter;
import lombok.Setter;

/** The current user's watch state for a work item, for unified backfill on the detail and list pages. */
@Getter
@Setter
public class WatchStateVO {
    private Long workitemId;
    /** Whether the current user watches this work item. */
    private boolean watched;
    /** Current number of effective watchers of this work item. */
    private int watcherCount;

    public WatchStateVO() {
    }

    public WatchStateVO(Long workitemId, boolean watched, int watcherCount) {
        this.workitemId = workitemId;
        this.watched = watched;
        this.watcherCount = watcherCount;
    }
}
