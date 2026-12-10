package com.aliyun.autowonder.debuglog;

import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.DispatchStatus;
import com.aliyun.autowonder.dispatch.ExecutionSourceType;
import com.aliyun.autowonder.scheduledtask.compat.V037MapperMode;
import com.aliyun.autowonder.scheduledtask.compat.V037SchemaCapability;
import com.aliyun.autowonder.squad.SquadDao;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.storage.OssProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Objects;

/**
 * Server-side domain logic for squad-level debug log collection (design doc §4).
 *
 * <p>Invariant: debug collection is a purely auxiliary capability; no method failure in this class
 * may affect the dispatch/result path — callers (DispatchService.runPending, InboundFrameRouter,
 * DaemonArtifactController) either gate explicitly or wrap in try/catch.
 *
 * <p>On the legacy schema (V037 not applied, mapper mode autowonder-legacy) the feature is disabled
 * entirely: the dispatch.debug_log_enabled column and related statements are registered only in the
 * source-aware dialect.
 *
 * <p>{@code debug_log} uses uk_dispatch to guarantee at most one row per dispatch: concurrent
 * issuance makes insert throw {@link org.springframework.dao.DuplicateKeyException}, so the issuance
 * path must findByDispatchId first and fall back to updateOnIssue on a hit (Task 6 implementation).
 *
 * <p>run_no / canonical objectKey / roleCode normalization (the naming/key cluster) has been
 * extracted to {@link DebugLogObjectNamer} (S10 quality review decision): the three paths —
 * issuance, TASK_RESULT backfill insert, and relay rearrangement — share the same naming rules;
 * this class is only responsible for enablement checks, issuance, persistence convergence, and
 * reconciliation.
 *
 * <p>The log-free pure column-width sanitization cluster (sha256/error_message, S11 self-review
 * decision) has been extracted to {@link DebugLogColumnSanitizer}; {@code loggedChannel} for
 * log-line injection prevention (moved back per the S12 review advisory, reusing the sanitizer's
 * {@code truncateAndStripControl} truncation primitive) and {@code sanitizeChannel} with its
 * logging and whitelist policy stay in this class.
 */
@Service
public class DebugLogService {

    private static final Logger log = LoggerFactory.getLogger(DebugLogService.class);

    private static final String FALLBACK_ARTIFACT_BUCKET = "autowonder-artifact-daily";

    /**
     * upload_channel whitelist (protocol contract: channel ∈ DIRECT/RELAY). The upload_channel column
     * is VARCHAR(16); an illegal overlong value makes the whole updateOnResult throw
     * DataIntegrityViolation — losing the already-converged status along with it — so filter through
     * the whitelist before persistence; any other value (including overlong ones) is stored as null.
     */
    private static final java.util.Set<String> ALLOWED_UPLOAD_CHANNELS =
            java.util.Set.of("DIRECT", "RELAY");

    /** presign TTL 20 minutes: requested on demand at upload time, not pre-signed at dispatch (design doc §1 decision table). */
    private static final Duration UPLOAD_URL_TTL = Duration.ofMinutes(20);

    /** Query API download URL TTL (seconds): the frontend downloads on click; 10 minutes is enough. */
    private static final int DOWNLOAD_URL_TTL_SECONDS = 600;

    /** Reconciliation window: converge only after PENDING exceeds 24h (covers the outbox resend window, design doc §4.7). */
    private static final long PENDING_RECONCILE_AGE_MS = 24 * 60 * 60 * 1000L;

    /** Per-sweep reconciliation scan cap (same order of magnitude as DispatchCompensationTask's BATCH), paired with idx_pending_reconcile. */
    private static final int RECONCILE_BATCH = 200;

    /** Convergence reason when the object never landed; written to error_message (frontend S14 displays it as a warning). */
    private static final String PENDING_TIMEOUT_ERROR = "PENDING_TIMEOUT: object missing after 24h";

    /** Illegal channel values are truncated to this length before logging, preventing log injection/flooding (S12 review advisory: moved back to this class with loggedChannel). */
    private static final int MAX_LOGGED_CHANNEL_CHARS = 32;

    private final DebugLogDao debugLogDao;
    private final DispatchDao dispatchDao;
    private final SquadDao squadDao;
    private final DebugLogObjectNamer objectNamer;
    private final ObjectStorage storage;
    private final OssProperties ossProperties;
    private final V037SchemaCapability v037Capability;

