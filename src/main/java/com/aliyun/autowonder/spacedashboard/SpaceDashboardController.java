package com.aliyun.autowonder.spacedashboard;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;

/**
 * Workspace dashboard: one request returns the three sections — digital workers, workitem delivery and cost analysis. Read-only.
 * <p>
 * Deliberately not annotated with {@code @RequireWorkspaceAccess}: that aspect validates the current workspace bound
 * to the token, while this dashboard is independent of the current workspace (the caller may manage several workspaces
 * at once, and the current workspace may have just been disabled). Authorization is decided inside
 * {@link SpaceDashboardService} based on the set of manageable workspaces.
 */
@RestController
@RequestMapping("/api/space-dashboard")
public class SpaceDashboardController {

    private final SpaceDashboardService service;

    public SpaceDashboardController(SpaceDashboardService service) {
        this.service = service;
    }

    /**
     * The window parameters are required by contract, but when missing {@link #parseDate} uniformly rejects them as
     * {@code PARAM_INVALID}: leaving it to Spring's {@code MissingServletRequestParameterException} would fall into the
     * global unexpected path, returning 200/10000 and logging ERROR, which contradicts the implementation plan §2.2
     * rule "missing parameter → PARAM_INVALID".
     */
    @GetMapping("/overview")
    public Result<SpaceDashboardVO> overview(
            @RequestParam(value = "deliveryStart", required = false) String deliveryStart,
            @RequestParam(value = "deliveryEnd", required = false) String deliveryEnd,
            @RequestParam(value = "workTypes", required = false) String workTypes,
            @RequestParam(value = "costStart", required = false) String costStart,
            @RequestParam(value = "costEnd", required = false) String costEnd) {
        return Result.ok(service.overview(currentUserId(),
                parseDate(deliveryStart), parseDate(deliveryEnd), workTypes,
                parseDate(costStart), parseDate(costEnd)));
    }

    private static long currentUserId() {
        Long userId = AutoWonderContext.get().getUserId();
        if (userId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return userId;
    }

    private static LocalDate parseDate(String value) {
        if (value == null || value.isBlank()) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        try {
            return LocalDate.parse(value);
        } catch (RuntimeException malformed) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
    }
}
