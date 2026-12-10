package com.aliyun.autowonder.debuglog;

import com.aliyun.autowonder.agent.AgentVersionDO;
import com.aliyun.autowonder.agent.AgentVersionDao;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.ExecutionSourceType;
import com.aliyun.autowonder.scheduledtask.ScheduledTaskRunDO;
import com.aliyun.autowonder.scheduledtask.ScheduledTaskRunDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * Debug log object naming: run_no computation, canonical objectKey generation, and roleCode
 * normalization (protocol contract "objectKey specification").
 *
 * <p>Cohesive naming/key cluster extracted from {@link DebugLogService} (S10 quality review
 * decision): the three paths — issuance, TASK_RESULT backfill insert, and relay rearrangement —
 * share the same naming rules, so it stands alone as a component; semantics are word-for-word
 * identical to before extraction.
 *
 * <p>Invariants inherited from {@link DebugLogService}: naming is a purely auxiliary capability; any
 * fallback only degrades key readability/aggregability (leaving a warn trace) and must never throw
 * to the caller and affect the dispatch or result path.
 *
 * <p>The cross-repository counterpart implementation is runtime's {@code runtime/roundlog/naming.go}
 * (see the three known divergences recorded in the {@link #sanitizeRoleCode} javadoc); relay-upload
 * storage keys are authoritatively rearranged server-side per dispatch, so runtime-side local naming
 * drift never enters the final objectKey.
 */
@Component
public class DebugLogObjectNamer {

    private static final Logger log = LoggerFactory.getLogger(DebugLogObjectNamer.class);

    /** Debug log object prefix; the bucket lifecycle 60-day rule is configured by this prefix (docs/autowonder-oss-buckets.md). */
    static final String OBJECT_PREFIX = "debug/";

    /** roleCode segment cap, aligned with maxSegmentRunes in runtime/roundlog/naming.go (counted by code point). */
    static final int MAX_ROLE_CODE_RUNES = 64;

    private final DispatchDao dispatchDao;
    private final AgentVersionDao agentVersionDao;
    private final ScheduledTaskRunDao scheduledTaskRunDao;

    public DebugLogObjectNamer(DispatchDao dispatchDao, AgentVersionDao agentVersionDao,
            ScheduledTaskRunDao scheduledTaskRunDao) {
        this.dispatchDao = dispatchDao;
        this.agentVersionDao = agentVersionDao;
        this.scheduledTaskRunDao = scheduledTaskRunDao;
    }

    /**
     * run_no = the dispatch ordinal in creation order within the (source_type, source_id, agent_id)
     * group (protocol contract). Sort key (gmt_create, id): deterministic even for same-millisecond
     * creation (handoff chains); new dispatch rows from rework/recovery naturally get a new run_no
     * (design doc §6 "rework counts as the next round").
     */
    int computeRunNo(DispatchDO dispatch) {
        List<DispatchDO> siblings = dispatchDao.listBySource(dispatch.getTenantId(),
                dispatch.executionSourceType().name(), dispatch.getWorkitemId());
        List<DispatchDO> sameAgent = new ArrayList<>();
        for (DispatchDO row : siblings) {
            if (row != null && Objects.equals(row.getAgentId(), dispatch.getAgentId())) {
                sameAgent.add(row);
            }
        }
        sameAgent.sort(Comparator
                .comparing(DispatchDO::getGmtCreate, Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparing(DispatchDO::getId));
        for (int i = 0; i < sameAgent.size(); i++) {
            if (Objects.equals(sameAgent.get(i).getId(), dispatch.getId())) {
                return i + 1;
            }
        }
        // Self not in the sibling list (listBySource snapshot lag or inconsistent grouping key): degrade to "existing round count + 1".
        int fallbackRunNo = sameAgent.size() + 1;
        log.warn("debug log run_no fallback dispatchId={} agentId={} runNo={} siblings={} "
                        + "reason=RUN_NO_SELF_NOT_IN_SIBLINGS",
                dispatch.getId(), dispatch.getAgentId(), fallbackRunNo, sameAgent.size());
        return fallbackRunNo;
    }

    /** objectKey specification per the protocol contract: the key contains no free text, only integers + normalized roleCode. */
    String canonicalObjectKey(DispatchDO dispatch, int runNo) {
        String role = sanitizeRoleCode(resolveRoleCode(dispatch), dispatch.getAgentId());
        String fileName = role + "-run-" + runNo + ".log.gz";
        if (dispatch.executionSourceType() == ExecutionSourceType.SCHEDULED_TASK_RUN) {
            ScheduledTaskRunDO run = scheduledTaskRunDao.findById(dispatch.getTenantId(),
                    dispatch.getWorkitemId());
            Long taskId = run == null ? null : run.getScheduledTaskId();
            if (taskId == null) {
                // key degrades to scheduled-0-run-{runId}: still uniquely addressable, but loses the ability to aggregate by task.
                log.warn("debug log object key degraded dispatchId={} runId={} "
                                + "reason=SCHEDULED_TASK_ID_MISSING",
                        dispatch.getId(), dispatch.getWorkitemId());
                taskId = 0L;
            }
            return OBJECT_PREFIX + "scheduled-" + taskId + "-run-" + dispatch.getWorkitemId()
                    + "/" + fileName;
        }
        return OBJECT_PREFIX + dispatch.getWorkitemId() + "/" + fileName;
    }

    /**
     * Resolve roleCode; any fallback returns null, and {@link #sanitizeRoleCode} lands on
     * {@code agent-{agentId}}. Each fallback branch warns separately — silent fallbacks would make
     * "why is there no role name in the key" an undiagnosable problem.
     */
    private String resolveRoleCode(DispatchDO dispatch) {
        Long agentVersionId = dispatch.getAgentVersionId();
        if (agentVersionId == null) {
            log.warn("debug log role code fallback dispatchId={} agentId={} "
                            + "reason=AGENT_VERSION_ID_MISSING",
                    dispatch.getId(), dispatch.getAgentId());
            return null;
        }
        AgentVersionDO version = agentVersionDao.findById(agentVersionId);
        if (version == null) {
            log.warn("debug log role code fallback dispatchId={} agentVersionId={} "
                            + "reason=AGENT_VERSION_NOT_FOUND",
                    dispatch.getId(), agentVersionId);
            return null;
        }
        if (!Objects.equals(version.getTenantId(), dispatch.getTenantId())) {
            log.warn("debug log role code fallback dispatchId={} agentVersionId={} "
                            + "versionTenantId={} reason=ROLE_CODE_TENANT_MISMATCH",
                    dispatch.getId(), agentVersionId, version.getTenantId());
            return null;
        }
        if (version.getRoleCode() == null || version.getRoleCode().isBlank()) {
            log.warn("debug log role code fallback dispatchId={} agentVersionId={} "
                            + "reason=ROLE_CODE_BLANK",
                    dispatch.getId(), agentVersionId);
            return null;
        }
        return version.getRoleCode();
    }

    /**
     * Normalize roleCode to {@code [A-Za-z0-9_-]}: replace illegal characters with '-', truncate by
     * code point to {@value #MAX_ROLE_CODE_RUNES}, empty fallback {@code agent-{agentId}} (protocol
     * contract).
     *
     * <p>The counterpart implementation is runtime's {@code runtime/roundlog/naming.go}
     * (SanitizeRoleCode): same character set and 64-rune cap, used for runtime local file names and
     * relay keys. Three known divergences (design doc §5.3):
     * <ul>
     *   <li>Empty fallback: server {@code agent-{agentId}} (objectKey is authoritatively generated
     *       server-side and must be self-explanatory), runtime {@code agent} (agentId goes in a
     *       separate segment via LogFileName, avoiding agent-77-77 duplication).</li>
     *   <li>Whitespace detection: Java {@code strip()}/{@code isBlank()} is based on
     *       {@code Character.isWhitespace}; NBSP(U+00A0) is not whitespace so it becomes '-';
     *       Go {@code strings.TrimSpace} is based on {@code unicode.IsSpace}, so NBSP is trimmed.</li>
     *   <li>Astral granularity: Java produces two '-' per UTF-16 unit (emoji), Go produces one per
     *       rune. The UTF-16 behavior is deliberately kept here — objectKey only requires
     *       character-set normalization, double dashes are harmless, and changing it would mismatch
     *       registered keys against historical objects.</li>
     * </ul>
     */
    static String sanitizeRoleCode(String roleCode, long agentId) {
        if (roleCode == null || roleCode.isBlank()) {
            return "agent-" + agentId;
        }
        String stripped = roleCode.strip();
        StringBuilder sb = new StringBuilder(Math.min(stripped.length(), MAX_ROLE_CODE_RUNES));
        int kept = 0;
        for (int i = 0; i < stripped.length() && kept < MAX_ROLE_CODE_RUNES; ) {
            int codePoint = stripped.codePointAt(i);
            int charCount = Character.charCount(codePoint);
            i += charCount;
            kept++;
            if (isKeySafe(codePoint)) {
                sb.appendCodePoint(codePoint);
            } else {
                sb.append("-".repeat(charCount));
            }
        }
        return sb.toString();
    }

    private static boolean isKeySafe(int codePoint) {
        return (codePoint >= 'A' && codePoint <= 'Z') || (codePoint >= 'a' && codePoint <= 'z')
                || (codePoint >= '0' && codePoint <= '9') || codePoint == '_' || codePoint == '-';
    }
}
