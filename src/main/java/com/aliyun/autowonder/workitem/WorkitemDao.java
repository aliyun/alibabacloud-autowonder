package com.aliyun.autowonder.workitem;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Collection;
import java.util.Date;
import java.util.List;

@Mapper
public interface WorkitemDao {
    List<WorkitemDO> listByIds(@Param("tenantId") Long tenantId, @Param("ids") Collection<Long> ids);
    List<Long> listPendingHumanRequestWorkitemIds(@Param("tenantId") Long tenantId, @Param("ids") Collection<Long> ids);
    List<Long> listHumanRequestActors(@Param("tenantId") Long tenantId, @Param("workitemId") Long workitemId);
    void insert(WorkitemDO w);
    WorkitemDO findById(@Param("id") Long id);
    /**
     * Dedicated to cross-workspace ownership resolution: returns only tenant_id, and is explicitly
     * registered in {@code TenantInterceptor.CROSS_TENANT_STATEMENTS} with no tenant rewriting.
     */
    Long findTenantIdById(@Param("id") Long id);
    WorkitemDO findByIdForUpdate(@Param("id") Long id, @Param("tenantId") Long tenantId);
    List<WorkitemDO> listByOrigin(@Param("tenantId") Long tenantId,
                                  @Param("originType") String originType,
                                  @Param("originId") Long originId);
    List<WorkitemDO> list(@Param("tenantId") Long tenantId,
            @Param("workType") String workType,
            @Param("statusNodeId") Long statusNodeId,
            @Param("statusCategory") String statusCategory,
            @Param("assigneeType") String assigneeType,
            @Param("assigneeRef") Long assigneeRef,
            @Param("pendingDecisionOnly") boolean pendingDecisionOnly,
            @Param("mineScope") String mineScope,
            @Param("currentUserId") Long currentUserId,
            @Param("keyword") String keyword, @Param("keywordId") Long keywordId,
            @Param("tag") String tag,
            @Param("scheduledStart") String scheduledStart,
            @Param("createdFrom") Date createdFrom, @Param("createdTo") Date createdTo,
            @Param("creatorIds") List<Long> creatorIds,
            @Param("tagConditions") List<WorkitemTagCondition> tagConditions,
            @Param("squadIds") List<Long> squadIds,
            @Param("unassignedSquad") boolean unassignedSquad,
            @Param("offset") int offset, @Param("limit") int limit);
    long count(@Param("tenantId") Long tenantId,
            @Param("workType") String workType,
            @Param("statusNodeId") Long statusNodeId,
            @Param("statusCategory") String statusCategory,
            @Param("assigneeType") String assigneeType,
            @Param("assigneeRef") Long assigneeRef,
            @Param("pendingDecisionOnly") boolean pendingDecisionOnly,
            @Param("mineScope") String mineScope,
            @Param("currentUserId") Long currentUserId,
            @Param("keyword") String keyword, @Param("keywordId") Long keywordId,
            @Param("tag") String tag,
            @Param("scheduledStart") String scheduledStart,
            @Param("createdFrom") Date createdFrom, @Param("createdTo") Date createdTo,
            @Param("creatorIds") List<Long> creatorIds,
            @Param("tagConditions") List<WorkitemTagCondition> tagConditions,
            @Param("squadIds") List<Long> squadIds,
            @Param("unassignedSquad") boolean unassignedSquad);

    /**
     * Workbench extended query: adds multi-category, multi-relation union and last-update sorting
     * on top of the original list conditions.
     * When the three new parameters are absent it is equivalent to the original query;
     * list and count must use the same set of conditions.
     */
    List<WorkitemDO> listExtended(@Param("tenantId") Long tenantId,
            @Param("workType") String workType,
            @Param("statusNodeId") Long statusNodeId,
            @Param("statusCategory") String statusCategory,
            @Param("statusCategories") List<String> statusCategories,
            @Param("assigneeType") String assigneeType,
            @Param("assigneeRef") Long assigneeRef,
            @Param("pendingDecisionOnly") boolean pendingDecisionOnly,
            @Param("mineScope") String mineScope,
            @Param("mineScopes") List<String> mineScopes,
            @Param("currentUserId") Long currentUserId,
            @Param("keyword") String keyword, @Param("keywordId") Long keywordId,
            @Param("tag") String tag,
            @Param("scheduledStart") String scheduledStart,
            @Param("createdFrom") Date createdFrom, @Param("createdTo") Date createdTo,
            @Param("creatorIds") List<Long> creatorIds,
            @Param("tagConditions") List<WorkitemTagCondition> tagConditions,
            @Param("squadIds") List<Long> squadIds,
            @Param("unassignedSquad") boolean unassignedSquad,
            @Param("sortBy") String sortBy,
            @Param("offset") int offset, @Param("limit") int limit);

