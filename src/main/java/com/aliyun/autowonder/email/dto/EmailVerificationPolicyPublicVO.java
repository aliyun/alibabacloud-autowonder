package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.List;

/** Public safe projection: no admin configuration details, only the enabled state, allowed suffixes and code interaction parameters. */
@Getter
@Setter
public class EmailVerificationPolicyPublicVO {
    private boolean verificationEnabled;
    private boolean suffixRestrictionEnabled;
    private List<String> allowedSuffixes = new ArrayList<>();
    private int codeLength;
    private int codeTtlSeconds;
    private int resendIntervalSeconds;
    private int maxAttempts;
}
