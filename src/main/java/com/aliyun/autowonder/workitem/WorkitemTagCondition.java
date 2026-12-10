package com.aliyun.autowonder.workitem;

import java.util.List;

/**
 * Tag logical condition for the work item list (work item #56796): op is the normalized uppercase
 * operator, tags are trimmed, deduplicated non-empty tags. Conditions are always ANDed together;
 * op semantics are handled by the mapper's listFilter fragment.
 */
public final class WorkitemTagCondition {
    private final String op;
    private final List<String> tags;

    public WorkitemTagCondition(String op, List<String> tags) {
        this.op = op;
        this.tags = List.copyOf(tags);
    }

    public String getOp() {
        return op;
    }

    public List<String> getTags() {
        return tags;
    }
}
