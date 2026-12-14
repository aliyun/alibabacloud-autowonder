package com.aliyun.autowonder.user.event;

/** An individual admin grant fulfilled the pending request: only the applicant is notified. */
public record WorkspaceCreationPermissionGrantedEvent(long userId) {
}
