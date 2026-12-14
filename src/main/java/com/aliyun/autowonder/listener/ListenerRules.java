package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import com.fasterxml.jackson.core.JsonPointer;

import java.util.*;

import static com.aliyun.autowonder.listener.ListenerService.error;

final class ListenerRules {
    private ListenerRules() {}

    static void require(boolean valid, String field) {
        if (!valid) throw error("INVALID_ARGUMENT", field);
    }

    static String key(JSONObject obj, String field) {
        require(obj != null && obj.get(field) instanceof String s && s.matches("[A-Za-z0-9_.-]{1,96}"), field);
        return obj.getString(field);
    }

    static int number(JSONObject obj, String field, int min, int max) {
        require(obj != null && obj.get(field) instanceof Integer value && value >= min && value <= max, field);
        return obj.getIntValue(field);
    }

    static int interval(JSONObject obj, String field) {
        int seconds = number(obj, field, 60, 86400);
        require(seconds % 60 == 0, field);
        return seconds;
    }

    static void definition(JSONObject def, JSONObject source) {
        require(def != null && def.get("name") instanceof String s && !s.isBlank() && s.length() <= 128, "name");
        require(Set.of("name", "description", "mode", "sourceRef", "parameterSchema", "fieldMap", "events",
                "defaultIntervalSeconds","maxConcurrency","startBoundary","trackRevision").containsAll(def.keySet()), "definition");
        require(Set.of("continuous", "wait").contains(key(def,"mode")), "mode");
        if (source.containsKey("modes")) require(source.getJSONArray("modes").contains(def.get("mode")), "mode");
        interval(def, "defaultIntervalSeconds");
        def.putIfAbsent("maxConcurrency", 10);
        number(def, "maxConcurrency", 1, 10000);
        var schema = def.getJSONObject("parameterSchema");
        var original = source.getJSONObject("parameterSchema");
        require(schema != null && original != null && "object".equals(schema.get("type")), "parameterSchema");
        JSONObject fields = schema.getJSONObject("properties");
        var allowed = original.getJSONObject("properties");
        require(fields != null && !fields.isEmpty() && allowed != null && allowed.keySet().containsAll(fields.keySet()), "properties");
        for (String f : fields.keySet()) {
            require(f.matches("[a-zA-Z][a-zA-Z0-9_]{0,63}"), "parameterName");
            String type = key(fields.getJSONObject(f), "type");
            require(Set.of("integer","string","boolean","number").contains(type)
                    && type.equals(allowed.getJSONObject(f).get("type")), "parameterType");
        }
        var required = schema.getJSONArray("required");
        require(required != null && fields.keySet().containsAll(required)
                && (!original.containsKey("required") || required.containsAll(original.getJSONArray("required"))), "required");
        JSONObject map = def.getJSONObject("fieldMap");
        require(map != null && map.containsKey("state"), "fieldMap");
        for (Object path : map.values()) {
            require(path instanceof String s && s.startsWith("/") && s.length() <= 256, "fieldMap");
            JsonPointer.compile(path.toString());
        }
        var rules = def.getJSONArray("events");
        require(rules != null && !rules.isEmpty() && rules.size() <= 32, "events");
        Set<String> keys = new HashSet<>();
        Set<List<String>> predicates = new HashSet<>();
        for (int i = 0; i < rules.size(); i++) {
            var event = rules.getJSONObject(i);
            var when = event.getJSONObject("when");
            require(keys.add(key(event, "key")) && when != null && "eq".equals(when.get("op"))
                    && when.get("value") instanceof String s && !s.isBlank(), "events.when");
            if ("item.state".equals(when.get("field"))) {
                require("continuous".equals(def.get("mode")) && map.containsKey("items"), "events.when");
            } else require("state".equals(when.get("field")), "events.when");
            require(predicates.add(List.of(when.getString("field"), when.getString("value"))), "duplicatePredicate");
        }
        if (map.containsKey("items")) {
            require(map.containsKey("id") && map.containsKey("itemState"), "fieldMap");
            require("snapshot".equals(def.get("startBoundary")) || ("registration".equals(def.get("startBoundary"))
                    && map.containsKey("changedAt") && !Boolean.FALSE.equals(source.get("supportsRegistration"))), "startBoundary");
            if (Boolean.TRUE.equals(def.get("trackRevision")))
                require(map.containsKey("revision") && !Boolean.FALSE.equals(source.get("supportsRevision")), "revision");
        }
    }

