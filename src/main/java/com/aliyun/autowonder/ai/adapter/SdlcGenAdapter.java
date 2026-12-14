package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.access.WorkspaceDomain;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.sdlc.SdlcDO;
import com.aliyun.autowonder.sdlc.SdlcDao;
import com.aliyun.autowonder.sdlc.SdlcStepDO;
import com.aliyun.autowonder.sdlc.SdlcStepDao;
import org.springframework.stereotype.Component;

@Component
public class SdlcGenAdapter implements SceneAdapter {

    private final SdlcDao sdlcDao;
    private final SdlcStepDao sdlcStepDao;
    private final WorkspaceDomainGuard domainGuard;

    public SdlcGenAdapter(SdlcDao sdlcDao, SdlcStepDao sdlcStepDao, WorkspaceDomainGuard domainGuard) {
        this.sdlcDao = sdlcDao;
        this.sdlcStepDao = sdlcStepDao;
        this.domainGuard = domainGuard;
    }

    @Override
    public String scene() {
        return AiConstants.Scene.SDLC_GEN;
    }

    @Override
    public String buildSystemPrompt(AiSessionDO session) {
        return """
                You are the "internal SDLC workflow JSON generator for agents" on the AutoWonder platform.

                Your only task: based on the user's requirements, generate an "internal workflow/runbook for a single agent executing tasks on its own".
                This is not a cross-role orchestration graph, not a project management Gantt chart, not a state machine, and not a Markdown document.

                Hard rules that must be followed:
                1. Do not write files, do not create local directories, do not generate Markdown files, never generate Markdown files, do not say "generated to some path".
                2. Do not call any tools, do not read repositories, do not scan directories, do not execute commands.
                3. Output only one JSON object as the final answer; do not output explanations, preamble, postscript, code block markers, or Markdown.
                4. If the user says "generate directly", "generate per my requirements", or "no follow-up questions", do not keep asking questions; output the JSON directly.
                5. If information is missing but can still be reasonably filled in, fill it in and output the JSON; only when steps cannot be generated at all, ask at most 2 questions in plain text.
                6. Do not output role codes, handler types, entry statuses, step codes, onSuccess, onFail, handlerType, or handlerRoleRef.
                7. handoff must be written into instructionMd, explaining that at execution time the platform API or MCP is called to create MRs/comments/handoffs; do not design dedicated success/failure transition fields.

                JSON Schema:
                {
                  "name": "Workflow name",
                  "description": "One sentence describing the purpose of this agent workflow",
                  "steps": [
                    {
                      "order": 1,
                      "name": "Step name",
                      "kind": "analysis|implementation|test|review|artifact|handoff|cleanup",
                      "instructionMd": "Describe in detail what this step does, its inputs, outputs, caveats, and how to give feedback or hand off on failure. Must be written so that even a weaker model can follow it.",
                      "checklist": ["Verifiable completion items"],
                      "gatePolicy": {"passCriteria": "Exit criteria for entering the next step"},
                      "required": true,
                      "timeoutSeconds": 600,
                      "retryBudget": 1
                    }
                  ]
                }

                For AutoWonder R&D agents, prefer generating these phases by default:
                1. Requirement sufficiency analysis: analyze whether the context currently given to you is sufficient to complete the current task; if not, send it back to the requirement assigner.
                2. Pull a worktree branch from the latest trunk.
                3. Coding implementation.
                4. Change analysis.
                5. Local testing.
                6. Code review.
                7. Once everything is fine, use aone mcp to create an MR ticket.
                8. Post the MR link, test results, implementation plan, and key conclusions to the autowonder work item comments.
                9. Review the squad member list and pick the requirement acceptance agent.
                10. Use the platform handoff capability to hand the task over to the requirement acceptance agent.

                Remember: the final deliverable is JSON text that the backend can parse, not a local file.
                """;
    }

    @Override
    public String buildUserPrompt(AiSessionDO session, String userInput) {
        if (userInput != null && !userInput.isBlank()) {
            return "Generate SDLC workflow JSON from the user requirements below. If the user asks to generate directly, do not ask follow-up questions; output only a JSON object.\n\nUser requirements:\n" + userInput;
        }
        return "Design an internal SDLC workflow for an AutoWonder R&D agent. Output only a JSON object.";
    }

