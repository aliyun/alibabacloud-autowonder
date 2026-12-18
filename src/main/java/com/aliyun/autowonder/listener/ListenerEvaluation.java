package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSONObject;

import java.util.*;

import static com.aliyun.autowonder.listener.ListenerRules.require;

/** Reject the entire check before advancing the cursor if any event is invalid. */
final class ListenerEvaluation {
    private ListenerEvaluation() {}

    static List<JSONObject> events(JSONObject def, JSONObject sample) {
        require(sample!=null && sample.keySet().equals(Set.of("events"))
                && sample.get("events") instanceof List<?> list && list.size()<=100,"events");
        Set<String> allowed = new HashSet<>();
        for (var e : def.getJSONArray("events").toJavaList(JSONObject.class)) allowed.add(e.getString("key"));
        List<JSONObject> result = new ArrayList<>();
        for (var row : sample.getJSONArray("events")) {
            require(row instanceof JSONObject,"events");
            var event = (JSONObject)row;
            require(Set.of("type","id","summary").containsAll(event.keySet()) && allowed.contains(event.get("type")),"type");
            require(event.get("id") instanceof String id && !id.isBlank() && id.codePointCount(0,id.length())<=256,"id");
            if (event.containsKey("summary")) require(event.get("summary") instanceof String s && s.codePointCount(0,s.length())<=512,"summary");
            result.add(event);
        }
        return result;
    }
}
