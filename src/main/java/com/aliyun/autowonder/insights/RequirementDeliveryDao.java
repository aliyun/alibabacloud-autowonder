package com.aliyun.autowonder.insights;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

/**
 * Data fetching for requirement delivery metrics. The "Requirements delivered" tab in Insights has been taken offline
 * (work item #56970); kept for compatibility with the existing API. The SQL and mappings no longer evolve.
 */
@Deprecated
@Mapper
public interface RequirementDeliveryDao {

    /** REQs delivered within [start, end); completion time is the latest status event entering a DONE-category node. */
    List<RequirementDeliveryService.DeliveredRequirement> listDeliveredRequirements(
            @Param("tenantId") long tenantId, @Param("start") Date start, @Param("end") Date end);
}