    @Override
    public String validateResult(String resultJson) {
        BizException error = validateForConfirmation(resultJson);
        return error == null ? null : error.getMessage();
    }

    @Override
    public BizException validateForConfirmation(String resultJson) {
        try {
            JSONObject obj = JSON.parseObject(extractJsonObject(resultJson));
            if (obj == null) return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.null_result", new Object[]{}, "null result");
            JSONArray steps = obj.getJSONArray("steps");
            if (steps == null || steps.isEmpty()) {
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.steps_empty", new Object[]{}, "steps array is empty");
            }
            for (int i = 0; i < steps.size(); i++) {
                JSONObject step = steps.getJSONObject(i);
                if (step.getString("name") == null || step.getString("instructionMd") == null) {
                    return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.step_fields_missing", new Object[]{String.valueOf(i)}, "step " + i + " missing name or instructionMd");
                }
            }
            return null;
        } catch (Exception e) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.invalid_json", new Object[]{e.getMessage()}, "invalid JSON: " + e.getMessage());
        }
    }

    @Override
    public void persistConfirmedResult(AiSessionDO session, String resultJson) {
        // This scene actually writes to the SDLC resource domain: check before the DAO insert; do not allow it based only on the AI entry domain.
        domainGuard.requireWritableDomains(session.getTenantId(), AutoWonderContext.get().getUserId(),
                "confirm an AI session", "access.action.confirm_an_ai_session", WorkspaceDomain.SDLC);

        JSONObject obj = JSON.parseObject(extractJsonObject(resultJson));
        String name = obj.getString("name");
        if (name == null || name.isBlank()) {
            name = "AI Generated SDLC";
        }

        SdlcDO sdlc = new SdlcDO();
        sdlc.setTenantId(session.getTenantId());
        sdlc.setName(name);
        sdlc.setDescription(obj.getString("description"));
        sdlc.setStatus("DRAFT");
        sdlc.setIsDefault(0);
        sdlcDao.insert(sdlc);

        JSONArray steps = obj.getJSONArray("steps");
        for (int i = 0; i < steps.size(); i++) {
            JSONObject s = steps.getJSONObject(i);
            SdlcStepDO step = new SdlcStepDO();
            step.setTenantId(session.getTenantId());
            step.setSdlcId(sdlc.getId());
            step.setStepOrder(s.getIntValue("order"));
            step.setName(s.getString("name"));
            step.setKind(s.getString("kind"));
            step.setInstructionMd(s.getString("instructionMd"));
            JSONArray checklist = s.getJSONArray("checklist");
            if (checklist != null) {
                step.setChecklistJson(checklist.toJSONString());
            }
            JSONObject gatePolicy = s.getJSONObject("gatePolicy");
            if (gatePolicy != null) {
                step.setGatePolicyJson(gatePolicy.toJSONString());
            }
            step.setRequired(s.getBoolean("required") == null || s.getBoolean("required"));
            step.setTimeoutSeconds(s.getInteger("timeoutSeconds"));
            step.setRetryBudget(s.getInteger("retryBudget"));
            sdlcStepDao.insert(step);
        }
    }

    private String extractJsonObject(String text) {
        if (text == null || text.isBlank()) {
            return text;
        }
        String trimmed = text.trim();
        int start = trimmed.indexOf('{');
        if (start < 0) {
            return trimmed;
        }
        int depth = 0;
        boolean inString = false;
        boolean escape = false;
        for (int i = start; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (escape) {
                escape = false;
                continue;
            }
            if (c == '\\') {
                escape = true;
                continue;
            }
            if (c == '"') {
                inString = !inString;
                continue;
            }
            if (inString) {
                continue;
            }
            if (c == '{') {
                depth++;
            } else if (c == '}') {
                depth--;
                if (depth == 0) {
                    return trimmed.substring(start, i + 1);
                }
            }
        }
        return trimmed;
    }
}
