package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * Protocol connection from the platform administrator's perspective. clientSecret is echoed only as a mask;
 * neither plaintext nor ciphertext leaves the API; leaving it empty on update keeps the stored value.
 */
@Getter
@Setter
public class FederationConnectionVO {
    private Long id;
    private Long idpId;
    private String idpName;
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
    private String clientSecretMasked;
    private Boolean clientSecretConfigured;
    private String scopes;
    private String subjectClaim;
    private String nameClaim;
    private String emailClaim;
    private String usernameClaim;
    private String feishuUserIdClaim;
    private Boolean autoProvision;
    private Boolean bindExistingByUsername;
    /** Derived from the default connection ID in the platform's single-row config; the connection itself does not persist this flag. */
    private Boolean defaultLogin;
    private String allowedTenants;
    private Integer sortOrder;
    private Date gmtCreate;
    private Date gmtModified;
}
