package com.aliyun.autowonder.insights;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/insights/member-delivery")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "view Workspace work item delivery statistics", actionKey = "access.action.view_project_member_delivery_statistics")
public class MemberDeliveryController {
    private final MemberDeliveryService service;
    public MemberDeliveryController(MemberDeliveryService service) { this.service = service; }
    /** work_type only narrows the summary statistics; the members details always return all types, and the table scope is locked at the API layer. */
    @GetMapping
    public Result<MemberDeliveryService.Report> get(@RequestParam(value="start_date", required=false) String start,
                                                    @RequestParam(value="end_date", required=false) String end,
                                                    @RequestParam(value="work_type", required=false) String workType) {
        Long workspace = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspace == null) throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        return Result.ok(service.get(workspace, start, end, workType));
    }
}