    public DebugLogService(DebugLogDao debugLogDao, DispatchDao dispatchDao, SquadDao squadDao,
            DebugLogObjectNamer objectNamer, ObjectStorage storage, OssProperties ossProperties,
            V037SchemaCapability v037Capability) {
        this.debugLogDao = debugLogDao;
        this.dispatchDao = dispatchDao;
        this.squadDao = squadDao;
        this.objectNamer = objectNamer;
        this.storage = storage;
        this.ossProperties = ossProperties;
        this.v037Capability = v037Capability;
    }

    /**
     * Enabled if the agent belongs to any squad with debug_log_enabled=1 (design doc §4.1 decision
     * rule). Called once at dispatch packaging; the result is frozen into the dispatch row, so later
     * switch changes do not affect already-created dispatches.
     */
    public boolean enabledForAgent(long tenantId, long agentId) {
        if (v037Capability.mapperMode() != V037MapperMode.SOURCE_AWARE) {
            return false;
        }
        return squadDao.countDebugEnabledByAgent(tenantId, agentId) > 0;
    }

    /** Debug logs share the artifact bucket; the bucket name shares oss.* configuration across the OSS/S3 backends (see the S3Properties comments). */
    String bucket() {
        return ossProperties.getArtifactBucket() != null
                ? ossProperties.getArtifactBucket() : FALLBACK_ARTIFACT_BUCKET;
    }

    /** Issuance result; when alreadyUploaded=true, uploadUrl/expiresAt are null (protocol contract). */
    public record IssueResult(String objectKey, String uploadUrl, Instant expiresAt,
                              boolean alreadyUploaded) {}

    /**
     * Issue a direct upload (design doc §4.4): before the call, the controller has completed
     * token/ownership, terminal-state, and enablement checks.
     * Rows already UPLOADED return the existing objectKey directly (idempotent); PENDING/FAILED rows
     * refresh the request snapshot and re-presign.
     */
    public IssueResult issueUpload(DispatchDO dispatch, Long sizeBytes, String sha256,
            boolean truncated, String dispatchStatus) {
        DebugLogDO existing = debugLogDao.findByDispatchId(dispatch.getId());
        if (existing != null && DebugLogStatus.UPLOADED.equals(existing.getStatus())) {
            log.info("debug log re-issue after upload dispatchId={} objectKey={}",
                    dispatch.getId(), existing.getObjectKey());
            return new IssueResult(existing.getObjectKey(), null, null, true);
        }
        int runNo = objectNamer.computeRunNo(dispatch);
        String objectKey = objectNamer.canonicalObjectKey(dispatch, runNo);
        upsertPending(dispatch, existing, runNo, objectKey, sizeBytes, sha256, truncated,
                dispatchStatus);
        // Take the timestamp before presigning: the externally promised expiresAt must not be later than the URL's own signature validity (M1).
        Instant expiresAt = Instant.now().plus(UPLOAD_URL_TTL);
        String uploadUrl = storage.presignPut(bucket(), objectKey, UPLOAD_URL_TTL);
        return new IssueResult(objectKey, uploadUrl, expiresAt, false);
    }

    private void upsertPending(DispatchDO dispatch, DebugLogDO existing, int runNo, String objectKey,
            Long sizeBytes, String sha256, boolean truncated, String dispatchStatus) {
        if (existing != null) {
            refreshOnIssue(dispatch, existing.getId(), runNo, objectKey, sizeBytes, sha256,
                    truncated, dispatchStatus);
            return;
        }
        DebugLogDO row = newRow(dispatch, runNo, objectKey);
        row.setSizeBytes(sizeBytes);
        row.setSha256(sha256);
        row.setTruncated(truncated);
        row.setDispatchStatus(dispatchStatus);
        row.setStatus(DebugLogStatus.PENDING);
        try {
            debugLogDao.insert(row);
        } catch (DuplicateKeyException race) {
            DebugLogDO winner = debugLogDao.findByDispatchId(dispatch.getId());
            if (winner == null) {
                throw race;
            }
            log.warn("debug log insert race fell back to update dispatchId={} winnerId={} "
                            + "reason=DEBUG_LOG_INSERT_RACE", dispatch.getId(), winner.getId());
            refreshOnIssue(dispatch, winner.getId(), runNo, objectKey, sizeBytes, sha256,
                    truncated, dispatchStatus);
        }
    }

