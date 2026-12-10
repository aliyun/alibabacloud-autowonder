package com.aliyun.autowonder.debuglog;

/** debug_log.status lifecycle: issuance registers PENDING → report/relay/reconciliation converges to UPLOADED or FAILED. */
public final class DebugLogStatus {
    public static final String PENDING = "PENDING";
    public static final String UPLOADED = "UPLOADED";
    public static final String FAILED = "FAILED";

    private DebugLogStatus() {}
}
