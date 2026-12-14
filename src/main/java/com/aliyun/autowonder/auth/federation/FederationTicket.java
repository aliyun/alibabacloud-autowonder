package com.aliyun.autowonder.auth.federation;

import lombok.Getter;
import lombok.Setter;

import java.io.Serializable;

/**
 * One-time ticket issued after the callback completes: a LOGIN ticket carries the bound AW user and is
 * exchanged for a session; a BINDING ticket carries the verified external identity and completes the
 * first-time binding in a protected flow.
 */
@Getter
@Setter
public class FederationTicket implements Serializable {
    private static final long serialVersionUID = 1L;

    public enum Purpose { LOGIN, BINDING }

    private Purpose purpose;
    private Long providerId;
    private String providerName;
    private String issuer;
    private String subject;
    private String displayName;
    private String email;
    private String feishuUserId;
    /** Return target that already passed same-site validation, used by the completion page to restore the original page. */
    private String returnPath;
    private Long userId;
}
