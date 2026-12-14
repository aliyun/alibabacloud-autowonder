package com.aliyun.autowonder.workspace.guide;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.workspace.guide.dto.SkipWorkspaceGuideRequest;
import com.aliyun.autowonder.workspace.guide.dto.UpdateWorkspaceGuideRequest;
import com.aliyun.autowonder.workspace.guide.dto.WorkspaceGuideVO;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * New-workspace initialization guide for the current workspace. Both the workspace and the user
 * come from the login context and are never accepted as request parameters, so another
 * workspace's guide cannot be read or advanced.
 */
@RestController
@RequestMapping("/api/workspace-guide")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY,
        action = "view workspace initialization guide", actionKey = "access.action.view_workspace_guide")
public class WorkspaceGuideController {

    private final WorkspaceGuideService guideService;

    public WorkspaceGuideController(WorkspaceGuideService guideService) {
        this.guideService = guideService;
    }

    @GetMapping
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY,
            action = "view workspace initialization guide", actionKey = "access.action.view_workspace_guide")
    public Result<WorkspaceGuideVO> get() {
        return Result.ok(guideService.get(currentWorkspaceId(), currentUserId()));
    }

    @PutMapping
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE,
            action = "update workspace initialization guide progress", actionKey = "access.action.update_workspace_guide")
    public Result<WorkspaceGuideVO> advance(@RequestBody UpdateWorkspaceGuideRequest req) {
        return Result.ok(guideService.advance(currentWorkspaceId(), currentUserId(), req));
    }

    @PostMapping("/skip")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE,
            action = "skip workspace initialization guide", actionKey = "access.action.skip_workspace_guide")
    public Result<WorkspaceGuideVO> skip(@RequestBody(required = false) SkipWorkspaceGuideRequest req) {
        return Result.ok(guideService.skip(currentWorkspaceId(), currentUserId(), req));
    }

    private long currentWorkspaceId() {
        Long workspaceId = AutoWonderContext.get().getCurrentWorkspaceId();
        if (workspaceId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return workspaceId;
    }

    private long currentUserId() {
        Long userId = AutoWonderContext.get().getUserId();
        if (userId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED);
        }
        return userId;
    }
}
