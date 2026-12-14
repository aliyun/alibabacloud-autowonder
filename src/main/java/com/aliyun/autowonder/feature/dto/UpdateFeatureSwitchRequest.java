package com.aliyun.autowonder.feature.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class UpdateFeatureSwitchRequest {
    private Boolean duplicateWorkitemIntentEnabled;
    /** Version at read time; pass 0 or omit for the first write. */
    private Integer expectedVersion;

    // The two new switches each have their own field and version: submitting them together never overwrites the other, and switches not submitted keep their current values.
    private Boolean userRegistrationReviewEnabled;
    private Integer userRegistrationReviewVersion;
    private Boolean workspaceCreationDefaultAllowed;
    private Integer workspaceCreationDefaultAllowedVersion;
}
