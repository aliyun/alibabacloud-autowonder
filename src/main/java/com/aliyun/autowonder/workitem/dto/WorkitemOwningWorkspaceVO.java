package com.aliyun.autowonder.workitem.dto;

import lombok.Getter;
import lombok.Setter;

/** The work item's owning workspace (for the frontend hint "this work item belongs to workspace X" and switching). */
@Getter
@Setter
public class WorkitemOwningWorkspaceVO {
    private Long workspaceId;
    private String workspaceName;
}
