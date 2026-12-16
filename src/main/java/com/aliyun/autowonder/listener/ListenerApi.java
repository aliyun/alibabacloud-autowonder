package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.dispatch.DispatchRecoveryService;
import com.aliyun.autowonder.json.JSONObject;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/** Shared wire boundary. Identity comes only from the authenticated HTTP/MCP context. */
public final class ListenerApi {
    private ListenerApi() {}

    public static Map<String, Object> recovery(DispatchRecoveryService recovery, ListenerService listeners,
                                               long workspace, long workitem) {
        var state = new LinkedHashMap<>(recovery.state(workspace, workitem));
        var refs = listeners.recovery(workspace, workitem);
        if (refs != null && !refs.isEmpty()) {
            state.put("listenerRunRefs", refs.get("listenerRunRefs"));
            state.put("registrationIssues", refs.get("registrationIssues"));
        }
        return state;
    }

    public static Result<JSONObject> rest(ListenerService service, String operation, JSONObject arguments) {
        var context = AutoWonderContext.get();
        if (context.getUserId() == null) throw new BizException(ErrorCode.UNAUTHORIZED);
        if (context.getCurrentWorkspaceId() == null) throw new BizException(ErrorCode.WORKSPACE_NOT_MEMBER);
        try {
            return Result.ok(invoke(service, context.getCurrentWorkspaceId(), context.getUserId(), operation, arguments));
        } catch (BizException error) {
            JSONObject details = errorData(error);
            if (details == null) throw error;
            return Result.failKeyed(error.getCode(), error.getMessageKey(), error.getMessageArgs(), error.getMessage(), details);
        }
    }

    public static JSONObject invoke(ListenerService service, long workspace, long actor, String operation, JSONObject args) {
        var allowed = switch (operation) {
            case "list_listener_context" -> Set.of();
            case "list_listener_templates" -> Set.of("limit","cursor");
            case "get_listener_template" -> Set.of("templateKey","templateVersion");
            case "register_listener_template" -> Set.of("templateKey","expectedVersion","idempotencyKey","definition","trialId");
            case "deploy_listener_template" -> Set.of("templateKey","templateVersion","idempotencyKey");
            case "preview_listener" -> Set.of("definition","templateKey","templateRef","parameters");
            case "preview_listener_binding" -> Set.of("binding");
            case "list_listener_runs" -> Set.of("scope", "workitemId", "state", "queryState", "handoffState",
                    "templateKey", "pendingAction", "limit", "cursor");
            case "get_listener_run" -> Set.of("listenerRunId");
            case "control_listener_run" -> Set.of("listenerRunId", "action", "expectedVersion",
                    "reason", "idempotencyKey", "confirmationRef");
            default -> throw new BizException(ErrorCode.NO_PERMISSION);
        };
        if (args == null || !allowed.containsAll(args.keySet())) throw ListenerService.error("INVALID_ARGUMENT", "arguments");
        return service.execute(workspace, actor, operation, args);
    }

    /** Only clients of the explicit listener contract receive these machine-readable hints. */
    public static JSONObject errorData(BizException error) {
        if (!"listener.error".equals(error.getMessageKey())) return null;
        Object[] args = error.getMessageArgs();
        String field = args.length > 0 && args[0] instanceof String value ? value : "arguments";
        boolean retryable = Set.of("BUSY", "TIMEOUT", "QUERY_FAILED", "NO_EXECUTOR", "INCOMPLETE").contains(error.getCode());
        String suggestion = retryable
                ? SystemMessages.render("listener.api.retry", null, "稍后重试同一请求。")
                : SystemMessages.render("listener.api.review", null, "请重新读取当前配置或状态，核对参数后再提交。");
        return new JSONObject().fluentPut("code", error.getCode()).fluentPut("field", field)
                .fluentPut("retryable", retryable).fluentPut("suggestion", suggestion);
    }
}
