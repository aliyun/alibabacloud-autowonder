package com.aliyun.autowonder.workspace.guide;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface WorkspaceGuideProgressDao {

    /** Workspace creation registration: the unique key keeps repeated creation events to a single record; duplicate registration does not error. */
    int insertIfAbsent(WorkspaceGuideProgressDO row);

    /** Only reads the current user's record in the current workspace; no match means not eligible. */
    WorkspaceGuideProgressDO findByWorkspaceAndUser(@Param("workspaceId") Long workspaceId,
                                                    @Param("userId") Long userId);

    /** Version guard: when a concurrent tab or a late response writes 0 rows, the caller turns it into a version conflict. */
    int updateProgress(@Param("id") Long id,
                       @Param("expectedVersion") Integer expectedVersion,
                       @Param("status") String status,
                       @Param("stage") Integer stage,
                       @Param("substep") Integer substep,
                       @Param("conversationId") Long conversationId,
                       @Param("clientMessageId") String clientMessageId,
                       @Param("modifierId") Long modifierId);
}
