package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.workitem.dto.WorkitemVO;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/workitems/{id}/human-action")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "查看人工待办", actionKey = "access.action.view_human_action")
public class HumanActionController {
    private final HumanActionService service;
    public HumanActionController(HumanActionService service) {
        this.service = service;
    }

    @GetMapping
    public Result<HumanActionService.Action> get(@PathVariable("id") long id) {
        return Result.ok(service.get(id, workspaceId()));
    }

    @PostMapping("/continue")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "处理人工待办并继续", actionKey = "access.action.continue_human_action")
    public Result<WorkitemVO> complete(@PathVariable("id") long id,
            @RequestBody HumanActionService.ContinueRequest request) {
        return Result.ok(service.complete(id, workspaceId(), AutoWonderContext.get().getUserId(), request));
    }

    private long workspaceId() {
        Long id = AutoWonderContext.get().getCurrentWorkspaceId();
        if (id == null) throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        return id;
    }
}
