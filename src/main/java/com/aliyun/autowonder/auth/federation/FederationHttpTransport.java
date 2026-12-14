package com.aliyun.autowonder.auth.federation;

import java.io.IOException;
import java.util.Map;

/** Outbound HTTP access (OIDC token / JWKS endpoints). A separate interface so tests can swap in a stub implementation. */
public interface FederationHttpTransport {
    String get(String url, Map<String, String> headers) throws IOException;

    String postForm(String url, Map<String, String> form, Map<String, String> headers) throws IOException;
}
