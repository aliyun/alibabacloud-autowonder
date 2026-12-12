package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@RequestMapping("/api/integrations/wecom/bindings")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.ADMIN, action = "管理企业微信绑定", actionKey = "access.action.manage_wecom_bindings")
public class WeComBindingController {
    private final WeComBindingService service;
    public WeComBindingController(WeComBindingService service) { this.service = service; }
    @GetMapping
    public Result<List<WeComBinding>> list() { return Result.ok(service.list(tenant())); }
    @PostMapping
    public Result<WeComBinding> create(@RequestBody WeComBindingService.Request request) {
        return Result.ok(service.save(tenant(), AutoWonderContext.get().getUserId(), null, request));
    }
    @PutMapping("/{id}")
    public Result<WeComBinding> update(@PathVariable Long id, @RequestBody WeComBindingService.Request request) {
        return Result.ok(service.save(tenant(), AutoWonderContext.get().getUserId(), id, request));
    }
    @DeleteMapping("/{id}")
    public Result<Void> delete(@PathVariable Long id) { service.delete(tenant(), id); return Result.ok(null); }
    private Long tenant() { return AutoWonderContext.get().getCurrentWorkspaceId(); }
}
