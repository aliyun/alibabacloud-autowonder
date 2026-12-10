package com.aliyun.autowonder.integration.provider;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

@Getter
@Setter
public class ExternalComment {
    private String externalId;
    private String externalWorkitemId;
    /** Internal user ID in the source system; only used inside the Provider to exchange for a stable identity ID, never persisted. */
    private String authorInternalUserId;
    private String authorStaffId;
    private String authorName;
    private ExternalPrincipalRef author;
    private String contentMd;
    private Date createdAt;
    private Date updatedAt;
    private String sourceStatus;
    private String rawJson;
}
