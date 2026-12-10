package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.access.*;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.common.error.*;
import com.aliyun.autowonder.common.result.Result;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@RestController
@RequestMapping("/api/dispatches/{dispatchId}/guidance")
@RequireWorkspaceAccess(value=WorkspaceAccessLevel.READ_ONLY, action="View dispatch steering", actionKey="access.action.view_dispatch_guidance")
public class DispatchGuidanceController {
    private final DispatchGuidanceService service;
    public DispatchGuidanceController(DispatchGuidanceService service) { this.service=service; }
    @GetMapping
    public Result<List<Map<String,Object>>> list(@PathVariable long dispatchId) {
        return Result.ok(service.list(workspace(),dispatchId));
    }
    public record Input(String content,String requestKey) {}
    @PostMapping
    @RequireWorkspaceAccess(value=WorkspaceAccessLevel.READ_WRITE, action="Steer dispatch", actionKey="access.action.steer_dispatch")
    public Result<List<Map<String,Object>>> create(@PathVariable long dispatchId,@RequestBody Input input) {
        Long user=AutoWonderContext.get().getUserId();
        if(user==null) throw new BizException(ErrorCode.UNAUTHORIZED);
        return Result.ok(service.create(workspace(),dispatchId,user,input.content(),input.requestKey()));
    }
    private long workspace() {
        Long id=AutoWonderContext.get().getCurrentWorkspaceId();
        if(id==null) throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        return id;
    }
}
