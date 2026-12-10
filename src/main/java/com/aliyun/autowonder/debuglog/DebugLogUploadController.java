package com.aliyun.autowonder.debuglog;

import com.aliyun.autowonder.artifact.DaemonUploadAuthenticator;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * Direct-upload issuance endpoint for debug logs (design doc §4.4). Executor token authentication
 * (same chain as DaemonUploadAuthenticator); validation order matches the protocol contract:
 * 404 → 403 → 409 (not terminal and not eligible for closing-phase issuance) → 422 (debug not
 * enabled) → 400 (invalid request body).
 * The runtime side treats all 4xx as best-effort: record the error, do not retry the direct upload.
 *
 * <p>The 404-before-403 order is a contract requirement (the runtime's 4xx classification depends on
 * it) and must not be rearranged. The dispatchId-existence oracle this exposes has been evaluated:
 * the endpoint is limited to the daemon prefix, executor token authentication happens in a front
 * layer, and dispatchIds increase sequentially and are enumerable anyway — the trade-off is
 * accepted; the exposure surface is at the same level as the checkpoint/artifact endpoints.
 *
 * <p>Closing-phase issuance (2026-09-21 fix, work item 55510): the runtime's protocol order is to
 * request the upload first and send TASK_RESULT afterwards, while the database terminal state is
 * driven precisely by TASK_RESULT (InboundFrameRouter → DispatchService.onResult). So "a RUNNING
 * dispatch uploads first and reports afterwards" is the protocol's inherent order, not abnormal
 * timing; the old gate would inevitably return 409 dispatch_not_terminal for this order, and the
 * runtime treats 4xx as permanent failure (no retry, no relay), so the log would be lost permanently.
 * Release conditions (all three must hold): authentication has bound the current executor ownership
 * (403 front check); the dispatch has been delivered to the executor (DISPATCHED/ACKED/RUNNING, see
 * {@link #CLOSING_PHASE_STATUSES}); the request body declares a legal terminal dispatchStatus (the
 * executor's local execution result). Issuance only upserts the debug_log row as a PENDING snapshot;
 * it does not change the dispatch status or fabricate a terminal state; the final value still
 * converges via TASK_RESULT's recordTaskResultReport or the 24h reconciliation, semantically aligned
 * with the artifacts relay channel (relayTarget does not check terminal state). The pause family
 * (PAUSING/PAUSED/PAUSE_FAILED/WAITING_FOR_PAUSE) and undelivered states (PENDING/PACKAGING) do not
 * constitute the closing phase and keep 409 — the pause path must not be treated as a terminal
 * upload, and an undelivered dispatch has no local execution result to declare.
 */
@RestController
@RequestMapping("/api/daemon")
public class DebugLogUploadController {

    private static final Logger log = LoggerFactory.getLogger(DebugLogUploadController.class);
    private static final Set<String> REPORTABLE_STATUSES = Set.of(
            DispatchStatus.SUCCEEDED, DispatchStatus.FAILED,
            DispatchStatus.TIMEOUT, DispatchStatus.CANCELED);

    /** Dispatch status family already delivered to the executor and able to declare a local terminal state for closing (protocol contract: the release surface for closing-phase issuance). */
    private static final Set<String> CLOSING_PHASE_STATUSES = Set.of(
            DispatchStatus.DISPATCHED, DispatchStatus.ACKED, DispatchStatus.RUNNING);

    private final DaemonUploadAuthenticator authenticator;
    private final DebugLogService debugLogService;

    public DebugLogUploadController(DaemonUploadAuthenticator authenticator,
                                    DebugLogService debugLogService) {
        this.authenticator = authenticator;
        this.debugLogService = debugLogService;
    }

    @PostMapping("/dispatches/{dispatchId}/debug-log-upload")
    public ResponseEntity<?> requestUpload(
            @PathVariable long dispatchId,
            @RequestParam("token") String token,
            @RequestBody(required = false) DebugLogUploadRequest request) {
        DaemonUploadAuthenticator.DetailedAuthResult auth =
                authenticator.authenticateDetailed(dispatchId, token);
        if (auth.status() == DaemonUploadAuthenticator.DetailedAuthStatus.DISPATCH_NOT_FOUND) {
            return ResponseEntity.status(404).body(Map.of("error", "dispatch_not_found"));
        }
        if (auth.status() == DaemonUploadAuthenticator.DetailedAuthStatus.TOKEN_INVALID) {
            return ResponseEntity.status(403).body(Map.of("error", "token_invalid"));
        }
        DispatchDO dispatch = auth.dispatch();
        if (!DispatchStatus.isTerminal(dispatch.getStatus())
                && !closingPhaseIssuance(dispatch, request)) {
            return ResponseEntity.status(409).body(Map.of("error", "dispatch_not_terminal"));
        }
        if (!Boolean.TRUE.equals(dispatch.getDebugLogEnabled())) {
            return ResponseEntity.status(422).body(Map.of("error", "debug_log_disabled"));
        }
        if (request == null || request.getDispatchStatus() == null
                || !REPORTABLE_STATUSES.contains(request.getDispatchStatus())) {
            return ResponseEntity.badRequest().body(Map.of("error", "invalid_dispatch_status"));
        }
        if (request.getSizeBytes() != null && request.getSizeBytes() < 0) {
            return ResponseEntity.badRequest().body(Map.of("error", "invalid_size_bytes"));
        }
        String sha256 = request.getSha256() == null || request.getSha256().isBlank()
                ? null : request.getSha256();
        // M7: shares the same regex constant with the persistence sanitizer (DebugLogColumnSanitizer.sanitizeSha256); the two forms are no longer maintained separately.
        if (sha256 != null && !DebugLogColumnSanitizer.SHA256_HEX.matcher(sha256).matches()) {
            return ResponseEntity.badRequest().body(Map.of("error", "invalid_sha256"));
        }
        try {
            DebugLogService.IssueResult issued = debugLogService.issueUpload(dispatch,
                    request.getSizeBytes(), sha256, Boolean.TRUE.equals(request.getTruncated()),
                    request.getDispatchStatus());
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("objectKey", issued.objectKey());
            body.put("uploadUrl", issued.uploadUrl());
            body.put("expiresAt", issued.expiresAt() == null ? null
                    : DateTimeFormatter.ISO_INSTANT.format(issued.expiresAt()));
            body.put("alreadyUploaded", issued.alreadyUploaded());
            log.info("debug log upload issued dispatchId={} objectKey={} alreadyUploaded={}",
                    dispatchId, issued.objectKey(), issued.alreadyUploaded());
            return ResponseEntity.ok(body);
        } catch (RuntimeException issueFailure) {
            // issueUpload does DB operations before presignPut: any DB/OSS failure counts as an
            // issuance failure; do not misreport storage_unavailable and send troubleshooting toward
            // OSS (S7 review follow-up item 1)
            log.error("debug log issue failed dispatchId={} error={}", dispatchId,
                    issueFailure.getClass().getName() + ": " + issueFailure.getMessage(),
                    issueFailure);
            return ResponseEntity.status(503).body(Map.of("error", "issue_failed"));
        }
    }

    /**
     * Closing-phase issuance decision: the dispatch row has not yet persisted a terminal state, but
     * this round has been delivered to the executor (DISPATCHED/ACKED/RUNNING) and the request body
     * declares a legal terminal dispatchStatus (the executor's local execution result), so issuance
     * before TASK_RESULT is allowed.
     * A null request body or a declared non-terminal/illegal status returns false — premature
     * requests keep 409, preserving the contract's "409 before request-body 400 validation" order.
     * The pause family and undelivered states (PENDING/PACKAGING) are always false: the pause path
     * must not be treated as a terminal upload, and an undelivered dispatch has no local execution
     * result to declare. This decision does not modify the dispatch status or fabricate a terminal
     * state.
     */
    private boolean closingPhaseIssuance(DispatchDO dispatch, DebugLogUploadRequest request) {
        if (dispatch.getStatus() == null || !CLOSING_PHASE_STATUSES.contains(dispatch.getStatus())) {
            return false;
        }
        return request != null && request.getDispatchStatus() != null
                && REPORTABLE_STATUSES.contains(request.getDispatchStatus());
    }
}
