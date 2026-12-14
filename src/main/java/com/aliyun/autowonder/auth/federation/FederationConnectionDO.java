package com.aliyun.autowonder.auth.federation;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * Protocol connection (providerId): a combination of one IdP instance and one protocol; the minimal
 * configuration unit for login page entries, callback URLs, and identity binding ownership.
 * Protocol-specific fields coexist in one record and are used according to protocol.
 */
@Getter
@Setter
public class FederationConnectionDO {
    private Long id;
    private Long idpId;
    private String name;
    private String protocol;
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
    /** How the stable subject is derived: OIDC supports claim combinations such as "sub" and "tid:oid" (Entra); for SAML it is an attribute name, and "nameid" means NameID. */
    private String subjectClaim;
    private String nameClaim;
    private String emailClaim;
    /** Claim name of the AutoWonder username in the authentication result; new connections default to the user identifier claim, and empty keeps the legacy random-username account creation behavior. */
    private String usernameClaim;
    /** Attribute name of the Feishu user_id in the authentication result; empty means the Feishu identity is not synced. */
    private String feishuUserIdClaim;
    /** Whether to automatically create an internal regular account on first login when unbound (0 off / 1 on). */
    private Integer autoProvision;
    /** Auto-binding of same-username accounts: whether an existing local account with no identity binding may be bound to this identity (0 off / 1 on). */
    private Integer bindExistingByUsername;
    /** Comma-separated list of allowed tenants (Entra tid); empty means unrestricted. */
    private String allowedTenants;
    private Integer sortOrder;
    private Date gmtCreate;
    private Date gmtModified;
}
