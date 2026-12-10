package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** External identities bound to an AutoWonder account (multi-identity management on the personal settings page). */
@Getter
@Setter
public class FederatedIdentityVO {
    private Long id;
    private Long providerId;
    private String providerName;
    private String protocol;
    /** Binding key: the verified Issuer and stable subject identifier; visible only to the owner. */
    private String issuer;
    private String subject;
    private String displayName;
    private String email;
    private Date lastLoginAt;
    private Date gmtCreate;
}
