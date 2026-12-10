package com.aliyun.autowonder.user.event;

/** Self-service registration succeeded and entered pending review (available platform administrators are notified after commit). */
public record UserRegistrationReviewRequestedEvent(long userId, String nickname, String username) {
}
