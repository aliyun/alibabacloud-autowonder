package com.aliyun.autowonder.insights;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

@Mapper
public interface DeliveryOverviewDao {

    /** Work items created within [start, end) (all types). */
    List<DeliveryOverviewService.CreatedWorkitem> listCreatedWorkitems(
            @Param("tenantId") long tenantId, @Param("start") Date start, @Param("end") Date end);

    /** Total number of work items created within [start, end). */
    long countCreatedWorkitems(
            @Param("tenantId") long tenantId, @Param("start") Date start, @Param("end") Date end);

    /** Paged details of work items created within [start, end): creation time descending (newest first). */
    List<DeliveryOverviewService.CreatedWorkitemRow> listCreatedWorkitemsPage(
            @Param("tenantId") long tenantId, @Param("start") Date start, @Param("end") Date end,
            @Param("offset") long offset, @Param("limit") int limit);

    /** Number of work items delivered within [start, end); completion time is the latest status event entering a DONE-category node. */
    long countDeliveredWorkitems(
            @Param("tenantId") long tenantId, @Param("start") Date start, @Param("end") Date end);

    /** Actual completion-time rows under the same scope as the completion count; only the latest event entering DONE is taken per work item. */
    List<DeliveryOverviewService.DeliveredWorkitem> listDeliveredWorkitems(
            @Param("tenantId") long tenantId, @Param("start") Date start, @Param("end") Date end);

    /** Total number of the current user's pending work items (not completed/canceled and handled by the user). */
    long countPendingWorkitems(@Param("tenantId") long tenantId, @Param("currentUserId") long currentUserId);

    /** Paged pending work items of the current user: pending decision first, then priority ascending (0 is highest), update time descending. */
    List<DeliveryOverviewService.PendingWorkitemRow> listPendingWorkitems(
            @Param("tenantId") long tenantId, @Param("currentUserId") long currentUserId,
            @Param("offset") long offset, @Param("limit") int limit);
}
