package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSONObject;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;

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

    static final List<String> CONTEXT = List.of("workitemId","workitemCreatedAt","stepCompletedAt","since","lastSuccessAt");

    private static String label(JSONObject obj, String field) {
        require(obj.get(field) instanceof String name && !name.isBlank() && name.length() <= 128, field);
        return obj.getString(field).trim();
    }

    static String identifier(JSONObject obj, String field) {
        String name = key(obj,field);
        require(name.matches("[a-zA-Z_][a-zA-Z_0-9]{0,63}")
                && !Set.of("__proto__","constructor","prototype").contains(name),field);
        return name;
    }

    private static void fields(JSONObject obj, String... keys) {
        require(obj != null && Set.of(keys).containsAll(obj.keySet()),"definition");
        if (obj.containsKey("description"))
            require(obj.get("description") instanceof String s && s.length()<=2048,"description");
    }

    static void definition(JSONObject def) {
        fields(def,"name","description","objectName","properties","context","script","events","defaultIntervalSeconds","maxConcurrency");
        label(def,"name");
        if (def.containsKey("objectName")) require(def.get("objectName") instanceof String s && s.length()<=128,"objectName");
        interval(def,"defaultIntervalSeconds");
        number(def,"maxConcurrency",1,Integer.MAX_VALUE);
        require(def.get("script") instanceof String s && !s.isBlank()
                && s.getBytes(StandardCharsets.UTF_8).length <= 32768,"script");
        require(def.get("context") instanceof List<?> && def.get("events") instanceof List<?>
                && def.get("properties") instanceof List<?>,"definition");
        Set<String> names = new HashSet<>(), keys = new HashSet<>();
        var events = def.getJSONArray("events");
        require(!events.isEmpty() && events.size() <= 100,"events");
        for (int i=0;i<events.size();i++) {
            var event = events.getJSONObject(i);
            fields(event,"key","name","description","stop");
            require(keys.add(identifier(event,"key")) && names.add(label(event,"name"))
                    && event.get("stop") instanceof Boolean,"events");
        }
        Set<String> params = new HashSet<>();
        for (var item : def.getJSONArray("context")) {
            require(item instanceof String name && CONTEXT.contains(name) && params.add(name),"context");
        }
        var props = def.getJSONArray("properties");
        boolean hasKey = false;
        for (int i=0;i<props.size();i++) {
            var p = props.getJSONObject(i);
            fields(p,"name","description","type","primaryKey","required");
            require(params.add(identifier(p,"name")),"properties.name");
            require(Set.of("string","integer","number","boolean").contains(key(p,"type")),"properties.type");
            require(p.get("primaryKey") instanceof Boolean && p.get("required") instanceof Boolean,"properties");
            if (p.getBooleanValue("primaryKey")) {
                require(p.getBooleanValue("required"),"properties.required");
                hasKey = true;
            }
        }
        require(props.isEmpty() || hasKey,"properties.primaryKey");
        require(def.toJSONString().getBytes(StandardCharsets.UTF_8).length <= 65536,"definition");
    }

    static Map<String,String> keyTypes(JSONObject def) {
        var result = new TreeMap<String,String>();
        for (var p : def.getJSONArray("properties").toJavaList(JSONObject.class)) {
            if (p.getBooleanValue("primaryKey")) result.put(p.getString("name"),p.getString("type"));
        }
        return result;
    }

    static JSONObject context(long item,long created,long completed,long registered,long success) {
        return new JSONObject(Map.of("workitemId",Long.toString(item),"workitemCreatedAt",iso(created),
                "stepCompletedAt",iso(completed),"since",iso(registered),"lastSuccessAt",iso(success>0?success:registered)));
    }

    private static String iso(long ms) { return Instant.ofEpochMilli(ms).toString(); }

    static JSONObject target(JSONObject def,JSONObject data) {
        var result = new JSONObject();
        for (var p : def.getJSONArray("properties").toJavaList(JSONObject.class)) {
            String name = p.getString("name");
            Object value = data.get(name);
            if (value==null && !p.getBooleanValue("required")) continue;
            switch (p.getString("type")) {
                case "string" -> require(value instanceof String s && s.length()<=4096
                        && (!p.getBooleanValue("required") || !s.isBlank()),name);
                case "boolean" -> require(value instanceof Boolean,name);
                case "number","integer" -> {
                    require(value instanceof Number && Double.isFinite(((Number)value).doubleValue()),name);
                    var n = new BigDecimal(value.toString()).stripTrailingZeros();
                    require(n.abs().compareTo(BigDecimal.valueOf(9007199254740991L))<=0,name);
                    if ("integer".equals(p.get("type"))) {
                        require(n.scale()<=0,name);
                        value = n.longValueExact();
                    } else value = n;
                }
                default -> throw error("INVALID_ARGUMENT",name);
            }
            result.put(name,value);
        }
        return result;
    }

    static JSONObject inputs(JSONObject def, JSONObject target, JSONObject system) {
        var result = target(def,target);
        for (String name : def.getJSONArray("context").toJavaList(String.class)) {
            require(system.get(name) instanceof String s && !s.isBlank(),name);
            if (!name.equals("workitemId")) Instant.parse(system.getString(name));
            result.put(name,system.get(name));
        }
        return result;
    }

    static void binding(JSONObject binding, JSONObject def) {
        fields(binding,"templateRef","onEvent");
        fields(binding.getJSONObject("templateRef"),"templateKey","templateVersion");
        var routes = binding.getJSONObject("onEvent");
        var events = def.getJSONArray("events");
        require(routes!=null && routes.size()==events.size(),"onEvent");
        for (var event : events.toJavaList(JSONObject.class)) {
            var route = routes.getJSONObject(event.getString("key"));
            String action = key(route,"action");
            if ("handoff".equals(action)) {
                fields(route,"action","agentRef","sdlcRef");
                require(key(route,"agentRef").matches("[1-9][0-9]*") && key(route,"sdlcRef").matches("[1-9][0-9]*"),"handoff");
            } else {
                fields(route,"action");
                require(Set.of("notify","comment","record","complete").contains(action),"action");
                require(!"complete".equals(action) || event.getBooleanValue("stop"),"events.stop");
            }
        }
    }
}
