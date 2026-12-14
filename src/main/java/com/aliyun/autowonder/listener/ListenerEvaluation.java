package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSONObject;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.*;

/** Pure event matcher shared by preview and production. No cursor is committed on malformed snapshots. */
final class ListenerEvaluation {
    private static final ObjectMapper MAPPER = new ObjectMapper();
    record Result(List<JSONObject> events, List<JSONObject> excluded, Set<String> observed) {}

    static Result evaluate(JSONObject def, JSONObject sample, Instant registeredAt, Set<String> seen, boolean initial) {
        JsonNode value = MAPPER.valueToTree(sample);
        var fields = def.getJSONObject("fieldMap");
        String state = read(value, fields, "state");
        var events = new ArrayList<JSONObject>();
        var excluded = new ArrayList<JSONObject>();
        var observed = new LinkedHashSet<String>();
        var rules = def.getJSONArray("events").toJavaList(JSONObject.class);
        for (var rule : rules) {
            if (matches(rule, "state", state)) {
                events.add(new JSONObject(Map.of("key", rule.getString("key"), "state", state)));
            }
        }
        // Object lifecycle wins over item events, even when the source no longer returns its list.
        if (!events.isEmpty() || !fields.containsKey("items")) return new Result(events, excluded, observed);
        var items = value.at(fields.getString("items"));
        if (!items.isArray() || items.size() > 2000) throw new IllegalArgumentException("INVALID_ITEMS");
        boolean snapshot = "snapshot".equals(def.get("startBoundary"));
        boolean revisions = Boolean.TRUE.equals(def.get("trackRevision"));
        for (var item : items) {
            String id = read(item, fields, "id");
            String revision = revisions ? read(item, fields, "revision") : "";
            String key = id.length() + ":" + id + revision;
            if (!observed.add(key)) throw new IllegalArgumentException("DUPLICATE_ENTRY");
            String status = read(item, fields, "itemState");
            String reason = null;
            if (snapshot ? initial : Instant.parse(read(item, fields, "changedAt")).isBefore(registeredAt)) {
                reason = "HISTORY";
            } else if (seen.contains(key)) {
                reason = "PROCESSED";
            } else {
                reason = "FILTERED";
                for (var rule : rules) {
                    if (!matches(rule, "item.state", status)) continue;
                    var event = new JSONObject(Map.of("key", rule.getString("key"), "id", id, "revision", revision));
                    if (fields.containsKey("summary")) {
                        String summary = item.at(fields.getString("summary")).asText("");
                        event.put("summary", safeSummary(summary));
                    }
                    events.add(event);
                    reason = null;
                }
            }
            if (reason != null) excluded.add(new JSONObject(Map.of("id", id, "reason", reason, "state", status)));
        }
        return new Result(events, excluded, observed);
    }

    private static boolean matches(JSONObject rule, String field, String actual) {
        var when = rule.getJSONObject("when");
        return field.equals(when.get("field")) && "eq".equals(when.get("op")) && actual.equals(when.get("value"));
    }

    private static String read(JsonNode node, JSONObject fields, String field) {
        var result = node.at(fields.getString(field));
        if ((!result.isTextual() && !result.isIntegralNumber()) || result.asText().isBlank()
                || result.asText().length() > 160 || result.asText().chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("INVALID_FIELD:" + field);
        }
        return result.asText();
    }

    static String safeSummary(String text) {
        String safe = text.replaceAll("(?i)https?://\\S+", "[link]")
                .replaceAll("(?i)(bearer|token|password|secret|authorization)[\\s:=]+\\S+", "[redacted]")
                .replaceAll("[\\p{Cntrl}]", " ");
        return safe.substring(0, Math.min(240, safe.length()));
    }
}
