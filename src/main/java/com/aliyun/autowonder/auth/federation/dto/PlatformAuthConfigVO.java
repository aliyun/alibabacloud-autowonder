package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/** Auth configuration view for platform administrators: the registration switch and the platform-wide unique default connection. */
@Getter
@Setter
public class PlatformAuthConfigVO {
    private Boolean registrationEnabled;
    private Long defaultProviderId;
}
