package com.aliyun.autowonder.harness;

/** A template variable: the token is kept as-is and filled in by the client one by one; not-applicable requires an explicit reason. */
public record HarnessVariable(String token, String label, String requiredWhen) {
}
