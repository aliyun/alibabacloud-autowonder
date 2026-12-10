package com.aliyun.autowonder.auth.federation;

import lombok.Getter;
import lombok.Setter;

import java.io.Serializable;

/**
 * Server-side state of one login initiation: must be consumed exactly once at callback time, used for
 * request correlation (SAML InResponseTo), nonce, and PKCE verification (OIDC). Protected multi-identity
 * binding shares this state with the login entry, distinguished by purpose; binding mode additionally
 * carries the signed-in user who started the binding, and the callback creates the binding for that user.
 */
@Getter
@Setter
public class FederationLoginState implements Serializable {
    private static final long serialVersionUID = 1L;

    public enum Purpose { LOGIN, BINDING }

    private Purpose purpose;
    private Long bindUserId;
    private Long providerId;
    private String requestId;
    private String nonce;
    private String codeVerifier;
    private String redirectUri;
    /** Validated same-site return target; empty means default navigation after login. */
    private String returnPath;
}
