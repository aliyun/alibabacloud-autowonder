package com.aliyun.autowonder.workitem;

/** Published after a work item is created successfully; used for optional post-commit checks, never part of the business result. */
public record WorkitemCreatedEvent(long tenantId, long workitemId, String title, long userId) {
}
