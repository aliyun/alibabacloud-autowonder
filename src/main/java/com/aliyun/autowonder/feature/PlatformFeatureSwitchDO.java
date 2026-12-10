package com.aliyun.autowonder.feature;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Platform-level feature switch (global table, no tenant_id). */
@Getter
@Setter
public class PlatformFeatureSwitchDO {
    private Long id;
    private String switchKey;
    private Integer enabled;
    private Long modifierId;
    private Date gmtCreate;
    private Date gmtModified;
    private Integer version;
}
