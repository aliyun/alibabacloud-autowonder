package com.aliyun.autowonder.skill;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerApi;
import com.aliyun.autowonder.listener.ListenerService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/listeners")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "查看监听器模板",
        actionKey = "access.action.view_listener_templates")
public class ListenerTemplateController {
    private final ListenerService service;

    public ListenerTemplateController(ListenerService service) {
        this.service = service;
    }

    @GetMapping("/capabilities")
    public Result<JSONObject> capabilities() {
        return Result.ok(new JSONObject().fluentPut("available",
                service.available(AutoWonderContext.get().getCurrentWorkspaceId())));
    }

    @PostMapping("/list_listener_sources")
    public Result<JSONObject> sources(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "list_listener_sources", args);
    }

    @PostMapping("/list_listener_templates")
    public Result<JSONObject> list(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "list_listener_templates", args);
    }

    @PostMapping("/get_listener_template")
    public Result<JSONObject> get(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "get_listener_template", args);
    }

    @PostMapping("/register_listener_template")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "保存监听器模板",
            actionKey = "access.action.register_listener_template")
    public Result<JSONObject> register(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "register_listener_template", args);
    }

    @PostMapping("/preview_listener")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "试运行监听器",
            actionKey = "access.action.preview_listener")
    public Result<JSONObject> preview(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "preview_listener", args);
    }
}
