package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/** Platform administrator update of the email verification policy; submit only the fields that need to change. */
@Getter
@Setter
public class UpdateEmailVerificationPolicyRequest {
    private Boolean verificationEnabled;
    private Boolean forceExistingEnabled;
    private Boolean suffixRestrictionEnabled;
    private List<String> allowedSuffixes;
    /** Turning off the master switch requires explicit confirmation; absent is treated as refusal. */
    private Boolean confirmDisableVerification;
    private Integer expectedVersion;
}
