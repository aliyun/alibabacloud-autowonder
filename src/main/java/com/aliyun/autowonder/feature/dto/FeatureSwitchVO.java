package com.aliyun.autowonder.feature.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class FeatureSwitchVO {
    /** Duplicate work item intent detection; a missing row means false. */
    private boolean duplicateWorkitemIntentEnabled;
    private int version;
    /** Self-service registration review; a missing row means false. */
    private boolean userRegistrationReviewEnabled;
    private int userRegistrationReviewVersion;
    /** Allow users to create workspaces by default; a missing row means true. */
    private boolean workspaceCreationDefaultAllowed = true;
    private int workspaceCreationDefaultAllowedVersion;
}
