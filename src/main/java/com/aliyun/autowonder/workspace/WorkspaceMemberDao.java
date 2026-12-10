package com.aliyun.autowonder.workspace;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.List;

@Mapper
public interface WorkspaceMemberDao {
    void insert(WorkspaceMemberDO member);
    void insertOrActivate(WorkspaceMemberDO member);
    WorkspaceMemberDO findByWorkspaceAndUser(@Param("tenantId") Long tenantId, @Param("userId") Long userId);
    WorkspaceMemberDO findByWorkspaceAndUserForUpdate(@Param("tenantId") Long tenantId,
                                          @Param("userId") Long userId);
    List<WorkspaceMemberDO> listByTenant(@Param("tenantId") Long tenantId);
    long countActiveByTenant(@Param("tenantId") Long tenantId);
    List<WorkspaceMemberDO> listActivePage(@Param("tenantId") Long tenantId,
                                          @Param("limit") int limit, @Param("offset") long offset,
                                          @Param("after") WorkspaceMemberDO after);
    int updateRole(@Param("tenantId") Long tenantId, @Param("userId") Long userId,
                   @Param("roleId") Long roleId, @Param("modifierId") Long modifierId);
    int updateIdentityTags(@Param("tenantId") Long tenantId, @Param("userId") Long userId,
                           @Param("identityTags") String identityTags,
                           @Param("modifierId") Long modifierId);
    int softDelete(@Param("tenantId") Long tenantId, @Param("userId") Long userId,
                   @Param("modifierId") Long modifierId);

    /**
     * Soft-deletes all of the user's active memberships (called on logical user deletion to
     * avoid ghost members/admins on the workspace side). Idempotent: the is_deleted = 0 guard
     * makes repeated calls a no-op.
     */
    int softDeleteAllByUser(@Param("userId") Long userId, @Param("modifierId") Long modifierId);

    /**
     * The earliest-joined active workspace of the user (first row by joined_at ascending), used
     * as the workspace attribution for platform-level events (audit, notifications); returns
     * null when there is no active membership.
     */
    Long findEarliestActiveWorkspaceId(@Param("userId") Long userId);

    boolean isSoleAdminOfAnyWorkspace(@Param("userId") Long userId);
}
