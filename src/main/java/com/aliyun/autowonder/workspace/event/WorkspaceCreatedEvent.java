package com.aliyun.autowonder.workspace.event;

/**
 * Published when workspace creation succeeds while the transaction is still committing in the
 * outer layer. The guide eligibility registration listener runs after commit, so a registration
 * failure neither rolls back the workspace creation nor slows down the main creation flow.
 */
public record WorkspaceCreatedEvent(long workspaceId, String workspaceName, long ownerUserId) {
}
