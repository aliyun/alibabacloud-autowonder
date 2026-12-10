package com.aliyun.autowonder.workitem;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * Human watch relationship for work items. Non-owners can subscribe to work item progress,
 * independent of owner/creator/@/agent assignment.
 */
@Getter
@Setter
public class WorkitemWatcherDO {
    private Long id;
    private Long tenantId;
    private Long workitemId;
    private Long userId;
    private Date gmtCreate;
}