    /**
     * Refresh the request snapshot. rows==0 means the {@code status <> 'UPLOADED'} guard missed —
     * within the concurrency window another path already marked the row UPLOADED, so this issuance's
     * presign is wasted; warn only, no behavior change (idempotent re-issuance is harmless).
     */
    private void refreshOnIssue(DispatchDO dispatch, Long debugLogId, int runNo, String objectKey,
            Long sizeBytes, String sha256, boolean truncated, String dispatchStatus) {
        int rows = debugLogDao.updateOnIssue(debugLogId, runNo, objectKey, sizeBytes, sha256,
                truncated, dispatchStatus);
        if (rows == 0) {
            log.warn("debug log issue refresh matched no row dispatchId={} debugLogId={} "
                            + "objectKey={} reason=DEBUG_LOG_ISSUE_UPDATE_NO_ROW",
                    dispatch.getId(), debugLogId, objectKey);
        }
    }

    private DebugLogDO newRow(DispatchDO dispatch, int runNo, String objectKey) {
        DebugLogDO row = new DebugLogDO();
        row.setTenantId(dispatch.getTenantId());
        row.setSourceType(dispatch.getSourceType() == null
                ? ExecutionSourceType.WORKITEM.name() : dispatch.getSourceType());
        row.setSourceId(dispatch.getWorkitemId());
        row.setDispatchId(dispatch.getId());
        row.setAgentId(dispatch.getAgentId());
        row.setAgentVersionId(dispatch.getAgentVersionId());
        row.setRunNo(runNo);
        row.setObjectKey(objectKey);
        row.setTruncated(false);
        return row;
    }

