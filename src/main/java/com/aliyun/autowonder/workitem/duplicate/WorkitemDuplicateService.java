package com.aliyun.autowonder.workitem.duplicate;

import com.aliyun.autowonder.agent.ChiefOfStaffSetupService;
import com.aliyun.autowonder.agent.PlatformIntelligenceService;
import com.aliyun.autowonder.branding.PlatformBrandingService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.feature.PlatformFeatureSwitchService;
import com.aliyun.autowonder.notification.NotificationLink;
import com.aliyun.autowonder.notification.NotifyEvent;
import com.aliyun.autowonder.notification.NotifyService;
import com.aliyun.autowonder.statemachine.StatusNodeDO;
import com.aliyun.autowonder.statemachine.StatusNodeDao;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * Duplicate work item detection: same-title is a deterministic query (synchronous, no AI needed);
 * same-intent is judged asynchronously in the background by the current workspace's Chief.
 *
 * <p>A same-intent check reads candidate id/title only once, fixes the snapshot and then submits one
 * logical model request; the 180-second overall deadline includes queueing, and over-capacity fails
 * the whole check. All failures are silent: only ERROR is logged, never changing the business save result.</p>
 */
@Service
public class WorkitemDuplicateService {

    private static final Logger log = LoggerFactory.getLogger(WorkitemDuplicateService.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();

    static final String MATCH_EXACT_TITLE = "EXACT_TITLE";
    static final String MATCH_SAME_INTENT = "SAME_INTENT";

    static final String STATUS_PENDING = "PENDING";
    static final String STATUS_RUNNING = "RUNNING";
    static final String STATUS_SUCCEEDED = "SUCCEEDED";
    static final String STATUS_FAILED = "FAILED";
    static final String STATUS_CANCELED = "CANCELED";
    static final String STATUS_SKIPPED = "SKIPPED";

    /** Same-title prefilter limit; when exceeded, truncation is explicitly marked instead of claiming all are listed. */
    static final int EXACT_PREFETCH_LIMIT = 500;
    static final int DEFAULT_PAGE_SIZE = 20;
    static final int MAX_PAGE_SIZE = 50;
    /** Intent candidate window: 30×24 hours. */
    static final long INTENT_WINDOW_MILLIS = 30L * 24 * 60 * 60 * 1000;
    /** Overall per-task deadline (including queueing, preparation and model execution); timeout fails silently and late success is not accepted. */
    static final long TASK_DEADLINE_MILLIS = 180_000L;
    static final long LEASE_MILLIS = 60_000L;
    /** Global in-flight check limit; checked in the same admission mutex as the per-workspace limit. */
    static final int MAX_ACTIVE_GLOBAL = 100;
    /** Per-workspace in-flight task limit; when the queue is full, new tasks are rejected and ERROR is logged. */
    static final int MAX_ACTIVE_PER_TENANT = 10;
    /** Retention duration of draft precheck results. */
    static final long DRAFT_RETENTION_MILLIS = 24L * 60 * 60 * 1000;
    static final int SCAN_BATCH = 5;
    static final int CLEANUP_BATCH = 200;

    private static final String ERROR_QUEUE_FULL = "queue-full";
    private static final String ERROR_TIMEOUT = "timeout";

    @Value("${autowonder.workitem.duplicate-intent.max-prompt-bytes:65536}")
    private int maxPromptBytes = WorkitemDuplicateIntentPrompt.MAX_PROMPT_BYTES;

    private final WorkitemDao workitemDao;
    private final StatusNodeDao statusNodeDao;
    private final PlatformBrandingService brandingService;
    private final WorkitemDuplicateCheckDao checkDao;
    private final PlatformFeatureSwitchService featureSwitchService;
    private final PlatformIntelligenceService platformIntelligenceService;
    private final ChiefOfStaffSetupService chiefSetupService;
    private final NotifyService notifyService;
    private final com.aliyun.autowonder.workspace.WorkspaceService workspaceService;

    /** Cross-round scan cursor: advance from low ids and wrap to the start on the last page, avoiding always looking at only the oldest 5 rows. */
    private long scanCursor;

    public WorkitemDuplicateService(WorkitemDao workitemDao, StatusNodeDao statusNodeDao,
            PlatformBrandingService brandingService, WorkitemDuplicateCheckDao checkDao,
            PlatformFeatureSwitchService featureSwitchService,
            PlatformIntelligenceService platformIntelligenceService,
            ChiefOfStaffSetupService chiefSetupService, NotifyService notifyService,
            com.aliyun.autowonder.workspace.WorkspaceService workspaceService) {
        this.workitemDao = workitemDao;
        this.statusNodeDao = statusNodeDao;
        this.brandingService = brandingService;
        this.checkDao = checkDao;
        this.featureSwitchService = featureSwitchService;
        this.platformIntelligenceService = platformIntelligenceService;
        this.chiefSetupService = chiefSetupService;
        this.notifyService = notifyService;
        this.workspaceService = workspaceService;
    }

    public record ExactMatches(List<DuplicateMatchVO> items, long total, boolean truncated) {
    }

    // ------------------------------------------------------------------ Same title

    public ExactMatches exactMatches(long tenantId, String rawTitle, Long excludeWorkitemId, int page, int size) {
        String title = normalizeTitle(rawTitle);
        if (title.isEmpty()) {
            return new ExactMatches(List.of(), 0, false);
        }
        List<WorkitemDO> prefiltered = workitemDao.listByExactTitleCandidate(tenantId, title,
                excludeWorkitemId, EXACT_PREFETCH_LIMIT);
        List<WorkitemDO> exact = new ArrayList<>();
        for (WorkitemDO row : safeList(prefiltered)) {
            if (row == null || row.getId() == null) {
                continue;
            }
            if (excludeWorkitemId != null && excludeWorkitemId.equals(row.getId())) {
                continue;
            }
            if (title.equals(normalizeTitle(row.getTitle()))) {
                exact.add(row);
            }
        }
        boolean truncated = prefiltered != null && prefiltered.size() >= EXACT_PREFETCH_LIMIT;
        int safeSize = size <= 0 ? DEFAULT_PAGE_SIZE : Math.min(size, MAX_PAGE_SIZE);
        int safePage = Math.max(page, 1);
        int from = (safePage - 1) * safeSize;
        List<DuplicateMatchVO> items = new ArrayList<>();
        if (from < exact.size()) {
            Map<Long, StatusNodeDO> statusNodes = new HashMap<>();
            for (WorkitemDO row : exact.subList(from, Math.min(exact.size(), from + safeSize))) {
                items.add(toMatch(row, MATCH_EXACT_TITLE, statusNodes));
            }
        }
        return new ExactMatches(items, exact.size(), truncated);
    }

    /** Same-title warnings after an MCP write: return the first 50 plus the total and truncation flag, avoiding silently claiming complete results. */
    public ExactMatches exactWarnings(long tenantId, String title, Long excludeWorkitemId) {
        return exactMatches(tenantId, title, excludeWorkitemId, 1, MAX_PAGE_SIZE);
    }

    // ------------------------------------------------------------------ Precheck

    @Transactional
    public DuplicateCheckVO precheck(long tenantId, long operatorId, DuplicateCheckRequest request) {
        String title = normalizeTitle(request == null ? null : request.getTitle());
        if (title.isEmpty()) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        Long excludeWorkitemId = request.getExcludeWorkitemId();
        if (excludeWorkitemId != null && excludeWorkitemId <= 0) {
            excludeWorkitemId = null;
        }
        ExactMatches exact = exactMatches(tenantId, title, excludeWorkitemId,
                request.getPage() == null ? 1 : request.getPage(),
                request.getSize() == null ? DEFAULT_PAGE_SIZE : request.getSize());
        boolean intentEnabled = featureSwitchService.duplicateIntentEnabled();
        WorkitemDuplicateCheckDO check = null;
        if (intentEnabled) {
            check = findOrCreateDraftCheck(tenantId, operatorId, request.getFormRequestId(), title,
                    excludeWorkitemId);
        }
        return toVO(check, exact, intentEnabled, title);
    }

    public DuplicateCheckVO getCheck(long tenantId, long operatorId, long checkId) {
        WorkitemDuplicateCheckDO row = checkDao.findById(tenantId, checkId);
        if (row == null || !Long.valueOf(operatorId).equals(row.getOperatorId())) {
            throw new BizException(ErrorCode.DUPLICATE_CHECK_NOT_FOUND);
        }
        boolean intentEnabled = featureSwitchService.duplicateIntentEnabled();
        ExactMatches exact = exactMatches(tenantId, row.getTitle(), row.getExcludeWorkitemId(), 1,
                DEFAULT_PAGE_SIZE);
        return toVO(row, exact, intentEnabled, row.getTitle());
    }

    private WorkitemDuplicateCheckDO findOrCreateDraftCheck(long tenantId, long operatorId,
            String formRequestId, String title, Long excludeWorkitemId) {
        String fingerprint = fingerprint(title);
        String form = formRequestId == null ? null : formRequestId.trim();
        if (form != null && !form.isEmpty()) {
            WorkitemDuplicateCheckDO live = checkDao.findLive(tenantId, operatorId, form, fingerprint);
            if (live != null && (STATUS_PENDING.equals(live.getStatus()) || STATUS_RUNNING.equals(live.getStatus()))) {
                return live;
            }
        }
        WorkitemDuplicateCheckDO row = admit(tenantId, operatorId, null, form, title, excludeWorkitemId, true);
        if (row == null) {
            return null;
        }
        checkDao.insert(row);
        if (form != null && !form.isEmpty()) {
            // The title changed within the same form; in-flight results for the old title no longer belong to the current draft.
            checkDao.cancelActiveByForm(tenantId, operatorId, form, row.getId());
        }
        return row;
    }

    // ------------------------------------------------------------------ After-save tasks

    /**
     * After-save enqueue: commits in an independent transaction; failures only log and never roll back the committed work item.
     * Admission and insert happen inside the switch-row mutex of the same short transaction; no candidate queries or model access under the lock.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void enqueueAfterSave(long tenantId, long operatorId, long workitemId, String title) {
        if (!featureSwitchService.duplicateIntentEnabled()) {
            return;
        }
        String normalized = normalizeTitle(title);
        if (normalized.isEmpty() || workitemId <= 0) {
            return;
        }
        checkDao.cancelActiveByWorkitem(tenantId, workitemId, operatorId);
        WorkitemDuplicateCheckDO row = admit(tenantId, operatorId, workitemId, null, normalized, workitemId,
                false);
        if (row == null) {
            return;
        }
        checkDao.insert(row);
    }

    /**
     * Atomic admission: lock the global switch row, re-check enabled, then check global/workspace in-flight quotas and build the task.
     * When full, reportQueueFull decides between silent rejection and writing a FAILED result.
     */
    private WorkitemDuplicateCheckDO admit(long tenantId, long operatorId, Long workitemId,
            String formRequestId, String title, Long excludeWorkitemId, boolean reportQueueFull) {
        Integer enabled = lockedSwitchEnabled();
        if (enabled == null || enabled != 1) {
            return null;
        }
        WorkitemDuplicateCheckDO row = newRow(tenantId, operatorId, workitemId, formRequestId, title,
                excludeWorkitemId, new Date());
        boolean quotaFull = checkDao.countActiveGlobal() >= MAX_ACTIVE_GLOBAL
                || checkDao.countActiveByTenant(tenantId) >= MAX_ACTIVE_PER_TENANT;
        if (!quotaFull) {
            return row;
        }
        if (!reportQueueFull) {
            log.error("duplicate intent task rejected: quota full tenantId={} workitemId={} globalLimit={}"
                    + " tenantLimit={}", tenantId, workitemId, MAX_ACTIVE_GLOBAL, MAX_ACTIVE_PER_TENANT);
            return null;
        }
        row.setStatus(STATUS_FAILED);
        row.setError(ERROR_QUEUE_FULL);
        return row;
    }

    private Integer lockedSwitchEnabled() {
        try {
            return checkDao.lockSwitchEnabled(PlatformFeatureSwitchService.DUPLICATE_INTENT_KEY);
        } catch (RuntimeException lockFailure) {
            log.error("duplicate intent admission skipped: feature switch lock failed", lockFailure);
            return null;
        }
    }

    private WorkitemDuplicateCheckDO newRow(long tenantId, long operatorId, Long workitemId,
            String formRequestId, String title, Long excludeWorkitemId, Date t0) {
        WorkitemDuplicateCheckDO row = new WorkitemDuplicateCheckDO();
        row.setTenantId(tenantId);
        row.setOperatorId(operatorId);
        row.setWorkitemId(workitemId);
        row.setFormRequestId(formRequestId);
        row.setTitle(title);
        row.setTitleFingerprint(fingerprint(title));
        row.setExcludeWorkitemId(excludeWorkitemId);
        // Time boundaries are fixed: candidate window [t0-30 days, t0], deadline t0+180 seconds, both written to this row.
        row.setCandidateSince(new Date(t0.getTime() - INTENT_WINDOW_MILLIS));
        row.setCandidateTotal(0);
        row.setCandidateSnapshotJson(null);
        row.setNextBatchIndex(0);
        row.setRequestId(UUID.randomUUID().toString());
        row.setDeadlineAt(new Date(t0.getTime() + TASK_DEADLINE_MILLIS));
        row.setGmtCreate(t0);
        row.setCancelPending(0);
        row.setStatus(STATUS_PENDING);
        return row;
    }

    // ------------------------------------------------------------------ Background advance

    /** One advance-thread round: best-effort cancel-pending processing + bounded claim and advance of tasks; does not wait for the model. */
    public void runOnce() {
        Date now = new Date();
        processCancelPending();
        List<Long> ids = safeList(checkDao.listDueIds(scanCursor, now, SCAN_BATCH));
        if (ids.isEmpty()) {
            scanCursor = 0L;
            return;
        }
        Set<Long> tenantsInFlight = new HashSet<>();
        long last = scanCursor;
        for (Long id : ids) {
            last = id;
            WorkitemDuplicateCheckDO row = checkDao.findByIdGlobal(id);
            if (row == null
                    || (!STATUS_PENDING.equals(row.getStatus()) && !STATUS_RUNNING.equals(row.getStatus()))) {
                continue;
            }
            if (!tenantsInFlight.add(row.getTenantId())) {
                continue;
            }
            int expectedAttempt = attempt(row);
            Date leaseUntil = new Date(now.getTime() + LEASE_MILLIS);
            if (checkDao.claim(id, expectedAttempt, leaseUntil, now) != 1) {
                continue;
            }
            row.setAttempt(expectedAttempt + 1);
            try {
                step(row, new Date());
            } catch (RuntimeException failure) {
                log.error("duplicate intent check failed checkId={} tenantId={} workitemId={} requestId={}",
                        row.getId(), row.getTenantId(), row.getWorkitemId(), row.getRequestId(), failure);
                fail(row, "internal-error", new Date());
            }
        }
        scanCursor = ids.size() < SCAN_BATCH ? 0L : last;
    }

    /** One expire-thread round: only converges database terminal states; cancellation is handled boundedly by the advance side via cancel_pending. */
    public void expireOnce() {
        Date now = new Date();
        for (Long id : safeList(checkDao.listExpiredIds(now, SCAN_BATCH))) {
            WorkitemDuplicateCheckDO row = checkDao.findByIdGlobal(id);
            if (row == null) {
                continue;
            }
            if (checkDao.expire(id, ERROR_TIMEOUT, now) == 1) {
                log.error("duplicate intent check timed out checkId={} tenantId={} workitemId={} requestId={}"
                                + " candidateTotal={} elapsedMs={}", row.getId(), row.getTenantId(),
                        row.getWorkitemId(), row.getRequestId(), row.getCandidateTotal(), elapsedMs(row, now));
            }
        }
    }

    void step(WorkitemDuplicateCheckDO row, Date now) {
        if (row.getDeadlineAt() != null && !row.getDeadlineAt().after(now)) {
            expireNow(row, now);
            return;
        }
        if (!featureSwitchService.duplicateIntentEnabled()) {
            finish(row, STATUS_CANCELED, null, null, now);
            return;
        }
        if (row.getCandidateSnapshotJson() == null) {
            prepareSnapshot(row, now);
        } else {
            submitOrPoll(row, now);
        }
    }

    /** Read all candidate id/title once to form a fixed snapshot; over-capacity fails the whole check, with no batching or truncation. */
    private void prepareSnapshot(WorkitemDuplicateCheckDO row, Date now) {
        int expectedAttempt = attempt(row);
        WorkitemDuplicateIntentPrompt.CandidateCollector collector =
                WorkitemDuplicateIntentPrompt.collector(row.getTitle(), promptBudget());
        try {
            workitemDao.streamIntentCandidates(row.getTenantId(), row.getCandidateSince(),
                    candidateThrough(row), row.getExcludeWorkitemId(), context -> {
                        WorkitemDO item = context.getResultObject();
                        if (item == null || item.getId() == null) {
                            return;
                        }
                        if (!collector.add(item.getId(), item.getTitle())) {
                            throw new CandidateOverflow();
                        }
                    });
        } catch (CandidateOverflow overflow) {
            logOverflow(row, collector.count());
            finish(row, STATUS_FAILED, null, "prompt-overflow", now);
            return;
        } catch (RuntimeException failure) {
            if (isCandidateOverflow(failure)) {
                logOverflow(row, collector.count());
                finish(row, STATUS_FAILED, null, "prompt-overflow", now);
                return;
            }
            log.error("duplicate intent snapshot failed checkId={} tenantId={} workitemId={}", row.getId(),
                    row.getTenantId(), row.getWorkitemId(), failure);
            fail(row, "snapshot-failed", now);
            return;
        }
        String snapshotJson = collector.json();
        if (checkDao.saveSnapshot(row.getId(), expectedAttempt, snapshotJson, collector.count(), now) != 1) {
            // A stale claimer must not overwrite newer progress; the current holder continues.
            return;
        }
        row.setCandidateSnapshotJson(snapshotJson);
        row.setCandidateTotal(collector.count());
        if (collector.count() == 0) {
            finish(row, STATUS_SUCCEEDED, "[]", null, now);
            return;
        }
        submitOrPoll(row, now);
    }

    /**
     * First poll for the result by the stable requestId; only when absent and not timed out, submit the same UUID with the same snapshot input.
     * When the response is unknown, keep the requestId and snapshot and keep polling next round; never rebuild the logical request.
     */
    private void submitOrPoll(WorkitemDuplicateCheckDO row, Date now) {
        UUID requestId = parseRequestId(row);
        if (requestId == null) {
            fail(row, "request-id-missing", now);
            return;
        }
        PlatformIntelligenceService.InvocationResult result;
        try {
            result = platformIntelligenceService.getResult(row.getTenantId(), requestId);
        } catch (RuntimeException failure) {
            log.error("duplicate intent poll failed checkId={} tenantId={} requestId={}", row.getId(),
                    row.getTenantId(), row.getRequestId(), failure);
            fail(row, "poll-failed", now);
            return;
        }
        if (result != null) {
            processResult(row, result, now);
            return;
        }
        ChiefOfStaffSetupService.Status chief = chiefSetupService.inspect(row.getTenantId());
        if (chief == null || !chief.ready()) {
            log.error("duplicate intent check skipped: chief unavailable checkId={} tenantId={} workitemId={}",
                    row.getId(), row.getTenantId(), row.getWorkitemId());
            finish(row, STATUS_SKIPPED, null, "chief-unavailable", now);
            return;
        }
        String prompt;
        try {
            prompt = promptFor(row);
        } catch (IllegalArgumentException corrupt) {
            log.error("duplicate intent snapshot unreadable checkId={} tenantId={} requestId={}", row.getId(),
                    row.getTenantId(), row.getRequestId(), corrupt);
            fail(row, "snapshot-corrupt", now);
            return;
        }
        if (WorkitemDuplicateIntentPrompt.utf8Bytes(prompt) > promptBudget()) {
            log.error("duplicate intent input exceeds the prompt budget checkId={} tenantId={} workitemId={}"
                    + " promptBytes={} budgetBytes={}", row.getId(), row.getTenantId(), row.getWorkitemId(),
                    WorkitemDuplicateIntentPrompt.utf8Bytes(prompt), promptBudget());
            fail(row, "prompt-overflow", now);
            return;
        }
        try {
            result = platformIntelligenceService.invoke(row.getTenantId(), requestId, prompt);
        } catch (IllegalStateException unavailable) {
            log.error("duplicate intent check skipped: chief not invokable checkId={} tenantId={} reason={}",
                    row.getId(), row.getTenantId(), unavailable.getMessage());
            finish(row, STATUS_SKIPPED, null, "chief-unavailable", now);
            return;
        } catch (IllegalArgumentException rejected) {
            log.error("duplicate intent invoke rejected checkId={} tenantId={} requestId={}", row.getId(),
                    row.getTenantId(), row.getRequestId(), rejected);
            fail(row, "invoke-rejected", now);
            return;
        } catch (RuntimeException unknown) {
            log.error("duplicate intent invoke outcome unknown checkId={} tenantId={} requestId={}", row.getId(),
                    row.getTenantId(), row.getRequestId(), unknown);
            releaseLease(row);
            return;
        }
        processResult(row, result, now);
    }

    private void processResult(WorkitemDuplicateCheckDO row,
            PlatformIntelligenceService.InvocationResult result, Date now) {
        if (result == null || !result.isTerminal()) {
            releaseLease(row);
            return;
        }
        if (!"SUCCESS".equals(result.status())) {
            log.error("duplicate intent check model turn ended checkId={} tenantId={} requestId={} status={}",
                    row.getId(), row.getTenantId(), row.getRequestId(), result.status());
            fail(row, "model-" + result.status(), now);
            return;
        }
        Map<Long, String> snapshot;
        try {
            snapshot = snapshotEntries(row);
        } catch (IllegalArgumentException corrupt) {
            fail(row, "snapshot-corrupt", now);
            return;
        }
        List<WorkitemDuplicateIntentPrompt.Match> matches;
        try {
            matches = WorkitemDuplicateIntentPrompt.parse(result.content(), snapshot.keySet());
        } catch (IllegalArgumentException invalid) {
            log.error("duplicate intent model result rejected checkId={} tenantId={} requestId={} reason={}",
                    row.getId(), row.getTenantId(), row.getRequestId(), invalid.getMessage());
            fail(row, "model-invalid-result", now);
            return;
        }
        finish(row, STATUS_SUCCEEDED, matchJson(matches), null, now);
    }

    private void releaseLease(WorkitemDuplicateCheckDO row) {
        checkDao.releaseLease(row.getId(), attempt(row));
    }

    private void fail(WorkitemDuplicateCheckDO row, String error, Date now) {
        finish(row, STATUS_FAILED, null, error, now);
    }

    private void expireNow(WorkitemDuplicateCheckDO row, Date now) {
        if (checkDao.expire(row.getId(), ERROR_TIMEOUT, now) == 1) {
            log.error("duplicate intent check timed out checkId={} tenantId={} workitemId={} requestId={}"
                            + " candidateTotal={} elapsedMs={}", row.getId(), row.getTenantId(),
                    row.getWorkitemId(), row.getRequestId(), row.getCandidateTotal(), elapsedMs(row, now));
        }
    }

    private void finish(WorkitemDuplicateCheckDO row, String status, String matchJson, String error, Date now) {
        int updated = checkDao.finish(row.getId(), attempt(row), status, matchJson, error, now);
        if (updated != 1 || !STATUS_SUCCEEDED.equals(status)) {
            return;
        }
        notifyMatches(row, matchJson);
    }

    /** Best-effort cancellation: only handle sessions that can still be canceled; a failed cancel logs ERROR, without waiting for ACK or infinite retries. */
    private void processCancelPending() {
        for (Long id : safeList(checkDao.listCancelPendingIds(SCAN_BATCH))) {
            if (checkDao.claimCancelPending(id) != 1) {
                continue;
            }
            WorkitemDuplicateCheckDO row = checkDao.findByIdGlobal(id);
            if (row == null || row.getRequestId() == null) {
                continue;
            }
            UUID requestId;
            try {
                requestId = UUID.fromString(row.getRequestId());
            } catch (IllegalArgumentException invalid) {
                log.error("duplicate intent cancel skipped: invalid requestId checkId={} requestId={}", id,
                        row.getRequestId());
                continue;
            }
            try {
                PlatformIntelligenceService.InvocationResult result =
                        platformIntelligenceService.getResult(row.getTenantId(), requestId);
                if (result == null || result.isTerminal()) {
                    continue;
                }
                platformIntelligenceService.cancel(row.getTenantId(), requestId);
            } catch (RuntimeException failure) {
                log.error("duplicate intent cancel failed checkId={} tenantId={} requestId={}", id,
                        row.getTenantId(), row.getRequestId(), failure);
            }
        }
    }

    private void notifyMatches(WorkitemDuplicateCheckDO row, String matchJson) {
        if (row.getWorkitemId() == null) {
            return; // Drafts never notify
        }
        List<Long> ids = matchIds(matchJson);
        if (ids.isEmpty()) {
            return;
        }
        try {
            if (!featureSwitchService.duplicateIntentEnabled()) {
                return;
            }
            // After access revocation, notifications containing candidate titles must not be delivered: check workspace access once read-only, and silently skip without permission.
            // activeAccessLevel throws WORKSPACE_NOT_MEMBER for non-members, so both the exception and null are treated as no permission.
            try {
                if (workspaceService.activeAccessLevel(row.getTenantId(), row.getOperatorId()) == null) {
                    logRecipientWithoutAccess(row);
                    return;
                }
            } catch (BizException noLongerMember) {
                if (!ErrorCode.WORKSPACE_NOT_MEMBER.getCode().equals(noLongerMember.getCode())) {
                    throw noLongerMember;
                }
                logRecipientWithoutAccess(row);
                return;
            }
            WorkitemDO target = workitemDao.findById(row.getWorkitemId());
            if (target == null || !Long.valueOf(row.getTenantId()).equals(target.getTenantId())
                    || !normalizeTitle(row.getTitle()).equals(normalizeTitle(target.getTitle()))) {
                return;
            }
            Map<Long, String> snapshot = snapshotEntries(row);
            List<WorkitemDO> visible = safeList(workitemDao.listSummaryByIds(row.getTenantId(), ids)).stream()
                    .filter(item -> item != null && item.getId() != null
                            && normalizeTitle(item.getTitle()).length() > 0)
                    .filter(item -> sameAsSnapshot(snapshot, item))
                    .collect(Collectors.toList());
            if (visible.isEmpty()) {
                return;
            }
            // The plain-text summary and structured links share the same candidate batch, keeping at most 3 old work items.
            List<WorkitemDO> notified = visible.stream().limit(3).toList();
            String summary = notified.stream().map(item -> "“" + item.getTitle() + "”")
                    .collect(Collectors.joining(", "));
            String targetUrl = "/workitems/" + target.getId() + "?workspaceId=" + row.getTenantId();
            List<NotificationLink> relatedLinks = new ArrayList<>();
            relatedLinks.add(new NotificationLink("SUBMITTED", target.getTitle(), targetUrl));
            for (WorkitemDO item : notified) {
                relatedLinks.add(new NotificationLink("DUPLICATE", item.getTitle(),
                        "/workitems/" + item.getId() + "?workspaceId=" + row.getTenantId()));
            }
            NotifyEvent event = new NotifyEvent();
            event.setTenantId(row.getTenantId());
            event.setType("DUPLICATE_INTENT");
            event.setTitle("Potential duplicate work item");
            event.setContent("The work item “" + target.getTitle() + "” you submitted may share intent with " + summary + ".");
            event.setTitleKey("notification.duplicate_intent.title");
            event.setContentKey("notification.duplicate_intent.content");
            event.setContentArgs(new Object[]{target.getTitle(), summary});
            event.setLink(targetUrl);
            event.setRelatedLinks(relatedLinks);
            event.setRefType("WORKITEM");
            event.setRefId(target.getId());
            event.setRecipientIds(List.of(row.getOperatorId()));
            notifyService.notify(event);
        } catch (RuntimeException failure) {
            log.error("duplicate intent notification failed checkId={} tenantId={}", row.getId(),
                    row.getTenantId(), failure);
        }
    }

    /** A hit must still be in the snapshot with an unchanged title; deleted items are filtered by the query condition, and workspace mismatches by the tenant condition. */
    private static boolean sameAsSnapshot(Map<Long, String> snapshot, WorkitemDO item) {
        String snapshotTitle = snapshot.get(item.getId());
        return snapshotTitle != null && normalizeTitle(snapshotTitle).equals(normalizeTitle(item.getTitle()));
    }

    private void logRecipientWithoutAccess(WorkitemDuplicateCheckDO row) {
        log.error("duplicate intent notification skipped: recipient lost workspace access tenantId={} workitemId={}",
                row.getTenantId(), row.getWorkitemId());
    }

    /** Identify check sessions solely by the authenticated tenant and conversation id; never accept a purpose flag passed by the caller. */
    public boolean isIntentConversation(long tenantId, long conversationId) {
        if (tenantId <= 0 || conversationId <= 0) {
            return false;
        }
        try {
            return checkDao.countIntentConversations(tenantId, conversationId) > 0;
        } catch (RuntimeException failure) {
            log.error("duplicate intent conversation lookup failed tenantId={} conversationId={}", tenantId,
                    conversationId, failure);
            return false;
        }
    }

    /** Clean up expired precheck results of unsubmitted drafts; results of persisted work items are kept for diagnostics. */
    public void cleanupExpiredDrafts() {
        Date before = new Date(System.currentTimeMillis() - DRAFT_RETENTION_MILLIS);
        List<Long> ids = checkDao.listExpiredDraftIds(before, CLEANUP_BATCH);
        if (ids != null && !ids.isEmpty()) {
            checkDao.deleteByIds(ids);
        }
    }

    // ------------------------------------------------------------------ Assembly

    private DuplicateCheckVO toVO(WorkitemDuplicateCheckDO row, ExactMatches exact, boolean intentEnabled,
            String title) {
        DuplicateCheckVO vo = new DuplicateCheckVO();
        vo.setTitle(title);
        vo.setCheckId(row == null ? null : row.getId());
        vo.setExactMatches(exact.items());
        vo.setExactTotal(exact.total());
        vo.setExactTruncated(exact.truncated());
        vo.setIntentEnabled(intentEnabled);
        if (row != null && intentEnabled) {
            vo.setIntentStatus(row.getStatus());
            vo.setIntentMatches(intentMatches(row));
            vo.setIntentPartial(STATUS_FAILED.equals(row.getStatus()));
        }
        return vo;
    }

    private List<DuplicateMatchVO> intentMatches(WorkitemDuplicateCheckDO row) {
        if (!STATUS_SUCCEEDED.equals(row.getStatus()) || row.getMatchJson() == null) {
            return List.of();
        }
        List<Long> ids = matchIds(row.getMatchJson());
        if (ids.isEmpty()) {
            return List.of();
        }
        List<WorkitemDO> items = safeList(workitemDao.listSummaryByIds(row.getTenantId(), ids));
        Map<Long, WorkitemDO> byId = new LinkedHashMap<>();
        for (WorkitemDO item : items) {
            if (item != null && item.getId() != null) {
                byId.put(item.getId(), item);
            }
        }
        Map<Long, StatusNodeDO> statusNodes = new HashMap<>();
        List<DuplicateMatchVO> matches = new ArrayList<>();
        for (Long id : ids) {
            WorkitemDO item = byId.get(id);
            if (item != null) {
                matches.add(toMatch(item, MATCH_SAME_INTENT, statusNodes));
            }
        }
        return matches;
    }

    private DuplicateMatchVO toMatch(WorkitemDO row, String matchType, Map<Long, StatusNodeDO> statusNodes) {
        DuplicateMatchVO match = new DuplicateMatchVO();
        match.setId(row.getId());
        match.setTitle(row.getTitle());
        match.setMatchType(matchType);
        StatusNodeDO node = statusNode(row.getStatusNodeId(), statusNodes);
        match.setStatusName(node == null ? null : node.getName());
        match.setStatusCategory(node == null ? null : node.getCategory());
        match.setStatusLabelKey(node == null ? null : node.getSystemLabelKey());
        match.setUrl(workitemUrl(row.getId()));
        return match;
    }

    /** Cache by node id within one check; name/category/source key share a single query. */
    private StatusNodeDO statusNode(Long statusNodeId, Map<Long, StatusNodeDO> cache) {
        if (statusNodeId == null) {
            return null;
        }
        if (cache.containsKey(statusNodeId)) {
            return cache.get(statusNodeId);
        }
        StatusNodeDO node = statusNodeDao.findById(statusNodeId);
        cache.put(statusNodeId, node);
        return node;
    }

    private String workitemUrl(Long id) {
        if (id == null) {
            return null;
        }
        String base = brandingService == null ? null : brandingService.effectivePublicBaseUrl();
        if (base == null || base.isBlank()) {
            return null;
        }
        String trimmed = base.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed + "/workitems/" + id;
    }

    // ------------------------------------------------------------------ Snapshot and results

    private String promptFor(WorkitemDuplicateCheckDO row) {
        List<WorkitemDO> candidates = new ArrayList<>();
        for (Map.Entry<Long, String> entry : snapshotEntries(row).entrySet()) {
            WorkitemDO item = new WorkitemDO();
            item.setId(entry.getKey());
            item.setTitle(entry.getValue());
            candidates.add(item);
        }
        return WorkitemDuplicateIntentPrompt.build(row.getTitle(), candidates);
    }

    private static Map<Long, String> snapshotEntries(WorkitemDuplicateCheckDO row) {
        String snapshot = row.getCandidateSnapshotJson();
        if (snapshot == null || snapshot.isBlank()) {
            throw new IllegalArgumentException("candidate snapshot is missing");
        }
        JsonNode root;
        try {
            root = MAPPER.readTree(snapshot);
        } catch (Exception unparsable) {
            throw new IllegalArgumentException("candidate snapshot is not valid JSON", unparsable);
        }
        if (!root.isArray()) {
            throw new IllegalArgumentException("candidate snapshot is not an array");
        }
        Map<Long, String> entries = new LinkedHashMap<>();
        for (JsonNode node : root) {
            if (!node.path("id").canConvertToLong()) {
                continue;
            }
            entries.put(node.path("id").asLong(), node.path("title").asText(""));
        }
        return entries;
    }

    private UUID parseRequestId(WorkitemDuplicateCheckDO row) {
        if (row.getRequestId() == null) {
            return null;
        }
        try {
            return UUID.fromString(row.getRequestId());
        } catch (IllegalArgumentException invalid) {
            return null;
        }
    }

    private static String matchJson(List<WorkitemDuplicateIntentPrompt.Match> matches) {
        ArrayNode array = MAPPER.createArrayNode();
        for (WorkitemDuplicateIntentPrompt.Match match : matches) {
            ObjectNode node = array.addObject();
            node.put("id", match.id());
            node.put("reason", match.reason());
        }
        return array.toString();
    }

    private List<Long> matchIds(String matchJson) {
        if (matchJson == null || matchJson.isBlank()) {
            return List.of();
        }
        try {
            JsonNode root = MAPPER.readTree(matchJson);
            List<Long> ids = new ArrayList<>();
            for (JsonNode node : root) {
                if (node.path("id").canConvertToLong()) {
                    ids.add(node.path("id").asLong());
                }
            }
            return ids;
        } catch (Exception unparsable) {
            return List.of();
        }
    }

    private static int attempt(WorkitemDuplicateCheckDO row) {
        return row.getAttempt() == null ? 0 : row.getAttempt();
    }

    private void logOverflow(WorkitemDuplicateCheckDO row, int candidateCount) {
        log.error("duplicate intent input exceeds the prompt budget checkId={} tenantId={} workitemId={}"
                        + " candidateTotal={} budgetBytes={}", row.getId(), row.getTenantId(),
                row.getWorkitemId(), candidateCount, promptBudget());
    }

    private static boolean isCandidateOverflow(Throwable failure) {
        for (Throwable current = failure; current != null; current = current.getCause()) {
            if (current instanceof CandidateOverflow) {
                return true;
            }
        }
        return false;
    }

    /** The candidate window end is fixed at task creation time t0; legacy rows missing gmt_create fall back to the current time. */
    private static Date candidateThrough(WorkitemDuplicateCheckDO row) {
        return row.getGmtCreate() != null ? row.getGmtCreate() : new Date();
    }

    private static long elapsedMs(WorkitemDuplicateCheckDO row, Date now) {
        return row.getGmtCreate() == null ? -1L : now.getTime() - row.getGmtCreate().getTime();
    }

    private int promptBudget() {
        return Math.min(Math.max(maxPromptBytes, 1), WorkitemDuplicateIntentPrompt.MAX_PROMPT_BYTES);
    }

    void setMaxPromptBytes(int maxPromptBytes) {
        this.maxPromptBytes = maxPromptBytes;
    }

    static String normalizeTitle(String title) {
        // strip() removes all Unicode whitespace (including tabs/newlines), consistent with the superset semantics of the SQL containment match.
        return title == null ? "" : title.strip();
    }

    static String fingerprint(String title) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(normalizeTitle(title).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) {
                hex.append(String.format(Locale.ROOT, "%02x", b));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static <T> List<T> safeList(List<T> items) {
        return items == null ? List.of() : items;
    }

    /** Abort the read as soon as the limit is exceeded during streaming consumption; never load an unbounded result entirely into memory. */
    private static final class CandidateOverflow extends RuntimeException {
        private CandidateOverflow() {
            super("candidate snapshot exceeds the prompt budget");
        }
    }
}
