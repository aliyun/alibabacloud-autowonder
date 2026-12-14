package com.aliyun.autowonder.spacedashboard;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.math.BigDecimal;
import java.util.Date;
import java.util.List;

/**
 * Cross-workspace aggregation queries for the workspace dashboard. All queries count only within the set of
 * workspaces visible to the caller; the scope is resolved by {@link SpaceDashboardService#overview} and passed in
 * as {@code workspaceIds} — the frontend cannot specify this set.
 */
@Mapper
public interface SpaceDashboardDao {

    /**
     * Workspaces the caller may count: not disabled ({@code status = 0}), not deleted ({@code is_deleted = 0}),
     * and the caller is a platform admin, the workspace owner, or holds the ADMIN role
     * ({@code workspace_role.access_level}; the migrated {@code org_member.access_level} field is not read).
     */
    List<ScopedWorkspace> listScopedWorkspaces(@Param("userId") long userId,
                                               @Param("systemAdmin") boolean systemAdmin);

    /** Number of standard digital workers ({@code kind = 'STANDARD'}, excluding platform built-in workers), grouped by workspace. */
    List<WorkspaceCount> countAgents(@Param("workspaceIds") List<Long> workspaceIds);

    /** Number of squads not disbanded ({@code status = 0}), grouped by workspace. */
    List<WorkspaceCount> countSquads(@Param("workspaceIds") List<Long> workspaceIds);

    /** Number of people among active members, deduplicated across workspaces by user_id. */
    long countDistinctHumans(@Param("workspaceIds") List<Long> workspaceIds);

    /** Number of work items created within [start, end) (including canceled and completed ones), grouped by workspace. */
    List<WorkspaceCount> countCreatedWorkitems(@Param("workspaceIds") List<Long> workspaceIds,
                                               @Param("start") Date start,
                                               @Param("end") Date end,
                                               @Param("workTypes") List<String> workTypes);

    /**
     * Number of work items completed within the range: currently at a DONE-category status node, and the latest
     * STATUS_CHANGE event entering a DONE node falls within [start, end); grouped by workspace.
     */
    List<WorkspaceCount> countCompletedWorkitems(@Param("workspaceIds") List<Long> workspaceIds,
                                                 @Param("start") Date start,
                                                 @Param("end") Date end,
                                                 @Param("workTypes") List<String> workTypes);

    /** Number of work items created within the range and still open (INIT / IN_PROGRESS), grouped by workspace. */
    List<WorkspaceCount> countInProgressWorkitems(@Param("workspaceIds") List<Long> workspaceIds,
                                                  @Param("start") Date start,
                                                  @Param("end") Date end,
                                                  @Param("workTypes") List<String> workTypes);

    /** Total credits from the two usage sources — dispatches and conversations — within the range (NULL counts as 0), grouped by workspace. */
    List<WorkspaceCredits> sumCredits(@Param("workspaceIds") List<Long> workspaceIds,
                                      @Param("start") Date start,
                                      @Param("end") Date end);
}