    /**
     * Finalization of the debugLog section of a TASK_RESULT frame (protocol contract: status ∈
     * UPLOADED/FAILED, channel ∈ DIRECT/RELAY).
     * insert-or-update (design doc §4.6): on the direct-upload path the row was already created as
     * PENDING by the issuance endpoint, and the final value converges here; when the row is missing
     * and the dispatch is terminal, backfill-insert (covers "runtime still reports after issuance
     * 409/403" and unregistered relay scenarios).
     * The caller (InboundFrameRouter) already wraps a best-effort boundary; this method silently
     * ignores illegal input internally.
     *
     * <p>channel goes through the {@link #ALLOWED_UPLOAD_CHANNELS} whitelist: only DIRECT/RELAY pass
     * through; other values (including overlong ones) are stored as null with a warn
     * ({@code reason=DEBUG_LOG_REPORT_BAD_CHANNEL}) — upload_channel is VARCHAR(16), and dirty values
     * make the whole update throw DataIntegrityViolation, losing the status convergence along with
     * it. sha256 (VARCHAR(80)) carries the same class of risk and goes through
     * {@link DebugLogColumnSanitizer#sanitizeSha256} for degrade-and-save.
     *
     * <p>error_message is overwritten unconditionally and may be non-null even for UPLOADED (Writer
     * Close finalization note, already redacted on the runtime side); consumers must not infer
     * failure from a non-null error (protocol contract note; S14 frontend displays it as a warning).
     *
     * <p>The backfill-insert race ({@link DuplicateKeyException}) fallback strategy deliberately
     * differs from the issuance path {@link #upsertPending}: the issuance path rethrows when the
     * winner row is unreadable so the endpoint caller sees the issuance failure; this method is
     * best-effort result finalization and the router layer already has a catch-all — a rethrow would
     * only become another warn, so when the winner is unreadable it simply leaves a
     * {@code reason=DEBUG_LOG_INSERT_RACE_UNREADABLE} trace and returns normally, which is more
     * diagnosable.
     */
    public void recordTaskResultReport(long tenantId, long executorId, long dispatchId,
            JSONObject debugLog) {
        DispatchDO dispatch = dispatchDao.findById(dispatchId);
        if (dispatch == null || !Objects.equals(dispatch.getTenantId(), tenantId)
                || !Objects.equals(dispatch.getExecutorId(), executorId)
                || !Boolean.TRUE.equals(dispatch.getDebugLogEnabled())) {
            return;
        }
        String status = debugLog.getString("status");
        if (!DebugLogStatus.UPLOADED.equals(status) && !DebugLogStatus.FAILED.equals(status)) {
            log.warn("debug log report ignored dispatchId={} status={} "
                            + "reason=DEBUG_LOG_REPORT_BAD_STATUS", dispatchId, status);
            return;
        }
        DebugLogDO existing = debugLogDao.findByDispatchId(dispatchId);
        String dispatchStatus = DispatchStatus.isTerminal(dispatch.getStatus())
                ? dispatch.getStatus() : null;
        if (existing == null && dispatchStatus == null) {
            // dispatch is still non-terminal (e.g. RUNNING) and no existing row: do not insert a new
            // row, to avoid writing a non-terminal value into dispatch_status (coordinator decision
            // S9-4: warn with a reason token). Note the router's PAUSED/REJECTED completion states
            // break before calling this method; their debugLog sections are dropped outright and
            // rely on the Task 11 reconciliation fallback, never passing through here; this guard
            // covers the "dispatch row itself has not turned terminal yet" class.
            log.warn("debug log report skipped dispatchId={} dispatchStatus={} "
                            + "reason=DEBUG_LOG_REPORT_DISPATCH_NOT_TERMINAL",
                    dispatchId, dispatch.getStatus());
            return;
        }
        String channel = sanitizeChannel(dispatchId, debugLog.getString("channel"));
        Long sizeBytes = debugLog.getLong("sizeBytes");
        String sha256 = DebugLogColumnSanitizer.sanitizeSha256(debugLog.getString("sha256"));
        Boolean truncated = debugLog.getBoolean("truncated");
        String error = DebugLogColumnSanitizer.truncateErrorMessage(debugLog.getString("error"));
        if (existing != null) {
            applyResultUpdate(dispatchId, existing.getId(), status, channel, sizeBytes, sha256,
                    truncated, dispatchStatus, error);
            return;
        }
        int runNo = objectNamer.computeRunNo(dispatch);
        DebugLogDO row = newRow(dispatch, runNo, objectNamer.canonicalObjectKey(dispatch, runNo));
        row.setStatus(status);
        row.setUploadChannel(channel);
        row.setSizeBytes(sizeBytes);
        row.setSha256(sha256);
        if (truncated != null) {
            row.setTruncated(truncated);
        }
        row.setDispatchStatus(dispatchStatus);
        row.setErrorMessage(error);
        try {
            debugLogDao.insert(row);
        } catch (DuplicateKeyException race) {
            DebugLogDO winner = debugLogDao.findByDispatchId(dispatchId);
            if (winner == null) {
                log.warn("debug log insert race winner unreadable dispatchId={} "
                                + "reason=DEBUG_LOG_INSERT_RACE_UNREADABLE", dispatchId);
                return;
            }
            log.warn("debug log insert race fell back to update dispatchId={} winnerId={} "
                            + "reason=DEBUG_LOG_INSERT_RACE", dispatchId, winner.getId());
            applyResultUpdate(dispatchId, winner.getId(), status, channel, sizeBytes, sha256,
                    truncated, dispatchStatus, error);
        }
    }

    /**
     * Converged updateOnResult call. rows==0 means the {@code status <> 'UPLOADED'} terminal
     * monotonic guard hit (coordinator decision S9-1): a late duplicate TASK_RESULT or concurrent
     * reconciliation already settled the row as UPLOADED — the duplicate delivery has converged,
     * which is not an error; log info only, for grep.
     */
    private void applyResultUpdate(long dispatchId, Long debugLogId, String status, String channel,
            Long sizeBytes, String sha256, Boolean truncated, String dispatchStatus, String error) {
        int rows = debugLogDao.updateOnResult(debugLogId, status, channel, sizeBytes, sha256,
                truncated, dispatchStatus, error);
        if (rows == 0) {
            log.info("debug log report converged on uploaded row dispatchId={} debugLogId={} "
                            + "status={} reason=DEBUG_LOG_RESULT_UPDATE_NO_ROW",
                    dispatchId, debugLogId, status);
        }
    }

