package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class UserSettingVO {
    private String key;
    /** JSON text of the setting value; null when never set. */
    private String valueJson;
}
