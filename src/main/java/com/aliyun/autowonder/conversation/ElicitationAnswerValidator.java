package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;

import java.util.List;
import java.util.Objects;

/**
 * Schema fallback for conversation questions: the accept payload returned by the user must land on
 * the questions declared by the card, otherwise the agent would treat "only partially answered" as a
 * complete answer and keep executing.
 *
 * <p>The scope aligns with the dispatch request's {@code DispatchRequestService#validateAnswer}
 * (required, unknown fields, types), but conversation cards are more permissive: with no schema, a
 * schema whose properties cannot be parsed, or fields the frontend can only degrade to a JSON text
 * box, fall back to the legacy "validate only that it is a JSON object" behavior.
 */
final class ElicitationAnswerValidator {

    private ElicitationAnswerValidator() {
    }

    static void validate(String schemaJson, JSONObject content) {
        JSONObject schema = parseSchema(schemaJson);
        JSONObject properties = strictProperties(schema);
        if (properties == null) return;
        JSONArray required = schema.getJSONArray("required");
        if (required != null) {
            for (Object key : required) {
                String name = String.valueOf(key);
                Object value = content.get(name);
                if (!content.containsKey(name) || value == null
                        || value instanceof String text && text.isBlank()
                        || value instanceof List<?> list && list.isEmpty()) {
                    throw invalid("conversation.elicitation_required_answers_missing", null,
                            "elicitation answer misses required field: " + name);
                }
            }
        }
        for (String name : content.keySet()) {
            JSONObject property = properties.getJSONObject(name);
            if (property == null) {
                throw invalid("conversation.elicitation_unknown_answer_field", new Object[]{name},
                        "elicitation answer contains unknown field: " + name);
            }
            if (!typeMatches(Objects.toString(property.get("type"), "string"), content.get(name))) {
                throw invalid("conversation.elicitation_answer_type_invalid", new Object[]{name},
                        "elicitation answer field has wrong type: " + name);
            }
        }
    }

    private static JSONObject parseSchema(String schemaJson) {
        if (schemaJson == null || schemaJson.isBlank()) return null;
        try {
            return JSON.parseObject(schemaJson);
        } catch (RuntimeException e) {
            // When the persisted schema cannot be read there is no constraint to rely on; fall back to object-only validation.
            return null;
        }
    }

    /**
     * Validate strictly only when the whole card can be expressed by the frontend's step-by-step
     * controls. Fields that cannot be expressed (object, etc.) or arrays without enumerable options
     * degrade to a JSON text box; the returned content then expands along the original schema and no
     * longer maps one-to-one to the declared fields, so it must not be rejected as unknown fields.
     */
    private static JSONObject strictProperties(JSONObject schema) {
        JSONObject properties = schema == null ? null : schema.getJSONObject("properties");
        if (properties == null || properties.isEmpty()) return null;
        for (String name : properties.keySet()) {
            Object declared = properties.get(name);
            if (!(declared instanceof JSONObject property) || !expressible(property)) return null;
        }
        return properties;
    }

    private static boolean expressible(JSONObject property) {
        String type = Objects.toString(property.get("type"), "");
        return switch (type) {
            case "string", "boolean", "number", "integer" -> true;
            case "array" -> {
                Object items = property.get("items");
                yield items instanceof JSONObject object
                        && (object.get("enum") != null || object.get("anyOf") != null
                        || object.get("oneOf") != null);
            }
            default -> false;
        };
    }

    private static boolean typeMatches(String type, Object value) {
        return switch (type) {
            case "string" -> value instanceof String;
            case "boolean" -> value instanceof Boolean;
            case "number" -> value instanceof Number;
            case "integer" -> value instanceof Number number && Double.isFinite(number.doubleValue())
                    && Double.compare(number.doubleValue(), Math.rint(number.doubleValue())) == 0;
            case "array" -> value instanceof List<?> values && values.stream().allMatch(String.class::isInstance);
            default -> true;
        };
    }

    private static BizException invalid(String key, Object[] args, String diagnostic) {
        return BizException.keyed(ErrorCode.PARAM_INVALID, key, args, diagnostic);
    }
}