    /**
     * channel whitelist (Issue 3): accept only {@link #ALLOWED_UPLOAD_CHANNELS} (DIRECT/RELAY). null
     * or legal values pass through unchanged; other values (including overlong ones) return null
     * with a warn carrying {@code reason=DEBUG_LOG_REPORT_BAD_CHANNEL}; the channel value is
     * sanitized via {@link #loggedChannel} (truncation + control-character stripping) before logging
     * to prevent log injection.
     *
     * <p>Must filter before persistence: upload_channel is VARCHAR(16); an illegal overlong value
     * makes the whole updateOnResult throw DataIntegrityViolation, losing the already-converged
     * status along with it — best-effort auxiliary paths must not drag down the main finalization
     * over a dirty channel.
     */
    private String sanitizeChannel(long dispatchId, String channel) {
        if (channel == null || ALLOWED_UPLOAD_CHANNELS.contains(channel)) {
            return channel;
        }
        log.warn("debug log report bad channel dispatchId={} channel={} "
                        + "reason=DEBUG_LOG_REPORT_BAD_CHANNEL", dispatchId, loggedChannel(channel));
        return null;
    }

    /**
     * Sanitization of dirty channel values before logging (S9 re-review drive-by item): truncate to
     * {@value #MAX_LOGGED_CHANNEL_CHARS} and replace ISO control characters with '-', preventing
     * forged log lines via injection. S12 review advisory: this is "log-line injection prevention",
     * not "column-width sanitization", so it stays next to its only caller {@link #sanitizeChannel};
     * the truncation primitive reuses {@link DebugLogColumnSanitizer#truncateAndStripControl} (same
     * technique as sanitizeSha256).
     */
    static String loggedChannel(String channel) {
        return DebugLogColumnSanitizer.truncateAndStripControl(channel, MAX_LOGGED_CHANNEL_CHARS);
    }

    /** Relay target: the canonical objectKey is exactly the same as direct-upload issuance (looked up from dispatchId), guaranteeing both channels land artifacts at the same address. */
    public record RelayTarget(String objectKey, int runNo) {}

    /**
     * Relay fallback pre-check (design doc §4.6): accept debug/ files only when the dispatch belongs
     * to the tenant and the switch frozen at packaging time is true; otherwise return null and the
     * controller replies with a REJECTED receipt (per-file mechanism, not affecting other files in
     * the same batch).
     */
    public RelayTarget relayTarget(long tenantId, long dispatchId) {
        DispatchDO dispatch = dispatchDao.findById(dispatchId);
        if (dispatch == null || !Objects.equals(dispatch.getTenantId(), tenantId)
                || !Boolean.TRUE.equals(dispatch.getDebugLogEnabled())) {
            return null;
        }
        int runNo = objectNamer.computeRunNo(dispatch);
        return new RelayTarget(objectNamer.canonicalObjectKey(dispatch, runNo), runNo);
    }

