package com.aliyun.autowonder.email;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Platform email verification policy (global single-row table platform_email_policy). */
@Getter
@Setter
public class PlatformEmailPolicyDO {
    private Integer id;
    private Integer verificationEnabled;
    private Integer forceExistingEnabled;
    private Integer suffixRestrictionEnabled;
    private String allowedSuffixes;
    private Date periodStartedAt;
    private Long policyVersion;
    private Long updatedBy;
    private Date gmtCreate;
    private Date gmtModified;
}
