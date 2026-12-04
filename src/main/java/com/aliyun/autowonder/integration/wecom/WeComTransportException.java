package com.aliyun.autowonder.integration.wecom;

/** Only stable categories escape the transport; upstream payloads and credentials never do. */
public class WeComTransportException extends RuntimeException {
    private final boolean unknown;
    private final boolean retryable;
    private final String code;
    public WeComTransportException(String code, boolean unknown, boolean retryable) {
        super("WeCom transport: " + code);
        this.code = code; this.unknown = unknown; this.retryable = retryable;
    }
    public boolean unknown() { return unknown; }
    public boolean retryable() { return retryable; }
    public String code() { return code; }
}
