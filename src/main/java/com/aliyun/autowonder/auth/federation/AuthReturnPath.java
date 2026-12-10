package com.aliyun.autowonder.auth.federation;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.List;

/**
 * Server-side validation of the post-login redirect target: only same-site absolute paths are accepted.
 * The return URL carried in the callback is untrusted and must be re-validated before it can enter
 * the state, the ticket, and the completion page URL.
 */
public final class AuthReturnPath {
    public static final int MAX_LENGTH = 2048;

    private static final List<String> AUTH_ENTRY_PATHS = List.of("/login", "/register", "/sso");

    private AuthReturnPath() {
    }

    public static String sanitize(String raw) {
        if (raw == null) {
            return null;
        }
        String value = raw.trim();
        if (value.isEmpty() || value.length() > MAX_LENGTH) {
            return null;
        }
        if (!value.startsWith("/") || value.startsWith("//")) {
            return null;
        }
        if (value.indexOf('\\') >= 0) {
            return null;
        }
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < 0x20 || c == 0x7f) {
                return null;
            }
        }
        try {
            URI uri = new URI(value);
            if (uri.isAbsolute() || uri.getRawAuthority() != null) {
                return null;
            }
            String normalized = uri.normalize().toString();
            // Dot-segment normalization can turn /..//evil.com into //evil.com, so re-check it;
            // keeping any .. segment can also escape the same-site path under different parsers, so reject outright.
            if (!normalized.startsWith("/") || normalized.startsWith("//") || hasDotSegment(normalized)) {
                return null;
            }
            if (isAuthEntry(normalized)) {
                return null;
            }
            return normalized;
        } catch (URISyntaxException e) {
            return null;
        }
    }

    private static boolean hasDotSegment(String path) {
        String pathname = path.split("[?#]", 2)[0];
        for (String segment : pathname.split("/", -1)) {
            if ("..".equals(segment)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isAuthEntry(String path) {
        String pathname = path.split("[?#]", 2)[0];
        for (String entry : AUTH_ENTRY_PATHS) {
            if (pathname.equals(entry) || pathname.startsWith(entry + "/")) {
                return true;
            }
        }
        return false;
    }
}
