package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** A single active workspace membership inside the user detail (workspace name, access level, join time). */
@Getter
@Setter
public class UserAdminWorkspaceVO {
    private Long workspaceId;
    private String name;
    private String accessLevel;
    /** Whether this user owns the workspace; the owner cannot be removed or demoted. */
    private Boolean isOwner;
    private Date joinedAt;
}