    static void parameters(JSONObject def, JSONObject values) {
        JSONObject schema = def.getJSONObject("parameterSchema");
        JSONObject fields = schema.getJSONObject("properties");
        require(values != null && fields.keySet().containsAll(values.keySet())
                && values.keySet().containsAll(schema.getJSONArray("required")), "parameters");
        values.forEach((name, value) -> {
            boolean valid = switch (fields.getJSONObject(name).getString("type")) {
                case "integer" -> value instanceof Long || value instanceof Integer;
                case "number" -> value instanceof Number;
                case "boolean" -> value instanceof Boolean;
                default -> value instanceof String text && !text.isBlank() && text.length() <= 512
                        && text.chars().noneMatch(Character::isISOControl) && !text.contains("://");
            };
            require(valid, "parameters");
        });
    }

    static Map<String,JSONObject> declarations(JSONObject gate) {
        Map<String, JSONObject> byKey = new HashMap<>();
        Set<String> kinds = new HashSet<>();
        JSONArray items = gate.getJSONArray("evidenceDeclarations");
        if (items == null) return byKey;
        for (int i=0; i<items.size(); i++) {
            var decl = items.getJSONObject(i);
            require(byKey.put(key(decl,"key"), decl) == null && kinds.add(key(decl,"kind")), "evidenceDeclarations");
            require(Set.of("one","many").contains(key(decl,"cardinality")), "cardinality");
            require(decl.get("requiredFields") instanceof List<?> fields && !fields.isEmpty(), "requiredFields");
            if (decl.containsKey("when")) require(decl.get("when") instanceof JSONObject when
                    && !when.isEmpty() && when.values().stream().allMatch(v -> v instanceof Boolean || v instanceof String), "when");
        }
        return byKey;
    }

    static void binding(JSONObject binding, JSONObject def, JSONObject decl, boolean wait) {
        var allowed = wait ? Set.of("templateRef","target","parameterBindings","pollIntervalSeconds","onEvent","onTimeout")
                : Set.of("templateRef","bindingKey","targets","parameterBindings","pollIntervalSeconds","onEvent");
        require(allowed.containsAll(binding.keySet()), "binding");
        require((wait ? "wait" : "continuous").equals(def.get("mode")), "mode");
        if (binding.containsKey("pollIntervalSeconds")) interval(binding,"pollIntervalSeconds");
        var sources = binding.getJSONObject("parameterBindings");
        var schema = def.getJSONObject("parameterSchema");
        require(sources != null && sources.keySet().containsAll(schema.getJSONArray("required"))
                && schema.getJSONObject("properties").keySet().containsAll(sources.keySet()), "parameterBindings");
        for (String field : sources.keySet()) {
            String path = key(sources.getJSONObject(field), "field");
            if (decl != null) require(decl.getJSONArray("requiredFields").contains(path)
                    || (decl.containsKey("optionalFields") && decl.getJSONArray("optionalFields").contains(path)), "field");
        }
        if (!wait) {
            var targets = binding.getJSONObject("targets");
            require(decl != null && "evidence".equals(targets.get("from"))
                    && targets.get("keyFields") instanceof List<?> ids && !ids.isEmpty()
                    && decl.getJSONArray("requiredFields").containsAll(ids)
                    && (!"many".equals(decl.get("cardinality")) || Boolean.TRUE.equals(targets.get("each"))), "targets");
        } else {
            var target=binding.getJSONObject("target");
            require("previous_evidence".equals(target.get("from")), "target");
            key(target,"key");
            require("request_human_review".equals(binding.getJSONObject("onTimeout").get("action")), "onTimeout");
        }
        routes(binding,def,wait);
    }

    static void routes(JSONObject binding, JSONObject def, boolean wait) {
        JSONObject routes = binding.getJSONObject("onEvent");
        var events = def.getJSONArray("events");
        require(routes != null && routes.size()==events.size(), "onEvent");
        boolean terminal = false;
        for (int i=0; i<events.size(); i++) {
            var event = events.getJSONObject(i);
            var route = routes.getJSONObject(event.getString("key"));
            String action = key(route,"action");
            require((wait ? Set.of("continue","return") : Set.of("stop_target","comment","notify","handoff")).contains(action), "action");
            if ("stop_target".equals(action)) {
                require("state".equals(event.getJSONObject("when").get("field")), "stop_target");
                terminal = true;
            }
            if ("return".equals(action)) key(route,"stepCode");
            if ("handoff".equals(action)) {
                key(route,"agentRef");
                key(route,"sdlcRef");
                require(!route.containsKey("busyPolicy") || "coalesce".equals(route.get("busyPolicy")), "busyPolicy");
                require(!route.containsKey("instruction") || route.getString("instruction").length() <= 1024,"instruction");
            }
        }
        require(wait || terminal,"stop_target");
    }
}
