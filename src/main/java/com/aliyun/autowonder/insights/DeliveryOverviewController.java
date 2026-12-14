package com.aliyun.autowonder.insights;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.PageResult;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.insights.dto.CreatedWorkitemVO;
import com.aliyun.autowonder.insights.dto.DeliveryOverviewVO;
import com.aliyun.autowonder.insights.dto.PendingWorkitemVO;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;

/**
 * Delivery overview: recent task statistics (new work items, delivery throughput), new-work-item details and the
 * current user's pending work items. Read-only.
 */
@RestController
@RequestMapping("/api/insights/delivery-overview")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "view delivery overview", actionKey = "access.action.view_delivery_overview")
public class DeliveryOverviewController {

    private final DeliveryOverviewService service;

    public DeliveryOverviewController(DeliveryOverviewService service) {
        this.service = service;
    }

    @GetMapping
    public Result<DeliveryOverviewVO> get(@RequestParam("start_date") String startDate,
                                          @RequestParam("end_date") String endDate) {
        return Result.ok(service.overview(currentWorkspaceId(), parseDate(startDate), parseDate(endDate)));
    }

    @GetMapping("/created")
    public Result<PageResult<CreatedWorkitemVO>> created(
            @RequestParam("start_date") String startDate,
            @RequestParam("end_date") String endDate,
            @RequestParam(value = "page", required = false) Integer page,
            @RequestParam(value = "size", required = false) Integer size) {
        return Result.ok(service.created(currentWorkspaceId(), parseDate(startDate), parseDate(endDate), page, size));
    }

    @GetMapping("/pending")
    public Result<PageResult<PendingWorkitemVO>> pending(
            @RequestParam(value = "page", required = false) Integer page,
            @RequestParam(value = "size", required = false) Integer size) {
        return Result.ok(service.pending(currentWorkspaceId(), currentUserId(), page, size));
    }

    private static long currentWorkspaceId() {
        Long workspaceId = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspaceId == null) {
            throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        }
        return workspaceId;
    }

    private static long currentUserId() {
        Long userId = AutoWonderContext.get().getUserId();
        if (userId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return userId;
    }

    private static LocalDate parseDate(String value) {
        try {
            return LocalDate.parse(value);
        } catch (RuntimeException malformed) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
    }
}
