package com.aliyun.autowonder.integration.event;

/** Published when either the title or the body changes; titleChanged distinguishes "body-only edits" so optional downstream logic can skip ineffective triggers. */
public record WorkitemContentUpdatedEvent(long tenantId, long workitemId, String title,
                                          String contentMd, long userId, boolean titleChanged) {
}
