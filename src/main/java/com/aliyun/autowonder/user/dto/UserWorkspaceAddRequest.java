package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

/** Admin-side addition of a workspace membership for a given user: workspace + access level (defaults to read-only). */
@Getter
@Setter
public class UserWorkspaceAddRequest {
    private Long workspaceId;
    /** READ_ONLY / READ_WRITE / ADMIN; empty is treated as READ_ONLY. */
    private String accessLevel;
}
