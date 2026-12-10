package com.aliyun.autowonder.workitem.duplicate;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

@Mapper
public interface WorkitemDuplicateCheckDao {
    int insert(WorkitemDuplicateCheckDO row);

    WorkitemDuplicateCheckDO findById(@Param("tenantId") long tenantId, @Param("id") long id);

    /** Background task scans fetch rows by id; the row carries tenant_id, so no extra tenant condition is applied. */
    WorkitemDuplicateCheckDO findByIdGlobal(@Param("id") long id);

    /** Latest record for the same operator, form session and title fingerprint, used for request deduplication. */
    WorkitemDuplicateCheckDO findLive(@Param("tenantId") long tenantId,
            @Param("operatorId") long operatorId,
            @Param("formRequestId") String formRequestId,
            @Param("titleFingerprint") String titleFingerprint);

    long countActiveByTenant(@Param("tenantId") long tenantId);

    /** Global in-flight task count; admission is checked inside the switch-row mutex to avoid concurrent overshoot of the limit. */
    long countActiveGlobal();

    /** Lock the global switch row and return enabled; null when the row is missing (equivalent to off). */
    Integer lockSwitchEnabled(@Param("switchKey") String switchKey);

    /** Pending tasks or tasks whose lease expired; continue after afterId, with a cross-round cursor so low ids do not hog the queue. */
    List<Long> listDueIds(@Param("afterId") long afterId, @Param("now") Date now,
            @Param("limit") int limit);

    List<Long> listExpiredIds(@Param("now") Date now, @Param("limit") int limit);

    /** CAS claim: only rows holding the current claim attempt that are PENDING or RUNNING with an expired lease can be claimed. */
    int claim(@Param("id") long id, @Param("expectedAttempt") int expectedAttempt,
            @Param("leaseUntil") Date leaseUntil, @Param("now") Date now);

    /** CAS persist the fixed snapshot; once a snapshot exists it cannot be replaced. */
    int saveSnapshot(@Param("id") long id, @Param("expectedAttempt") int expectedAttempt,
            @Param("candidateSnapshotJson") String candidateSnapshotJson,
            @Param("candidateTotal") int candidateTotal, @Param("now") Date now);

    /** Release the lease and wait for the next poll; still requires holding the current claim attempt. */
    int releaseLease(@Param("id") long id, @Param("expectedAttempt") int expectedAttempt);

    /** Terminal-state CAS: must hold the current claim attempt; SUCCEEDED additionally requires the overall deadline not passed. */
    int finish(@Param("id") long id, @Param("expectedAttempt") int expectedAttempt,
            @Param("status") String status, @Param("matchJson") String matchJson,
            @Param("error") String error, @Param("now") Date now);

    /** Timeout terminal state: only converges active rows past their deadline; does not require the caller to hold the claim attempt. */
    int expire(@Param("id") long id, @Param("error") String error, @Param("now") Date now);

    List<Long> listCancelPendingIds(@Param("limit") int limit);

    /** Conditionally claim a cancel-pending item once; the instance that gets 1 is responsible for best-effort cancellation. */
    int claimCancelPending(@Param("id") long id);

    int cancelActiveByWorkitem(@Param("tenantId") long tenantId,
            @Param("workitemId") long workitemId, @Param("operatorId") long operatorId);

    /** Title changed within the same form session: in-flight checks for the old title are voided. */
    int cancelActiveByForm(@Param("tenantId") long tenantId, @Param("operatorId") long operatorId,
            @Param("formRequestId") String formRequestId, @Param("exceptId") long exceptId);

    List<Long> listExpiredDraftIds(@Param("before") Date before, @Param("limit") int limit);

    int deleteByIds(@Param("ids") java.util.Collection<Long> ids);

    /** Check-session identification: a platform-internal conversation whose channel_conversation_id links to a task request_id in this workspace. */
    long countIntentConversations(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId);
}
