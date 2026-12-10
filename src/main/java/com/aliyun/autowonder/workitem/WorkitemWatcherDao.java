package com.aliyun.autowonder.workitem;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;

/**
 * DAO for human watch relationships on work items. Watch/unwatch must be idempotent:
 * repeated watching adds no row, and unwatching a non-existent watch returns 0.
 */
@Mapper
public interface WorkitemWatcherDao {

    /** Idempotently insert a watch relationship: no change if it already exists. */
    void insertIgnore(WorkitemWatcherDO watcher);

    /** Idempotently delete a watch relationship; returns affected rows (0 means not watching). */
    int delete(@Param("tenantId") Long tenantId,
               @Param("workitemId") Long workitemId,
               @Param("userId") Long userId);

    /** List all watchers of a work item, ordered by watch time ascending. */
    List<WorkitemWatcherDO> listByWorkitem(@Param("tenantId") Long tenantId,
                                           @Param("workitemId") Long workitemId);

    /** Look up one user's watch relationship for a work item; null when not watching. */
    WorkitemWatcherDO find(@Param("tenantId") Long tenantId,
                           @Param("workitemId") Long workitemId,
                           @Param("userId") Long userId);

    /** List all work items a user watches in the workspace, for one-shot watch-state backfill on the list page. */
    List<WorkitemWatcherDO> listByUser(@Param("tenantId") Long tenantId,
                                       @Param("userId") Long userId);
}
