package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

/** Admin-side adjustment of a user's access level in a workspace (three levels: read-only / read-write / admin). */
@Getter
@Setter
public class UserWorkspaceLevelRequest {
    private String accessLevel;
}
