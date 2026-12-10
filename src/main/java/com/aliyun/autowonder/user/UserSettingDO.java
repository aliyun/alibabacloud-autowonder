package com.aliyun.autowonder.user;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * User-level preference settings. A global table in the same domain as {@link UserDO}: no tenantId / workspaceId,
 * so a user's preferences are consistent across all workspaces (effective across sessions and devices).
 */
@Getter
@Setter
public class UserSettingDO {
    private Long id;
    private Long userId;
    private String settingKey;
    private String valueJson;
    private Date gmtCreate;
    private Date gmtModified;
    private Long creatorId;
    private Long modifierId;
    private Integer isDeleted;
}
