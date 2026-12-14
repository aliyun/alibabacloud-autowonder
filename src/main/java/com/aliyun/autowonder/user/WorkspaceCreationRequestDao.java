package com.aliyun.autowonder.user;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface WorkspaceCreationRequestDao {

    /** A concurrent first write that collides with the unique key throws DuplicateKeyException; the caller handles it idempotently. */
    int insertPending(@Param("userId") Long userId);

    WorkspaceCreationRequestDO findPendingByUser(@Param("userId") Long userId);

    /** Fulfills the pending request: only records still pending (pending_marker = 1) are updated. */
    int fulfillPendingByUser(@Param("userId") Long userId);
}
