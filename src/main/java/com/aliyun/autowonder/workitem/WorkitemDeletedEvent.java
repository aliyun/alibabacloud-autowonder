package com.aliyun.autowonder.workitem;

/** Published after a work item is soft-deleted successfully, so derived data such as attachments can be cascade-cleaned after commit. */
public record WorkitemDeletedEvent(long tenantId, long workitemId) {
}
