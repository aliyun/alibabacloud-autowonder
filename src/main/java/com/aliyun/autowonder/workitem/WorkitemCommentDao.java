package com.aliyun.autowonder.workitem;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Collection;
import java.util.List;

@Mapper
public interface WorkitemCommentDao {
    void insert(WorkitemCommentDO c);
    int updateExternalContent(@Param("tenantId") Long tenantId,
                              @Param("id") Long id,
                              @Param("authorRef") Long authorRef,
                              @Param("contentMd") String contentMd);
    WorkitemCommentDO findById(@Param("tenantId") Long tenantId, @Param("id") Long id);
    List<WorkitemCommentDO> listByWorkitem(@Param("tenantId") Long tenantId,
                                           @Param("workitemId") Long workitemId);
    /** Compatibility shim for tests/old binary callers; never performs an unscoped read. */
    @Deprecated
    default List<WorkitemCommentDO> listByWorkitem(Long workitemId) {
        throw new UnsupportedOperationException("workspace-scoped comment owner is required");
    }
    WorkitemCommentDO findBySourceAndId(@Param("tenantId") Long tenantId,
                                        @Param("sourceType") String sourceType,
                                        @Param("sourceId") Long sourceId,
                                        @Param("id") Long id);
    List<WorkitemCommentDO> listBySource(@Param("tenantId") Long tenantId,
                                         @Param("sourceType") String sourceType,
                                         @Param("sourceId") Long sourceId);
    /**
     * Time of the current user's latest comment under each given work item, grouped by work item
     * (work item #55705 "Commented by me" list backfill).
     * Counts only work item comments successfully submitted by real people on the platform;
     * agent-posted and externally synced comments are excluded.
     */
    List<WorkitemCommentDO> listMyLastCommentTimes(@Param("tenantId") Long tenantId,
                                                   @Param("workitemIds") Collection<Long> workitemIds,
                                                   @Param("authorRef") Long authorRef);
}
