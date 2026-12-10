package com.aliyun.autowonder.debuglog;

import java.util.regex.Pattern;

/**
 * DB column-width sanitization cluster for {@code debug_log} (S11 self-review suggestion, purely
 * moved out of {@link DebugLogService}): pure functions that converge dirty values to column width
 * before persistence — no logging, no policy decisions; method semantics and reason tokens are all
 * unchanged.
 *
 * <p>{@code sanitizeChannel} (with {@code ALLOWED_UPLOAD_CHANNELS}), which carries logging and
 * whitelist policy, deliberately stays in {@link DebugLogService}: it needs dispatchId context and
 * warn decisions there. {@code loggedChannel} (with {@code MAX_LOGGED_CHANNEL_CHARS}) for log-line
 * injection prevention was also moved back to {@link DebugLogService} (S12 review advisory: that is
 * "log-line injection prevention", not "column-width sanitization") and only reuses this class's
 * {@link #truncateAndStripControl} truncation primitive — this class's scope is restored to pure
 * column-width sanitization.
 *
 * <p>Rationale: dirty values make the whole update/insert throw DataIntegrityViolation, losing the
 * already-converged status along with it — best-effort auxiliary paths must not drag down the main
 * finalization over dirty column values. The sanitization vectors established by the S9/S10 reviews
 * ({@code DebugLogServiceResultReportTest#sha256Vectors} etc.) pin this class's behavior indirectly
 * through the service methods.
 */
final class DebugLogColumnSanitizer {

    /** error_message column width VARCHAR(1024); MySQL counts by code point; truncation must be code-point safe (S9). */
    private static final int MAX_ERROR_MESSAGE_CHARS = 1024;

    /**
     * sha256 column width VARCHAR(80) (V049: stores bare 64-character hex, but may also absorb the
     * {@code sha256:} prefixed form; precedent dispatch_recovery_checkpoint.sha256). Dirty values make
     * the whole update/insert throw DataIntegrityViolation, losing the status convergence along with
     * it, so run {@link #sanitizeSha256} before persistence.
     */
    private static final int MAX_SHA256_CHARS = 80;

    /**
     * Bare sha256 hex form (protocol contract: 64 hex digits, any case, passed through without
     * normalization). S11 review M7: shares this constant with the 400 validation in the issuance
     * endpoint {@link DebugLogUploadController} (previously two places each held a semantically
     * equivalent regex — anchored or not is equivalent under {@code matches()}; now explicitly kept
     * consistent with {@code ^...$} anchors).
     */
    static final Pattern SHA256_HEX = Pattern.compile("^[0-9a-fA-F]{64}$");

    /** Prefix form upstream may carry; accepted only if stripping it yields bare hex. */
    private static final String SHA256_PREFIX = "sha256:";

    private DebugLogColumnSanitizer() {
    }

    /**
     * Pre-persistence sha256 sanitization (S10 Important#1), shared by two consumption points:
     * TASK_RESULT reports ({@link DebugLogService#recordTaskResultReport}) and relay filesMetadata
     * ({@link DebugLogService#recordRelayUpload}).
     * Rules: null/blank → null (column is nullable); bare 64-character hex → as-is (case not
     * normalized, consistent with the pass-through behavior after {@link #SHA256_HEX} validation at
     * the issuance endpoint); with a {@code sha256:} prefix that yields bare hex after stripping →
     * strip the prefix; everything else goes through {@link #truncateAndStripControl} to
     * {@value #MAX_SHA256_CHARS} (same technique as {@code DebugLogService#loggedChannel}).
     *
     * <p>Must converge before the DB write: sha256 is VARCHAR(80); dirty values make the whole
     * updateOnResult/insert throw DataIntegrityViolation, losing the already-converged status along
     * with it — best-effort auxiliary paths must not drag down the main finalization over a dirty
     * sha256. Deliberately different from {@code DebugLogService#sanitizeChannel}'s "discard + warn":
     * here we degrade-and-save without warning, because sha256 is only used for verification and
     * troubleshooting — a residual value is still more informative than null, the sanitized value
     * itself is a trace, and it does not affect status convergence. The issuance path does not go
     * through this helper — the endpoint already blocks invalid values with a 400 using the same
     * {@link #SHA256_HEX} regex.
     */
    static String sanitizeSha256(String sha256) {
        if (sha256 == null || sha256.isBlank()) {
            return null;
        }
        if (SHA256_HEX.matcher(sha256).matches()) {
            return sha256;
        }
        if (sha256.startsWith(SHA256_PREFIX)) {
            String bare = sha256.substring(SHA256_PREFIX.length());
            if (SHA256_HEX.matcher(bare).matches()) {
                return bare;
            }
        }
        return truncateAndStripControl(sha256, MAX_SHA256_CHARS);
    }

    /**
     * Truncate to {@code maxCodePoints} by code point, replacing each ISO control character (\n\r\t
     * etc.) with '-': never cut a surrogate pair and leave a dangling high surrogate (same
     * {@code offsetByCodePoints} idea as {@link #truncateErrorMessage}; the replacement technique
     * follows the precedent of {@link DebugLogObjectNamer#sanitizeRoleCode}'s handling of illegal
     * characters). Package-visible: besides this class's column-width sanitization, also reused by
     * {@code DebugLogService#loggedChannel} (log-line injection prevention, moved back per the S12
     * review advisory).
     */
    static String truncateAndStripControl(String value, int maxCodePoints) {
        StringBuilder sb = new StringBuilder(Math.min(value.length(), maxCodePoints));
        int kept = 0;
        for (int i = 0; i < value.length() && kept < maxCodePoints; ) {
            int codePoint = value.codePointAt(i);
            i += Character.charCount(codePoint);
            kept++;
            sb.appendCodePoint(Character.isISOControl(codePoint) ? '-' : codePoint);
        }
        return sb.toString();
    }

    /**
     * Truncate error to {@value #MAX_ERROR_MESSAGE_CHARS}, code-point safe (coordinator decision
     * S9-3: no bare substring — that would cut surrogate pairs and leave a dangling high surrogate).
     * MySQL VARCHAR(1024) counts by code point, astral characters count as 1: truncate only when the
     * code-point count exceeds the limit, not when the UTF-16 length exceeds it.
     */
    static String truncateErrorMessage(String error) {
        if (error == null || error.codePointCount(0, error.length()) <= MAX_ERROR_MESSAGE_CHARS) {
            return error;
        }
        return error.substring(0, error.offsetByCodePoints(0, MAX_ERROR_MESSAGE_CHARS));
    }
}
