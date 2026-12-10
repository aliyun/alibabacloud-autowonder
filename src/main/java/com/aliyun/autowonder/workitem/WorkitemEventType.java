package com.aliyun.autowonder.workitem;

import java.util.Arrays;
import java.util.Optional;

/**
 * Stable event codes persisted in {@code workitem_event}.  The code is used for storage and
 * integration compatibility; the action label is the single source for timeline presentation.
 */
public enum WorkitemEventType {
    CREATE("Work item created"),
    STATUS_CHANGE("Work item status changed"),
    ASSIGN("Delivery owner changed"),
    EDIT("Work item content updated"),
    DELETE("Work item deleted"),
    RESTORE("Work item restored from the recycle bin"),
    COMMENT("Comment added"),
    TAG_CHANGE("Work item tags updated"),
    EXECUTION_CONTROL("Execution control"),
    DELIVERY_CONTROL("Delivery control"),

    AONE_IMPORT("Imported from Aone work item"),
    AONE_UPDATE("Synced from Aone work item"),
    EXTERNAL_IMPORT("Imported from external work item"),
    EXTERNAL_UPDATE("Synced from external work item"),
    EXTERNAL_BUSINESS_OWNER_CHANGE("External business owner changed"),
    EXTERNAL_LIFECYCLE_CHANGE("Source work item lifecycle changed"),
    EXTERNAL_COMMENT_EDIT("External comment information updated"),
    EXTERNAL_COMMENT_AUTHOR_CHANGE("External comment author identity updated"),
    EXTERNAL_COMMENT_DELETE("External comment deleted");

    private final String actionLabel;

    WorkitemEventType(String actionLabel) {
        this.actionLabel = actionLabel;
    }

    public String code() {
        return name();
    }

    public String actionLabel() {
        return actionLabel;
    }

    public static Optional<WorkitemEventType> fromCode(String code) {
        if (code == null || code.isBlank()) {
            return Optional.empty();
        }
        return Arrays.stream(values()).filter(value -> value.code().equals(code)).findFirst();
    }
}
