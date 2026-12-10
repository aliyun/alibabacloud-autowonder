package com.aliyun.autowonder.email;

import lombok.Getter;
import lombok.Setter;

/** Non-sensitive SMTP configuration; the secret is stored encrypted separately and never enters this object. */
@Getter
@Setter
public class MailConfig {
    /** Connection encryption mode: STARTTLS / SSL / NONE. */
    public static final String SECURITY_STARTTLS = "STARTTLS";
    public static final String SECURITY_SSL = "SSL";
    public static final String SECURITY_NONE = "NONE";
    /** Authentication mode: PASSWORD / NONE. */
    public static final String AUTH_PASSWORD = "PASSWORD";
    public static final String AUTH_NONE = "NONE";

    private String host;
    private Integer port;
    private String security;
    private String fromAddress;
    private String fromName;
    private String authMode;
    private String username;
}
