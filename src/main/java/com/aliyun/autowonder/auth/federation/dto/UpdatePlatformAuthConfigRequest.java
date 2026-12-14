package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Update platform auth configuration: null fields keep the status quo.
 * The default connection has no "explicitly set to null" JSON representation; use clearDefaultProvider to
 * clear it explicitly, avoiding confusion with "not provided".
 */
@Getter
@Setter
public class UpdatePlatformAuthConfigRequest {
    private Boolean registrationEnabled;
    private Long defaultProviderId;
    private Boolean clearDefaultProvider;
}
