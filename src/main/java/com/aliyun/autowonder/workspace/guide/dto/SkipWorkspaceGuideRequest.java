package com.aliyun.autowonder.workspace.guide.dto;

import lombok.Getter;
import lombok.Setter;

/** A plain skip: ends the guide for the current workspace only; newly created workspaces will still show it. */
@Getter
@Setter
public class SkipWorkspaceGuideRequest {
    private Integer version;
}
