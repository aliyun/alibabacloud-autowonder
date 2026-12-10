package com.aliyun.autowonder.auth.federation;

/**
 * Unified external identity produced by protocol adapters: contains only stable identifiers and display
 * information that passed protocol verification, with no AutoWonder user, session, or workspace semantics.
 * username is present only when the connection configures a username claim and the authentication result
 * carries that claim; username and subject are independent of each other.
 * feishuUserId is present only when the connection configures a Feishu attribute name and the
 * authentication result carries that attribute.
 */
public record ExternalIdentity(Long providerId, String issuer, String subject,
                               String displayName, String email, String feishuUserId,
                               String username) {

    public ExternalIdentity(Long providerId, String issuer, String subject,
                            String displayName, String email, String feishuUserId) {
        this(providerId, issuer, subject, displayName, email, feishuUserId, null);
    }

    public ExternalIdentity(Long providerId, String issuer, String subject,
                            String displayName, String email) {
        this(providerId, issuer, subject, displayName, email, null, null);
    }
}
