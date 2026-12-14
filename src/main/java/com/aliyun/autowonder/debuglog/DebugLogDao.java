package com.aliyun.autowonder.debuglog;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

@Mapper
public interface DebugLogDao {

    void insert(DebugLogDO row);

    /** uk_dispatch guarantees at most one row; the read side of issuance idempotency and insert-or-update. */
    DebugLogDO findByDispatchId(@Param("dispatchId") Long dispatchId);

    /** Repeated issuance refreshes the request snapshot and resets to PENDING; rows already UPLOADED are unaffected. */
    int updateOnIssue(@Param("id") Long id, @Param("runNo") Integer runNo,
                      @Param("objectKey") String objectKey, @Param("sizeBytes") Long sizeBytes,
                      @Param("sha256") String sha256, @Param("truncated") Boolean truncated,
                      @Param("dispatchStatus") String dispatchStatus);

    /**
     * Finalization for TASK_RESULT reports / relay registration; null fields keep existing values
     * (except error_message, which is always overwritten — UPLOADED rows may carry a finalization
     * note, per the protocol contract). UPLOADED is a terminal monotonic guard: when an UPLOADED row
     * is hit, rows==0, meaning the duplicate delivery has already converged; callers treat this as a
     * non-error (FAILED→UPLOADED late uploads are still allowed).
     */
    int updateOnResult(@Param("id") Long id, @Param("status") String status,
                       @Param("uploadChannel") String uploadChannel,
                       @Param("sizeBytes") Long sizeBytes, @Param("sha256") String sha256,
                       @Param("truncated") Boolean truncated,
                       @Param("dispatchStatus") String dispatchStatus,
                       @Param("errorMessage") String errorMessage);

    List<DebugLogDO> listForQuery(@Param("tenantId") Long tenantId,
                                  @Param("sourceType") String sourceType,
                                  @Param("sourceId") Long sourceId,
                                  @Param("agentId") Long agentId,
                                  @Param("since") Date since,
                                  @Param("limit") int limit,
                                  @Param("offset") int offset);

    /** Reconciliation scan: PENDING with gmt_modified earlier than the cutoff. */
    List<DebugLogDO> listPendingOlderThan(@Param("beforeEpochMillis") long beforeEpochMillis,
                                          @Param("limit") int limit);

    /** Reconciliation convergence; only rows still PENDING may be changed. */
    int markReconciled(@Param("id") Long id, @Param("status") String status,
                       @Param("errorMessage") String errorMessage);
}
