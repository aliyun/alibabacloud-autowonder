package com.aliyun.autowonder.auth.federation;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Binding from an external identity to an AutoWonder account: the unique key is (provider_id, issuer, subject). */
@Getter
@Setter
public class FederatedIdentityDO {
    private Long id;
    private Long providerId;
    private String issuer;
    private String subject;
    private Long userId;
    private String displayName;
    private String email;
    private Date lastLoginAt;
    private Date gmtCreate;
    private Date gmtModified;
}
