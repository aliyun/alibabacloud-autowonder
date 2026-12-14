package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.sdlc.SdlcExecutionSnapshot;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.function.Supplier;

import static com.aliyun.autowonder.listener.ListenerRules.*;

/** Shared management API. Request scope and authorization are applied by the REST and MCP adapters. */
@Service
public class ListenerService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final ListenerGateway gateway;
    private final ListenerRuns runs;
    private final ListenerActions actions;

    public ListenerService(JdbcTemplate jdbc, org.springframework.transaction.PlatformTransactionManager manager, ListenerGateway gateway,
                           ListenerRuns runs, ListenerActions actions) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
        this.gateway = gateway;
        this.runs = runs;
        this.actions = actions;
    }

    public static BizException inactiveFlow() { return error("ENABLE_SDLC_FIRST", "sdlcId"); }

    static BizException error(String code, String field) {
        return BizException.keyed(code, "listener.error", new Object[]{field, code}, code + ":" + field, null);
    }

    static String digest(String value) {
        return SdlcExecutionSnapshot.sha256(value.getBytes(StandardCharsets.UTF_8));
    }

    boolean enabled() { return gateway.enabled(); }

    public boolean available(long workspaceId) {
        return gateway.enabled() && !gateway.sources(workspaceId).isEmpty();
    }

    public JSONObject execute(long workspace, long user, String op, JSONObject args) {
        try {
            return switch (op) {
                case "list_listener_sources" -> page(workspace, args, gateway.sources(workspace).stream()
                        .filter(s -> !args.containsKey("kind") || args.get("kind").equals(s.getJSONObject("sourceRef").get("kind")))
                        .map(source -> { var view = new JSONObject(source); view.remove("executorIds"); return view; }).toList());
                case "list_listener_templates" -> templates(workspace, args);
                case "get_listener_template" -> template(workspace, args);
                case "preview_listener" -> preview(workspace, args);
                case "list_listener_runs" -> runs.list(workspace, args);
                case "get_listener_run" -> runs.get(workspace, key(args,"listenerRunId"));
                case "register_listener_template", "control_listener_run" -> once(workspace, user, op,
                        args.getString("idempotencyKey"), args, JSONObject.class, () ->
                                op.equals("control_listener_run") ? runs.control(workspace, user, args) : register(workspace,user,args));
                default -> throw error("UNKNOWN_OPERATION", "operation");
            };
        } catch (ClassCastException | NullPointerException | IllegalArgumentException | java.time.DateTimeException malformed) {
            throw error("INVALID_ARGUMENT", "arguments");
        }
    }

    public <T> T once(long workspace, long user, String op, String key, JSONObject args, Class<T> type, Supplier<T> work) {
        require(key != null && !key.isBlank() && key.length() <= 160, "idempotencyKey");
        String hash = digest(JSON.toJSONString(new TreeMap<>(args)));
        return tx.execute(status -> {
            Object[] values = {workspace,user,op,key};
            jdbc.update("INSERT INTO listener_request(tenant_id,user_id,op,idem,digest) VALUES(?,?,?,?,?) "
                    + "ON DUPLICATE KEY UPDATE idem=idem",workspace,user,op,key,hash);
            String clause = " WHERE tenant_id=? AND user_id=? AND op=? AND idem=?";
            String prior = jdbc.queryForObject("SELECT digest,response_json FROM listener_request" + clause + " FOR UPDATE",
                    (rs,n) -> {
                        if (!hash.equals(rs.getString(1))) throw error("IDEMPOTENCY_CONFLICT","idempotencyKey");
                        return rs.getString(2);
                    },values);
            if (prior != null) return JSON.parseObject(prior,type);
            T result = work.get();
            jdbc.update("UPDATE listener_request SET response_json=?" + clause,JSON.toJSONString(result),workspace,user,op,key);
            return result;
        });
    }

    JSONObject template(long workspace, JSONObject ref) {
        var rows = jdbc.query("SELECT template_key,version,definition_json FROM listener_template "
                        + "WHERE tenant_id=? AND template_key=? AND version=?", ListenerService::templateRow,
                workspace,key(ref,"templateKey"),number(ref,"templateVersion",1,Integer.MAX_VALUE));
        if (rows.isEmpty()) throw error("TEMPLATE_NOT_FOUND","templateRef");
        return rows.getFirst();
    }

    private static JSONObject templateRow(java.sql.ResultSet rs, int n) throws java.sql.SQLException {
        return new JSONObject(Map.of("templateKey",rs.getString(1),"templateVersion",rs.getInt(2),
                "definition",JSON.parseObject(rs.getString(3))));
    }

    private JSONObject templates(long workspace, JSONObject args) {
        var rows = jdbc.query("SELECT template_key,version,definition_json FROM listener_template "
                + "WHERE tenant_id=? ORDER BY template_key,version DESC",ListenerService::templateRow,workspace);
        if (args.containsKey("mode")) rows.removeIf(r -> !Objects.equals(r.getJSONObject("definition").get("mode"),args.get("mode")));
        return page(workspace,args,rows);
    }

    static int limit(JSONObject args) {
        return args.containsKey("limit") ? number(args,"limit",1,100) : 20;
    }

    static String filterHash(long workspace, JSONObject args) {
        var filter = new TreeMap<>(args);
        filter.remove("cursor");
        filter.remove("limit");
        return digest(workspace + JSON.toJSONString(filter)).substring(0,20) + ".";
    }

    static JSONObject page(long workspace, JSONObject args, List<JSONObject> data) {
        String prefix = filterHash(workspace,args);
        String cursor = args.getString("cursor");
        require(cursor == null || cursor.startsWith(prefix),"cursor");
        int start = cursor == null ? 0 : Integer.parseInt(cursor.substring(prefix.length()));
        require(start >= 0 && start <= data.size(),"cursor");
        int end = Math.min(data.size(),start + limit(args));
        JSONObject page = new JSONObject(Map.of("items",data.subList(start,end)));
        if (end < data.size()) page.put("nextCursor",prefix + end);
        return page;
    }

    private JSONObject register(long workspace, long user, JSONObject args) {
        String key = key(args,"templateKey");
        int expected = number(args,"expectedVersion",0,Integer.MAX_VALUE-1);
        JSONObject def = args.getJSONObject("definition");
        definition(def,gateway.requireSource(workspace,def.getJSONObject("sourceRef")));
        require(def.toJSONString().length() <= 65536,"definition");
        runs.ensureQuota(workspace,key,def.getIntValue("maxConcurrency"));
        if (jdbc.update("UPDATE listener_quota SET latest=latest+1,max_concurrency=? "
                + "WHERE tenant_id=? AND template_key=? AND latest=?", def.getIntValue("maxConcurrency"),
                workspace,key,expected) != 1) throw error("VERSION_CONFLICT","expectedVersion");
        jdbc.update("INSERT INTO listener_template(tenant_id,template_key,version,definition_json,creator_id) "
                + "VALUES(?,?,?,?,?)",workspace,key,expected+1,def.toJSONString(),user);
        return new JSONObject(Map.of("templateKey",key,"templateVersion",expected+1));
    }

    private JSONObject preview(long workspace, JSONObject args) {
        require(args.containsKey("definition") != args.containsKey("templateRef"),"templateRef");
        var ref = args.getJSONObject("templateRef");
        JSONObject def = ref == null ? args.getJSONObject("definition") : template(workspace,ref).getJSONObject("definition");
        var source = def.getJSONObject("sourceRef");
        definition(def,gateway.requireSource(workspace,source));
        var params = args.getJSONObject("parameters");
        parameters(def,params);
        var at = args.containsKey("registeredAt") ? Instant.parse(args.getString("registeredAt")) : Instant.now();
        JSONObject binding = args.getJSONObject("binding");
        if (binding != null) routes(binding,def,"wait".equals(def.get("mode")));
        JSONObject sample;
        if ("sample".equals(args.get("mode"))) {
            sample = args.getJSONObject("sample");
            require(sample != null && sample.toJSONString().length() <= 262144,"sample");
            if (sample.containsKey("errorCode")) return previewError("TIMEOUT".equals(sample.get("errorCode")) ? "TIMEOUT" : "QUERY_FAILED");
        } else {
            require("live_readonly".equals(args.get("mode")) && !args.containsKey("sample"),"mode");
            String template = ref != null ? key(ref,"templateKey") : key(args,"templateKey");
            var ticket = runs.previewSlot(workspace,template,def.getIntValue("maxConcurrency"));
            if (ticket == null) return previewError("BUSY");
            try {
                var result = gateway.query(workspace,source,params,at);
                if (result.error() != null) return previewError(result.error());
                sample = result.data();
            } finally {
                runs.releasePreview(ticket);
            }
        }
        try {
            var result = ListenerEvaluation.evaluate(def,sample,at,Set.of(),true);
            var preview = new JSONObject(Map.of("complete",true,"events",result.events(),"excluded",result.excluded(),
                    "observedAt",Instant.now().toString()));
            if (binding!=null) {
                var actions=binding.getJSONObject("onEvent");
                preview.put("actions",result.events().stream().map(e->e.getString("key")).distinct()
                        .map(k->Map.of("event",k,"action",actions.getJSONObject(k).getString("action"))).toList());
            }
            return preview;
        } catch (RuntimeException malformed) {
            return previewError("INVALID_RESULT");
        }
    }

    private static JSONObject previewError(String code) {
        return new JSONObject(Map.of("complete",false,"errorCode",code,"events",List.of(),"excluded",List.of()));
    }

    public void validateStep(long workspace, JSONObject gate, String kind, Integer timeoutSeconds) {
        try {
            var decls = declarations(gate);
            boolean wait = "active_listener".equals(kind);
            if (wait) {
                require(!gate.containsKey("listenerBindings") && timeoutSeconds != null && timeoutSeconds>0, "timeoutSeconds");
                validateBinding(workspace,gate.getJSONObject("listenerConfig"),null,true);
                return;
            }
            require(!gate.containsKey("listenerConfig"),"listenerConfig");
            var bindings = gate.getJSONArray("listenerBindings");
            if (bindings == null) return;
            Set<String> keys = new HashSet<>();
            for (int i=0; i<bindings.size(); i++) {
                var binding = bindings.getJSONObject(i);
                require(keys.add(key(binding,"bindingKey")),"bindingKey");
                String name = key(binding.getJSONObject("targets"),"key");
                validateBinding(workspace,binding,decls.get(name),false);
            }
        } catch (ClassCastException | NullPointerException | IllegalArgumentException malformed) {
            throw error("INVALID_ARGUMENT", "listenerBindings");
        }
    }

    private void validateBinding(long workspace, JSONObject binding, JSONObject decl, boolean wait) {
        JSONObject def = template(workspace,binding.getJSONObject("templateRef")).getJSONObject("definition");
        definition(def,gateway.requireSource(workspace,def.getJSONObject("sourceRef")));
        binding(binding,def,decl,wait);
        var routes = binding.getJSONObject("onEvent");
        for (String event : routes.keySet()) {
            var route = routes.getJSONObject(event);
            if ("handoff".equals(route.get("action"))) actions.target(workspace,route);
        }
    }

    public JSONObject recovery(long workspaceId, long workitemId) {
        if (!enabled()) return new JSONObject();
        return runs.recovery(workspaceId,workitemId);
    }
}
