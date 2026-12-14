package com.aliyun.autowonder.auth.federation;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * Single-row platform-level auth configuration (id fixed to 1): the public registration switch and the
 * platform-wide unique default SSO connection. When the record is missing, treat it as "registration open,
 * no default connection"; no initialization script is required to create the row first.
 */
@Getter
@Setter
public class PlatformAuthConfigDO {
    public static final long SINGLETON_ID = 1L;

    private Long id;
    private Integer registrationEnabled;
    private Long defaultProviderId;
    private Date gmtCreate;
    private Date gmtModified;
}
