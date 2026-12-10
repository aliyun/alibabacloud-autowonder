package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Public config for the login page: contains only the registration switch and the default connection ID,
 * no endpoints, certificates, or any admin-surface information. The frontend auto-starts authentication
 * only when the default connection also appears in the available connection list.
 */
@Getter
@Setter
public class SsoLoginConfigVO {
    private Boolean registrationEnabled;
    private Long defaultProviderId;
}
