package com.aliyun.autowonder.workspace.guide;

/** Guide progress status: PENDING on first entry, IN_PROGRESS once configuration starts, and only two terminal states, SKIPPED and COMPLETED. */
public enum WorkspaceGuideStatus {
    PENDING,
    IN_PROGRESS,
    SKIPPED,
    COMPLETED;

    public static WorkspaceGuideStatus from(String value) {
        if (value == null) {
            return null;
        }
        for (WorkspaceGuideStatus status : values()) {
            if (status.name().equals(value)) {
                return status;
            }
        }
        return null;
    }

    public boolean terminal() {
        return this == SKIPPED || this == COMPLETED;
    }
}
