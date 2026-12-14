package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * Create a protocol connection. idpId + protocol determine the connection's semantics (which set of
 * protocol parameters takes effect); neither can be changed after the connection is established.
 */
@Getter
@Setter
public class CreateConnectionRequest {
    private Long idpId;
    private String name;
    /** SAML2 or OIDC. */
    private String protocol;
    /** null defaults to enabled. */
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
    /** Claim name of the AutoWonder username in the authentication result; null or empty string means defaulting to the user identifier claim. */
    private String usernameClaim;
    /** Attribute name of the Feishu user_id in the authentication result; null or empty string means no sync. */
    private String feishuUserIdClaim;
    /** Auto-create an account on first login; null defaults to off. */
    private Integer autoProvision;
    /** Auto-binding of same-username accounts (only normal accounts with no identity binding yet); null defaults to off. */
    private Integer bindExistingByUsername;
    /** Whether to set as the platform-wide default sign-in connection; off by default. */
    private Boolean defaultLogin;
    private String allowedTenants;
    private Integer sortOrder;
}
