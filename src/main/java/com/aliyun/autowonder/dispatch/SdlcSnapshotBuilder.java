package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.sdlc.SdlcStepDO;
import com.aliyun.autowonder.sdlc.SdlcStepDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The same workflow document is frozen at enqueue and serialized into the task package. */
final class SdlcSnapshotBuilder {
    private static final Logger log = LoggerFactory.getLogger(SdlcSnapshotBuilder.class);

    private SdlcSnapshotBuilder() {}

    static Map<String, Object> build(long tenantId, Long stepId, SdlcStepDao steps) {
        Map<String, Object> result = new LinkedHashMap<>();
        if (stepId == null) {
            result.put("workflow", "interaction-only");
            result.put("currentStepId", "interaction");
            Map<String, Object> root = new LinkedHashMap<>();
            root.put("id", "interaction");
            root.put("kind", "interaction");
            root.put("required", true);
            root.put("checklist", List.of());
            root.put("gatePolicy", Map.of());
            result.put("steps", List.of(root));
            result.put("outputContract", Map.of());
            return result;
        }
        SdlcStepDO current = steps.findById(stepId);
        if (current == null || !Long.valueOf(tenantId).equals(current.getTenantId())
                || current.getSdlcId() == null) {
            throw new BizException(ErrorCode.SDLC_STEP_NOT_FOUND);
        }
        result.put("sdlcId", String.valueOf(current.getSdlcId()));
        result.put("workflow", "agent-internal-workflow");
        result.put("currentStepId", String.valueOf(stepId));
        List<Map<String, Object>> document = new ArrayList<>();
        List<SdlcStepDO> definitions = steps.listForExecution(tenantId, current.getSdlcId());
        for (SdlcStepDO step : definitions == null ? List.<SdlcStepDO>of() : definitions) {
            if (step == null || !Long.valueOf(tenantId).equals(step.getTenantId())) continue;
            if (step.isFlowStageTimingEnabled() && stepId.equals(step.getId())) result.put("stageTimingEnabled", true);
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", String.valueOf(step.getId()));
            row.put("name", step.getName());
            row.put("kind", step.getKind());
            if (step.getCode() != null && definitions.stream().anyMatch(s -> s != null && "active_listener".equals(s.getKind())))
                row.put("code", step.getCode());
            row.put("required", step.getRequired() == null || step.getRequired());
            row.put("instruction", step.getInstructionMd());
            row.put("checklist", checklist(step.getChecklistJson()));
            row.put("gatePolicy", object(step.getGatePolicyJson()));
            if (step.getTimeoutSeconds() != null) row.put("timeoutSeconds", step.getTimeoutSeconds());
            if (step.getRetryBudget() != null) row.put("retryBudget", step.getRetryBudget());
            document.add(row);
        }
        return segment(result,stepId,document);
    }

    static Map<String,Object> resume(JSONObject source,Long stepId) {
        var result=new LinkedHashMap<String,Object>();
        result.put("sdlcId",source.get("sdlcId"));
        result.put("workflow",source.get("workflow"));
        result.put("currentStepId",String.valueOf(stepId));
        var document=new ArrayList<Map<String,Object>>();
        document.addAll(source.getJSONArray("listenerPlan").toJavaList(JSONObject.class));
        return segment(result,stepId,document);
    }

    private static Map<String,Object> segment(Map<String,Object> result, Long stepId,List<Map<String,Object>> document) {
        if (document.stream().noneMatch(step -> String.valueOf(stepId).equals(step.get("id")))) {
            throw new BizException(ErrorCode.SDLC_STEP_NOT_FOUND);
        }
        if (document.stream().anyMatch(step -> "active_listener".equals(step.get("kind")))) {
            // Waiting is a platform boundary. Freeze only the executable segment for this dispatch.
            int start = 0;
            while (!String.valueOf(stepId).equals(document.get(start).get("id"))) start++;
            int end = start;
            while (end < document.size() && !"active_listener".equals(document.get(end).get("kind"))) end++;
            if (start == end) throw new BizException(ErrorCode.SDLC_STEP_NOT_FOUND);
            if (end < document.size()) {
                Map<String,Object> wait = new LinkedHashMap<>(document.get(end));
                if (end + 1 < document.size()) wait.put("continueStepId", document.get(end + 1).get("id"));
                wait.put("previousStepId", document.get(end - 1).get("id"));
                wait.put("workflowDigest", com.aliyun.autowonder.sdlc.SdlcExecutionSnapshot.sha256(
                        JSON.toJSONString(document).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                result.put("listenerWait", wait);
                result.put("listenerPlan",document);
            }
            document = new ArrayList<>(document.subList(start,end));
        }
        result.put("steps", document);
        if (result.containsKey("listenerWait") || document.stream().anyMatch(row ->
                row.get("gatePolicy") instanceof Map<?,?> gate && gate.containsKey("listenerBindings")))
            result.put("listenerProtocol", "LISTENER_QUERY_V1");
        result.put("outputContract", Map.of("reviewerHandoffRequired", !result.containsKey("listenerWait")));
        return result;
    }

    private static Map<String, Object> object(String text) {
        if (text == null || text.isBlank()) return Map.of();
        try {
            return new LinkedHashMap<>(JSON.parseObject(text));
        } catch (RuntimeException e) {
            log.warn("invalid sdlc gate policy json ignored");
            return Map.of();
        }
    }

    private static List<Map<String, Object>> checklist(String text) {
        List<Map<String, Object>> result = new ArrayList<>();
        if (text == null || text.isBlank()) return result;
        try {
            for (Object item : JSON.parseArray(text)) {
                Map<String, Object> row = new LinkedHashMap<>();
                if (item instanceof String) {
                    row.put("id", "cl_" + result.size());
                    row.put("text", item);
                } else if (item instanceof Map<?, ?> map) {
                    map.forEach((key, value) -> row.put(String.valueOf(key), value));
                }
                row.put("checked", false);
                row.remove("status");
                row.remove("reason");
                result.add(row);
            }
        } catch (RuntimeException e) {
            log.warn("invalid sdlc checklist json ignored");
        }
        return result;
    }
}
