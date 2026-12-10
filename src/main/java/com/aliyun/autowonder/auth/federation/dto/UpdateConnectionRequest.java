package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Update a protocol connection: null fields keep the status quo; an empty string or null clientSecret
 * keeps the stored secret. Updates never derive a default username claim: an empty usernameClaim still
 * means the connection returns to its original random-username behavior.
 */
@Getter
@Setter
public class UpdateConnectionRequest {
    private String name;
    private Integer enabled;
    private String issuer;
    private String samlSsoUrl;
    private String samlCert;
    private String oidcAuthorizeUrl;
    private String oidcTokenUrl;
    private String oidcJwksUrl;
    private String clientId;
    private String clientSecret;
    private String scopes;
    private String subjectClaim;
    private String nameClaim;
    private String emailClaim;
    /** null keeps the status quo; empty string clears the mapping. */
    private String usernameClaim;
    /** null keeps the status quo; empty string clears the mapping. */
    private String feishuUserIdClaim;
    /** null keeps the status quo; 0/1 overwrites. */
    private Integer autoProvision;
    /** null keeps the status quo; 0/1 overwrites. When enabled, usernameClaim must already be set. */
    private Integer bindExistingByUsername;
    /** null keeps the status quo; true sets the unique default connection, false clears this connection's default flag. */
    private Boolean defaultLogin;
    private String allowedTenants;
    private Integer sortOrder;
}
