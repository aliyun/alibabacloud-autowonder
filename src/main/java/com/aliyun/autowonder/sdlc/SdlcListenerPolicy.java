package com.aliyun.autowonder.sdlc;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerService;
import com.aliyun.autowonder.sdlc.dto.StepVO;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;

/** Listener fields live in the frozen gate, but only the typed step fields may edit them. */
final class SdlcListenerPolicy {
    private static final String BINDINGS = "listenerBindings";
    private static final String CONFIG = "listenerConfig";
    private static final String WAIT = "active_listener";
    // Preserve explicit nulls in unrelated user policy fields when adding/removing listener fields.
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private SdlcListenerPolicy() {}

    static String merge(String stored, String supplied, JSONArray bindings) {
        JSONObject old = gate(stored);
        JSONObject next = supplied == null ? old : gate(supplied);
        if (supplied != null && reserved(next)) {
            throw invalid("gatePolicyJson", "USE_STEP_LISTENER_FIELDS");
        }
        if (!reserved(old) && bindings == null) {
            return supplied == null ? stored : supplied.isBlank() ? null : supplied;
        }
        Object effective = bindings == null ? old.get(BINDINGS) : bindings;
        if (effective instanceof JSONArray array && array.isEmpty()) next.remove(BINDINGS);
        else if (effective != null) next.put(BINDINGS, effective);
        return encode(next);
    }

    static void expose(SdlcStepDO step, StepVO view) {
        String raw = step.getGatePolicyJson();
        JSONObject gate = gate(raw);
        if (!reserved(gate)) {
            view.setGatePolicyJson(raw);
            return;
        }
        view.setListenerBindings(gate.getJSONArray(BINDINGS));
        gate.remove(BINDINGS);
        gate.remove(CONFIG);
        view.setGatePolicyJson(gate.isEmpty() ? null : encode(gate));
    }

    static boolean listening(SdlcStepDO step) {
        return WAIT.equals(step.getKind()) || reserved(gate(step.getGatePolicyJson()));
    }

    static void requireUnlocked(SdlcDO flow, boolean listening) {
        if (listening && !"DRAFT".equals(flow.getStatus()) && !"DISABLED".equals(flow.getStatus())) {
            throw invalid("status", "DISABLE_SDLC_FIRST");
        }
    }

    static void checkVersion(SdlcDO flow, Integer expectedVersion, String key, boolean required) {
        if (!required && expectedVersion == null && key == null) return;
        if (expectedVersion == null || expectedVersion < 0) throw invalid("expectedVersion", "REQUIRED");
        if (key == null || key.isBlank()) throw invalid("idempotencyKey", "REQUIRED");
        if (!expectedVersion.equals(flow.getVersion())) throw invalid("expectedVersion", "VERSION_CONFLICT");
    }

    static void validate(ListenerService service, long workspace, List<SdlcStepDO> steps) {
        for (var step : steps) {
            var policy = gate(step.getGatePolicyJson());
            if (WAIT.equals(step.getKind()) || policy.containsKey(CONFIG))
                throw invalid("kind","USE_STEP_LISTENER_FIELDS");
            if (policy.containsKey(BINDINGS)) service.validateStep(workspace,policy);
        }
    }

    private static boolean reserved(JSONObject gate) {
        return gate.containsKey(BINDINGS) || gate.containsKey(CONFIG);
    }

    private static JSONObject gate(String raw) {
        if (raw == null || raw.isBlank()) return new JSONObject();
        Object parsed = JSON.parse(raw);
        return parsed instanceof JSONObject policy ? policy : new JSONObject();
    }

    private static String encode(JSONObject gate) {
        try {
            return MAPPER.writeValueAsString(gate);
        } catch (JsonProcessingException error) {
            throw invalid("gatePolicyJson", "INVALID_POLICY");
        }
    }

    private static BizException invalid(String field, String code) {
        return BizException.keyed(code, "listener.error", new Object[]{field, code}, code + ":" + field, null);
    }
}
