package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerApi;
import com.aliyun.autowonder.listener.ListenerService;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/listeners")
@RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_ONLY, action = "查看监听记录",
        actionKey = "access.action.view_listener_runs")
public class ListenerRunController {
    private final ListenerService service;

    public ListenerRunController(ListenerService service) {
        this.service = service;
    }

    @PostMapping("/list_listener_runs")
    public Result<JSONObject> list(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "list_listener_runs", args);
    }

    @PostMapping("/get_listener_run")
    public Result<JSONObject> get(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "get_listener_run", args);
    }

    @PostMapping("/control_listener_run")
    @RequireWorkspaceAccess(value = WorkspaceAccessLevel.READ_WRITE, action = "控制监听实例",
            actionKey = "access.action.control_listener_run")
    public Result<JSONObject> control(@RequestBody JSONObject args) {
        return ListenerApi.rest(service, "control_listener_run", args);
    }
}
