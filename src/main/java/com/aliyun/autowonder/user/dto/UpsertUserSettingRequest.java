package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class UpsertUserSettingRequest {
    /** JSON text of the setting value, e.g. {@code "shift-enter"} or {@code {"rows":6}}. */
    private String valueJson;
}