    /**
     * Relay success persistence: mark the row UPLOADED with channel=RELAY; size/sha256 come from the
     * multipart filesMetadata (sha256 converged to the VARCHAR(80) column width via
     * {@link DebugLogColumnSanitizer#sanitizeSha256}); dispatch_status/truncated are finalized by the
     * TASK_RESULT report (insert-or-update, design doc §4.6).
     *
     * <p>Consumer semantics restated (S4 review note): upload_channel is valid only when
     * status=UPLOADED — updateOnIssue (repeated issuance) sets error_message to NULL but keeps the
     * old upload_channel, so PENDING/FAILED rows may carry a residual channel from the previous
     * round; this method writes RELAY only while marking UPLOADED, consistent with that convention,
     * and does not additionally clean the channel of non-UPLOADED rows.
     *
     * <p>The backfill-insert race leaves the same traces as the result path
     * {@link #recordTaskResultReport} (S9 Issue 1 precedent): winner readable → updateOnResult
     * convergence + {@code DEBUG_LOG_INSERT_RACE} warn; winner unreadable →
     * {@code DEBUG_LOG_INSERT_RACE_UNREADABLE} warn then return normally (best-effort relay
     * registration; the controller side has its own catch-all, and a rethrow would only become a
     * generic warn); the row is finalized by reconciliation/TASK_RESULT.
     */
    public void recordRelayUpload(long tenantId, long dispatchId, String objectKey, int runNo,
            long sizeBytes, JSONObject filesMetadataEntry) {
        DispatchDO dispatch = dispatchDao.findById(dispatchId);
        if (dispatch == null || !Objects.equals(dispatch.getTenantId(), tenantId)
                || !Boolean.TRUE.equals(dispatch.getDebugLogEnabled())) {
            return;
        }
        String sha256 = filesMetadataEntry == null ? null
                : DebugLogColumnSanitizer.sanitizeSha256(filesMetadataEntry.getString("sha256"));
        String dispatchStatus = DispatchStatus.isTerminal(dispatch.getStatus())
                ? dispatch.getStatus() : null;
        DebugLogDO existing = debugLogDao.findByDispatchId(dispatchId);
        if (existing != null) {
            applyResultUpdate(dispatchId, existing.getId(), DebugLogStatus.UPLOADED, "RELAY",
                    sizeBytes, sha256, null, dispatchStatus, null);
            return;
        }
        DebugLogDO row = newRow(dispatch, runNo, objectKey);
        row.setStatus(DebugLogStatus.UPLOADED);
        row.setUploadChannel("RELAY");
        row.setSizeBytes(sizeBytes);
        row.setSha256(sha256);
        // The relay may arrive before TASK_RESULT: when not terminal, record the current status first; the TASK_RESULT report finalizes it to terminal
        row.setDispatchStatus(dispatchStatus != null ? dispatchStatus : dispatch.getStatus());
        try {
            debugLogDao.insert(row);
        } catch (DuplicateKeyException race) {
            DebugLogDO winner = debugLogDao.findByDispatchId(dispatchId);
            if (winner == null) {
                log.warn("debug log relay insert race winner unreadable dispatchId={} "
                        + "reason=DEBUG_LOG_INSERT_RACE_UNREADABLE", dispatchId);
                return;
            }
            log.warn("debug log insert race fell back to update dispatchId={} winnerId={} "
                    + "reason=DEBUG_LOG_INSERT_RACE", dispatchId, winner.getId());
            applyResultUpdate(dispatchId, winner.getId(), DebugLogStatus.UPLOADED, "RELAY",
                    sizeBytes, sha256, null, null, null);
        }
    }