    long countExtended(@Param("tenantId") Long tenantId,
            @Param("workType") String workType,
            @Param("statusNodeId") Long statusNodeId,
            @Param("statusCategory") String statusCategory,
            @Param("statusCategories") List<String> statusCategories,
            @Param("assigneeType") String assigneeType,
            @Param("assigneeRef") Long assigneeRef,
            @Param("pendingDecisionOnly") boolean pendingDecisionOnly,
            @Param("mineScope") String mineScope,
            @Param("mineScopes") List<String> mineScopes,
            @Param("currentUserId") Long currentUserId,
            @Param("keyword") String keyword, @Param("keywordId") Long keywordId,
            @Param("tag") String tag,
            @Param("scheduledStart") String scheduledStart,
            @Param("createdFrom") Date createdFrom, @Param("createdTo") Date createdTo,
            @Param("creatorIds") List<Long> creatorIds,
            @Param("tagConditions") List<WorkitemTagCondition> tagConditions,
            @Param("squadIds") List<Long> squadIds,
            @Param("unassignedSquad") boolean unassignedSquad,
            @Param("sortBy") String sortBy);
    int updateContent(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("title") String title, @Param("contentMd") String contentMd,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateExternalContent(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("title") String title, @Param("contentMd") String contentMd,
            @Param("priority") Integer priority,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int softDelete(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    WorkitemDO findByIdIncludingDeleted(@Param("id") Long id);
    List<WorkitemDO> listRecycled(@Param("tenantId") Long tenantId,
            @Param("workType") String workType,
            @Param("assigneeType") String assigneeType,
            @Param("assigneeRef") Long assigneeRef,
            @Param("keyword") String keyword, @Param("keywordId") Long keywordId,
            @Param("offset") int offset, @Param("limit") int limit);
    long countRecycled(@Param("tenantId") Long tenantId,
            @Param("workType") String workType,
            @Param("assigneeType") String assigneeType,
            @Param("assigneeRef") Long assigneeRef,
            @Param("keyword") String keyword, @Param("keywordId") Long keywordId);
    int restore(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateStatus(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("statusNodeId") Long statusNodeId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateTemplateAndStatus(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("templateId") Long templateId, @Param("statusNodeId") Long statusNodeId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateAssignee(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("assigneeType") String assigneeType, @Param("assigneeRef") Long assigneeRef,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateAssignOperator(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("assignOperatorId") Long assignOperatorId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int countBySdlcId(@Param("sdlcId") Long sdlcId);
    List<Long> listIdsBySdlcId(@Param("sdlcId") Long sdlcId, @Param("limit") int limit);

    int countActiveByAssignee(@Param("assigneeType") String assigneeType,
                              @Param("assigneeRef") Long assigneeRef);
    int updateCurrentStep(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("currentStepId") Long currentStepId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateSdlcAndStep(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("sdlcId") Long sdlcId, @Param("currentStepId") Long currentStepId,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);

    /** Due agent-assigned workitems whose scheduled_start_at has arrived, oldest first. */
    List<WorkitemDO> findScheduledDue(@Param("now") Date now, @Param("limit") int limit);
    /** CAS-clear a due scheduled_start_at; rows already cleared or updated return 0. */
    int clearScheduledStartAt(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("version") Integer version);
    /** CAS-clear a scheduled_start_at that actually fired, stamping scheduled_start_triggered_at. */
    int fireScheduledStartAt(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("version") Integer version);
    int updateScheduledStartAt(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("scheduledStartAt") Date scheduledStartAt,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);
    int updateTags(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("tags") String tagsJson,
            @Param("version") Integer version, @Param("modifierId") Long modifierId);

    /** Tags used by non-deleted work items, ordered by usage count descending then name ascending, at most limit entries. */
    List<String> listTagOptions(@Param("tenantId") Long tenantId, @Param("limit") int limit);

    /** Fetches a work item by share token (tokens are globally unique; soft-deleted work items are invisible, so external links stop working). */
    WorkitemDO findByExternalShareToken(@Param("externalShareToken") String externalShareToken);

    /** Writes only when the token is absent (the loser of a concurrent first-write race gets 0 rows and must re-read the winner's token). */
    int updateExternalShareTokenIfAbsent(@Param("id") Long id, @Param("tenantId") Long tenantId,
            @Param("externalShareToken") String externalShareToken);

    /**
     * Candidate pre-filter for same-name detection: title containment matching fetches a superset,
     * avoiding missed matches caused by database collations being case/accent-insensitive and by
     * differences between SQL TRIM and Java whitespace semantics; exact comparison is done
     * in memory by {@code WorkitemDuplicateService}.
     */
    List<WorkitemDO> listByExactTitleCandidate(@Param("tenantId") long tenantId,
            @Param("title") String title, @Param("excludeId") Long excludeId,
            @Param("limit") int limit);

    /**
     * The single candidate read for same-intent detection: one SQL projecting only id/title,
     * streamed in id ascending order.
     * No paging, no truncation; the caller accumulates a bounded size within the same result set
     * and stops consuming immediately once the limit is exceeded.
     */
    void streamIntentCandidates(@Param("tenantId") long tenantId, @Param("since") Date since,
            @Param("through") Date through, @Param("excludeId") Long excludeId,
            org.apache.ibatis.session.ResultHandler<WorkitemDO> handler);

    /** Lightweight projection for display/notifications: excludes body, comments and attachments. */
    List<WorkitemDO> listSummaryByIds(@Param("tenantId") Long tenantId,
            @Param("ids") Collection<Long> ids);
}
