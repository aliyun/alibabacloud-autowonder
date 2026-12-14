package com.aliyun.autowonder.user.event;

import java.util.List;

/** Workspace-creation permission request succeeded (available platform administrators are notified after commit). */
public record WorkspaceCreationAccessRequestedEvent(long requestId, long userId, String nickname,
                                                    String username, List<Long> recipientIds) {

    public WorkspaceCreationAccessRequestedEvent {
        recipientIds = recipientIds == null ? List.of() : List.copyOf(recipientIds);
    }
}
