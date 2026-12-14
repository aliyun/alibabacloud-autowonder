package com.aliyun.autowonder.workitem;

/**
 * The work item exists in another workspace and the current user has access to it.
 * The detail endpoint uses this to suggest switching workspaces instead of degrading the
 * workspace mismatch into "work item not found" (work item 55699).
 */
public class WorkitemInOtherWorkspaceException extends RuntimeException {

    private final long workitemId;
    private final long workspaceId;
    private final String workspaceName;

    public WorkitemInOtherWorkspaceException(long workitemId, long workspaceId, String workspaceName) {
        super("workitem " + workitemId + " belongs to workspace " + workspaceId);
        this.workitemId = workitemId;
        this.workspaceId = workspaceId;
        this.workspaceName = workspaceName;
    }

    public long getWorkitemId() {
        return workitemId;
    }

    public long getWorkspaceId() {
        return workspaceId;
    }

    public String getWorkspaceName() {
        return workspaceName;
    }
}
