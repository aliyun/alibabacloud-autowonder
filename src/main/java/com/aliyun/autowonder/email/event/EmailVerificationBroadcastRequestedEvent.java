package com.aliyun.autowonder.email.event;

/** Forced verification of existing users switched from off to on: after the transaction commits, send a platform notification to existing users who are still unverified. */
public record EmailVerificationBroadcastRequestedEvent(long policyVersion) {
}
