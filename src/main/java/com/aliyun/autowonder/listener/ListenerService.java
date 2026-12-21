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
    private static final com.fasterxml.jackson.databind.ObjectMapper SORTED =
            new com.fasterxml.jackson.databind.ObjectMapper()
                    .enable(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);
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
        return gateway.enabled();
    }

    public JSONObject execute(long workspace, long user, String op, JSONObject args) {
        try {
            return switch (op) {
                case "list_listener_context" -> new JSONObject(Map.of("items",CONTEXT.stream()
                        .map(k -> Map.of("key",k,"type","workitemId".equals(k)?"string":"datetime")).toList()));
                case "preview_listener_binding" -> validateBinding(workspace,args.getJSONObject("binding"));
                case "list_listener_templates" -> templates(workspace, args);
                case "get_listener_template" -> readiness(template(workspace, args),gateway.ready(workspace));
                case "preview_listener" -> preview(workspace, user, args);
                case "list_listener_runs" -> runs.list(workspace, args);
                case "get_listener_run" -> runs.get(workspace, key(args,"listenerRunId"));
                case "register_listener_template", "deploy_listener_template", "control_listener_run" ->
                        once(workspace,user,op,args.getString("idempotencyKey"),args,JSONObject.class,() -> switch (op) {
                            case "control_listener_run" -> runs.control(workspace,user,args);
                            case "deploy_listener_template" -> deploy(workspace,args);
                            default -> register(workspace,user,args);
                        });
                default -> throw error("UNKNOWN_OPERATION", "operation");
            };
        } catch (ClassCastException | NullPointerException | IllegalArgumentException | java.time.DateTimeException malformed) {
            throw error("INVALID_ARGUMENT", "arguments");
        }
    }

    public <T> T once(long workspace, long user, String op, String key, JSONObject args, Class<T> type, Supplier<T> work) {
        require(key != null && !key.isBlank() && key.length() <= 160, "idempotencyKey");
        String hash = digest(canonical(args));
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
        var rows = jdbc.query("SELECT template_key,version,definition_json,deployed FROM listener_template "
                        + "WHERE tenant_id=? AND template_key=? AND version=?", ListenerService::templateRow,
                workspace,key(ref,"templateKey"),number(ref,"templateVersion",1,Integer.MAX_VALUE));
        if (rows.isEmpty()) throw error("TEMPLATE_NOT_FOUND","templateRef");
        return rows.getFirst();
    }

    private static JSONObject templateRow(java.sql.ResultSet rs, int n) throws java.sql.SQLException {
        return new JSONObject(Map.of("templateKey",rs.getString(1),"templateVersion",rs.getInt(2),
                "definition",JSON.parseObject(rs.getString(3)),"deployed",rs.getBoolean(4)));
    }

    private JSONObject templates(long workspace, JSONObject args) {
        var rows = jdbc.query("SELECT template_key,version,definition_json,deployed FROM listener_template "
                + "WHERE tenant_id=? ORDER BY template_key,version DESC",ListenerService::templateRow,workspace);
        var page = page(workspace,args,rows);
        boolean online = !rows.isEmpty() && gateway.ready(workspace);
        for (var row : page.getJSONArray("items")) readiness((JSONObject)row,online);
        return page;
    }

    private static JSONObject readiness(JSONObject view,boolean online) {
        return view.fluentPut("ready",online && view.getBooleanValue("deployed"));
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
        var def = args.getJSONObject("definition");
        definition(def);
        var trial = key(args,"trialId");
        String hash = proof(key,def);
        if (jdbc.update("DELETE FROM listener_request WHERE tenant_id=? AND user_id=? AND op='trial' "
                + "AND idem=? AND digest=? AND expires_at>?",
                workspace,user,trial,hash,System.currentTimeMillis()) != 1) throw error("TRIAL_REQUIRED","trialId");
        runs.ensureQuota(workspace,key,def.getIntValue("maxConcurrency"));
        try {
            if (jdbc.update("UPDATE listener_quota SET latest=latest+1,display_name=?,max_concurrency=? "
                    + "WHERE tenant_id=? AND template_key=? AND latest=?",def.getString("name").trim(),
                    def.getIntValue("maxConcurrency"),workspace,key,expected) != 1)
                throw error("VERSION_CONFLICT","expectedVersion");
        } catch (org.springframework.dao.DuplicateKeyException duplicate) {
            throw error("NAME_CONFLICT","name");
        }
        if (expected>0) {
            var old = template(workspace, new JSONObject(Map.of("templateKey",key,"templateVersion",expected)));
            if (!keyTypes(old.getJSONObject("definition")).equals(keyTypes(def)))
                throw error("KEY_MIGRATION_REQUIRED","properties");
        }
        jdbc.update("INSERT INTO listener_template(tenant_id,template_key,version,definition_json,creator_id) "
                + "VALUES(?,?,?,?,?)",workspace,key,expected+1,def.toJSONString(),user);
        return new JSONObject(Map.of("templateKey",key,"templateVersion",expected+1,"definition",def,
                "deployed",false,"ready",false));
    }

    private JSONObject deploy(long workspace, JSONObject args) {
        var saved = template(workspace,args);
        if (!gateway.ready(workspace)) throw error("NO_EXECUTOR","templateRef");
        jdbc.update("UPDATE listener_template SET deployed=1 WHERE tenant_id=? AND template_key=? AND version=?",
                workspace,saved.getString("templateKey"),saved.getIntValue("templateVersion"));
        return saved.fluentPut("deployed",true).fluentPut("ready",true);
    }

    private static String proof(String key,JSONObject def) {
        return digest(key + ":" + canonical(def));
    }

    private static String canonical(JSONObject value) {
        try {
            return SORTED.writeValueAsString(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException badJson) {
            throw error("INVALID_ARGUMENT","definition");
        }
    }

    private JSONObject preview(long workspace, long user, JSONObject args) {
        require(args.containsKey("definition") != args.containsKey("templateRef"),"templateRef");
        var ref = args.getJSONObject("templateRef");
        String key = key(ref==null?args:ref,"templateKey");
        JSONObject def = ref==null ? args.getJSONObject("definition") : template(workspace,ref).getJSONObject("definition");
        definition(def);
        var params = args.getJSONObject("parameters");
        long start = System.currentTimeMillis();
        var system = context(0,start,start,start,0);
        for (String name : def.getJSONArray("context").toJavaList(String.class)) {
            if (params.containsKey(name)) system.put(name,params.get(name));
        }
        var inputs = inputs(def,params,system);
        require(inputs.keySet().containsAll(params.keySet()),"parameters");
        var ticket = runs.previewSlot(workspace,key,def.getIntValue("maxConcurrency"));
        if (ticket == null) return previewError("BUSY",start);
        try {
            var result = gateway.query(workspace,def,inputs);
            if (result.error() != null) return previewError(result.error(),start);
            List<JSONObject> events;
            try {
                events = ListenerEvaluation.events(def,result.data());
            } catch (BizException | IllegalArgumentException invalid) {
                return previewError("INVALID_RESULT",start);
            }
            long now = System.currentTimeMillis();
            String trial = UUID.randomUUID().toString();
            jdbc.update("DELETE FROM listener_request WHERE tenant_id=? AND user_id=? AND op='trial' "
                    + "AND expires_at<=?",workspace,user,now);
            jdbc.update("INSERT INTO listener_request(tenant_id,user_id,op,idem,digest,expires_at) VALUES(?,?,'trial',?,?,?)",
                    workspace,user,trial,proof(key,def),now+1800000L);
            return new JSONObject(Map.of("complete",true,"events",events,"trialId",trial,
                    "durationMs",now-start,"observedAt",Instant.ofEpochMilli(now).toString()));
        } finally {
            runs.releasePreview(ticket);
        }
    }

    private static JSONObject previewError(String code,long start) {
        return new JSONObject(Map.of("complete",false,"errorCode",code,"durationMs",System.currentTimeMillis()-start,
                "observedAt",Instant.now().toString(),"events",List.of()));
    }

    public void validateStep(long workspace, JSONObject gate) {
        try {
            var bindings = gate.getJSONArray("listenerBindings");
            require(bindings!=null && !bindings.isEmpty(),"listenerBindings");
            Set<String> used = new HashSet<>();
            for (int i=0;i<bindings.size();i++) {
                var entry = bindings.getJSONObject(i);
                require(used.add(key(entry.getJSONObject("templateRef"),"templateKey")),"templateKey");
                validateBinding(workspace,entry);
            }
        } catch (ClassCastException | NullPointerException | IllegalArgumentException malformed) {
            throw error("INVALID_ARGUMENT","listenerBindings");
        }
    }

    private JSONObject validateBinding(long workspace,JSONObject entry) {
        var version = template(workspace,entry.getJSONObject("templateRef"));
        if (!version.getBooleanValue("deployed")) throw error("NOT_DEPLOYED","templateRef");
        var def = version.getJSONObject("definition");
        binding(entry,def);
        var routes = entry.getJSONObject("onEvent");
        for (String event : routes.keySet()) {
            var route = routes.getJSONObject(event);
            if ("handoff".equals(route.get("action"))) actions.target(workspace,route);
        }
        return new JSONObject(Map.of("valid",true,"templateRef",entry.get("templateRef"),
                "events",def.get("events"),"onEvent",routes));
    }

    public JSONObject recovery(long workspaceId, long workitemId) {
        if (!enabled()) return new JSONObject();
        return runs.recovery(workspaceId,workitemId);
    }
}
