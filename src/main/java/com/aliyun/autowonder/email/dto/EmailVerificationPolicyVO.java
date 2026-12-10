package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/** Email verification and suffix policy as seen by platform administrators. */
@Getter
@Setter
public class EmailVerificationPolicyVO {
    private boolean verificationEnabled;
    private boolean forceExistingEnabled;
    private boolean suffixRestrictionEnabled;
    private List<String> allowedSuffixes = new ArrayList<>();
    private Date verificationEnabledAt;
    /** Optimistic-lock policy version; echoed back unchanged on update. */
    private long version;
    /** Whether the currently active SMTP config passed a same-version test; may be false when verification is disabled. */
    private boolean mailSettingsTested;
}
