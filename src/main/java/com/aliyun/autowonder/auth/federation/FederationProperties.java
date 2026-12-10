package com.aliyun.autowonder.auth.federation;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "autowonder.federation")
public class FederationProperties {
    /** SP Entity ID: the Issuer of the SAML AuthnRequest, and the value the assertion Audience must contain. */
    private String spEntityId = "autowonder";
    /** TTL of the login initiation state (state/RelayState). */
    private int loginStateTtlSeconds = 600;
    /** TTL of the one-time ticket after the callback. */
    private int ticketTtlSeconds = 300;
    /** Clock skew allowed in the assertion time window. */
    private int clockSkewSeconds = 120;
    /** In-memory cache duration for the IdP JWKS. */
    private int jwksCacheTtlSeconds = 3600;
    /** Timeout for accessing the IdP token/JWKS endpoints. */
    private int httpTimeoutSeconds = 15;

    public String getSpEntityId() { return spEntityId; }
    public void setSpEntityId(String v) { this.spEntityId = v; }
    public int getLoginStateTtlSeconds() { return loginStateTtlSeconds; }
    public void setLoginStateTtlSeconds(int v) { this.loginStateTtlSeconds = v; }
    public int getTicketTtlSeconds() { return ticketTtlSeconds; }
    public void setTicketTtlSeconds(int v) { this.ticketTtlSeconds = v; }
    public int getClockSkewSeconds() { return clockSkewSeconds; }
    public void setClockSkewSeconds(int v) { this.clockSkewSeconds = v; }
    public int getJwksCacheTtlSeconds() { return jwksCacheTtlSeconds; }
    public void setJwksCacheTtlSeconds(int v) { this.jwksCacheTtlSeconds = v; }
    public int getHttpTimeoutSeconds() { return httpTimeoutSeconds; }
    public void setHttpTimeoutSeconds(int v) { this.httpTimeoutSeconds = v; }
}
