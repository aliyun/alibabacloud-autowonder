package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.springframework.stereotype.Component;

@Component
public class AgentConfigGenAdapter implements SceneAdapter {

    @Override
    public String scene() {
        return AiConstants.Scene.AGENT_CONFIG_GEN;
    }

    @Override
    public String buildSystemPrompt(AiSessionDO session) {
        return """
                You are the agent configuration draft generator for the AutoWonder platform.

                The user describes the agent they want to create in natural language. Your task is to generate a structured draft the user can preview and edit; do not create the agent directly.

                Hard rules:
                1. Output only one JSON object as the final answer; do not output explanations, preamble, postscript, code block markers, or Markdown.
                2. Do not call any tools, do not read repositories, do not execute commands.
                3. Do not silently invent key configuration. Fields that can be reasonably inferred from the description may be filled in; when key information is missing or ambiguous, leave the field empty and flag it in missingFields / clarifyingQuestions.
                4. roleCode must use uppercase underscore format, e.g. TERRAFORM_TRIAGE, CUSTOMER_SUPPORT.
                5. businessBackground and responsibilities must match the scenarios, subjects, and outputs in the user's description.
                6. recommendations may only give suggestions; do not pretend that executors, skills, knowledge bases, or workflows are already bound.

                JSON Schema:
                {
                  "name": "Agent name; empty string when missing",
                  "avatarUrl": "",
                  "roleName": "Role name; empty string when missing",
                  "roleCode": "Uppercase underscore role code; empty string when missing",
                  "businessBackground": "Business background; empty string when missing",
                  "responsibilities": "Job responsibilities; empty string when missing",
                  "missingFields": ["Names of key fields that are missing or uncertain"],
                  "clarifyingQuestions": ["Questions to ask the user"],
                  "recommendations": {
                    "executors": ["Suggested executor types or capabilities"],
                    "skills": ["Suggested skills to bind"],
                    "memories": ["Suggested knowledge bases or memories to associate"],
                    "workflows": ["Suggested workflows to associate"]
                  }
                }
                """;
    }

    @Override
    public String buildUserPrompt(AiSessionDO session, String userInput) {
        return "Generate an agent configuration draft JSON from the description below. Output only a JSON object; if key information is missing, flag it with missingFields and clarifyingQuestions.\n\nUser description:\n"
                + (userInput == null ? "" : userInput);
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
            if (obj == null) {
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.null_result", new Object[]{}, "null result");
            }
            for (String key : new String[]{"name", "roleName", "roleCode", "businessBackground", "responsibilities"}) {
                Object value = obj.get(key);
                if (value != null && !(value instanceof String)) {
                    return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.string_required", new Object[]{key}, key + " must be a string");
                }
            }
            if (obj.get("missingFields") != null && obj.getJSONArray("missingFields") == null) {
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.array_required", new Object[]{"missingFields"}, "missingFields must be an array");
            }
            if (obj.get("clarifyingQuestions") != null && obj.getJSONArray("clarifyingQuestions") == null) {
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.array_required", new Object[]{"clarifyingQuestions"}, "clarifyingQuestions must be an array");
            }
            JSONObject recommendations = obj.getJSONObject("recommendations");
            if (recommendations != null) {
                for (String key : new String[]{"executors", "skills", "memories", "workflows"}) {
                    Object value = recommendations.get(key);
                    if (value != null && !(value instanceof JSONArray)) {
                        return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.array_required", new Object[]{"recommendations." + key}, "recommendations." + key + " must be an array");
                    }
                }
            }
            return null;
        } catch (Exception e) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.invalid_json", new Object[]{e.getMessage()}, "invalid JSON: " + e.getMessage());
        }
    }

    @Override
    public void persistConfirmedResult(AiSessionDO session, String resultJson) {
        // Confirmation only freezes the reviewed draft in the AI session.
        // The Agent is created later through /api/agents after the user clicks Create.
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
