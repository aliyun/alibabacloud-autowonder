package com.aliyun.autowonder.workitem;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;

@Mapper
public interface WorkitemEventDao {
    List<com.aliyun.autowonder.workitem.dto.TimelineItemVO> listWindowKeys(
            @Param("tenantId") Long tenantId, @Param("workitemId") long workitemId,
            @Param("offset") long offset);
    void insert(WorkitemEventDO e);
    WorkitemEventDO findById(@Param("tenantId") Long tenantId, @Param("id") Long id);
    List<WorkitemEventDO> listByWorkitem(@Param("workitemId") Long workitemId);

    /** Batch-reads assignment events so the workbench list can compute each person's current-round wait start; id ascending makes it easy to pick the latest in memory. */
    List<WorkitemEventDO> listAssignEventsByWorkitemIds(@Param("tenantId") Long tenantId,
                                                        @Param("workitemIds") List<Long> workitemIds);
}