    /**
     * Reconciliation (design doc §4.7): for rows PENDING longer than 24h, mark UPLOADED when
     * storage.exists is true (covers the "PUT succeeded but TASK_RESULT never arrived" window,
     * including the router dropping PAUSED/REJECTED sections); otherwise mark FAILED and write
     * {@link #PENDING_TIMEOUT_ERROR}. Returns the number of rows converged this round.
     *
     * <p>Exactly one summary INFO per round ({@code reason=DEBUG_LOG_RECONCILE_SWEEP}), emitted even
     * for empty sweeps with {@code scanned=0} — an idle heartbeat; operations needs evidence that
     * "the task really ran" (S11 review I1, following the unconditional summary precedent of
     * {@code DispatchCompensationTask.sweep}). The breakdown deliberately does not form a closed
     * equation: concurrent convergence with rows==0 (see below) counts only into scanned. Rows
     * actually written as FAILED each leave a {@code reason=DEBUG_LOG_RECONCILE_MARK_FAILED} INFO
     * (batch cap {@link #RECONCILE_BATCH}, volume controlled); rows with rows==0 were not written as
     * FAILED and leave no such trace.
     *
     * <p>When {@code oss.artifact-bucket} is unconfigured (null/blank), abandon the whole round and
     * log ERROR ({@code reason=DEBUG_LOG_RECONCILE_BUCKET_UNCONFIGURED}, S11 review I2):
     * {@link #bucket()} would fall back to {@link #FALLBACK_ARTIFACT_BUCKET}, a literal matching no
     * environment configuration, and OSS doesObjectExist returns false without throwing for
     * NoSuchBucket (same for S3 404) — continuing the sweep would mass-mismark every stale PENDING
     * row as FAILED with zero diagnostics. Deliberately no "all false is suspicious" heuristic:
     * rows still PENDING after 24h are expected to be genuinely missing, all-false is the normal
     * shape and cannot be distinguished from a configuration regression. The issuance/download
     * paths do not go through this guard (write-path failures throw explicitly, no silent mass
     * risk).
     *
     * <p>Best-effort per-row isolation: a single row's storage/DB failure only warns and skips
     * ({@code reason=DEBUG_LOG_RECONCILE_ROW_FAILED}), counting into the breakdown's skipped, without
     * aborting the batch — reconciliation is itself a fallback capability and must not become a new
     * failure amplifier; unconverged rows are still scanned next round (PENDING status unchanged).
     *
     * <p>{@code markReconciled} carries a {@code status = 'PENDING'} guard: rows==0 means the row was
     * already converged by a concurrent TASK_RESULT/relay registration, a normal race, counted as 0
     * without error (no extra warning).
     *
     * <p>On the legacy schema (V037 not applied) skip entirely without a sweep line: debug_log
     * reads/writes are registered only in the source-aware dialect; with the feature disabled there
     * is no "reconciliation round ran".
     */
    public int reconcilePendingOnce() {
        if (v037Capability.mapperMode() != V037MapperMode.SOURCE_AWARE) {
            return 0;
        }
        String artifactBucket = ossProperties.getArtifactBucket();
        if (artifactBucket == null || artifactBucket.isBlank()) {
            log.error("debug log reconciliation skipped: oss.artifact-bucket is not configured; "
                            + "refusing to sweep against fallback bucket {} because exists() would "
                            + "report every object missing and mass-mark stale rows FAILED "
                            + "reason=DEBUG_LOG_RECONCILE_BUCKET_UNCONFIGURED",
                    FALLBACK_ARTIFACT_BUCKET);
            return 0;
        }
        long cutoff = System.currentTimeMillis() - PENDING_RECONCILE_AGE_MS;
        List<DebugLogDO> stale = debugLogDao.listPendingOlderThan(cutoff, RECONCILE_BATCH);
        int markedUploaded = 0;
        int markedFailed = 0;
        int skipped = 0;
        for (DebugLogDO row : stale) {
            try {
                if (storage.exists(artifactBucket + "/" + row.getObjectKey())) {
                    markedUploaded += debugLogDao.markReconciled(row.getId(),
                            DebugLogStatus.UPLOADED, null);
                } else {
                    int rows = debugLogDao.markReconciled(row.getId(),
                            DebugLogStatus.FAILED, PENDING_TIMEOUT_ERROR);
                    markedFailed += rows;
                    if (rows > 0) {
                        log.info("debug log reconciled to FAILED debugLogId={} dispatchId={} "
                                        + "objectKey={} reason=DEBUG_LOG_RECONCILE_MARK_FAILED",
                                row.getId(), row.getDispatchId(), row.getObjectKey());
                    }
                }
            } catch (RuntimeException rowFailure) {
                skipped++;
                log.warn("debug log reconcile skipped dispatchId={} debugLogId={} objectKey={} "
                                + "reason=DEBUG_LOG_RECONCILE_ROW_FAILED",
                        row.getDispatchId(), row.getId(), row.getObjectKey(), rowFailure);
            }
        }
        log.info("debug log reconciliation swept scanned={} uploaded={} failed={} skipped={} "
                        + "reason=DEBUG_LOG_RECONCILE_SWEEP",
                stale.size(), markedUploaded, markedFailed, skipped);
        return markedUploaded + markedFailed;
    }

    /** Read-only query (design doc §4.7): filter by source/agent/time, explicit tenant isolation + TenantTables double insurance. */
    public List<DebugLogDO> query(long tenantId, ExecutionSourceType sourceType, long sourceId,
            Long agentId, Date since, int page, int size) {
        if (v037Capability.mapperMode() != V037MapperMode.SOURCE_AWARE) {
            return List.of();
        }
        int p = page < 1 ? 1 : page;
        int s = Math.min(size < 1 ? 50 : size, 200);
        return debugLogDao.listForQuery(tenantId, sourceType.name(), sourceId, agentId, since,
                s, (p - 1) * s);
    }

    /** Only UPLOADED rows get a temporary download URL via presignGet; the bucket is private and logs are not redacted (design doc §4.8). */
    public String downloadUrl(DebugLogDO row) {
        if (!DebugLogStatus.UPLOADED.equals(row.getStatus())) {
            return null;
        }
        return storage.presignGet(bucket() + "/" + row.getObjectKey(), DOWNLOAD_URL_TTL_SECONDS);
    }
}
