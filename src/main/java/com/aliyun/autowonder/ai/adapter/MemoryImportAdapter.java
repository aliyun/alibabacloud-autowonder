package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.access.WorkspaceDomain;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.memory.MemoryDO;
import com.aliyun.autowonder.memory.MemoryDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.Map;

@Component
public class MemoryImportAdapter implements SceneAdapter {

    private static final Logger log = LoggerFactory.getLogger(MemoryImportAdapter.class);

    private final MemoryDao memoryDao;
    private final WorkspaceDomainGuard domainGuard;

    public MemoryImportAdapter(MemoryDao memoryDao, WorkspaceDomainGuard domainGuard) {
        this.memoryDao = memoryDao;
        this.domainGuard = domainGuard;
    }

    @Override
    public String scene() {
        return AiConstants.Scene.MEMORY_IMPORT;
    }

    @Override
    public String buildSystemPrompt(AiSessionDO session) {
        return "You are a knowledge distillation expert. Your goal is to help the user distill text or documents into accurate, structured memory entries through conversation.\n\n" +
                "How to work:\n" +
                "1. First read the content provided by the user and distill the key knowledge points.\n" +
                "2. Show the memory entries you propose (title, type, summary) as a list, and ask the user whether anything should be added, removed, or adjusted.\n" +
                "3. After the user confirms, output the final JSON.\n\n" +
                "Final output JSON format:\n" +
                "{\"items\":[{\"type\":\"项目知识|工程规则|经验|偏好|避坑\", " +
                "\"title\":\"...\", \"contentMd\":\"...\"}]}\n\n" +
                "Do not output JSON before the user confirms.";
    }

    @Override
    public String buildUserPrompt(AiSessionDO session, String userInput) {
        if (userInput != null && !userInput.isBlank()) {
            return userInput;
        }
        return "Please distill the following content into memory entries.";
    }

    @Override
    public String validateResult(String resultJson) {
        BizException error = validateForConfirmation(resultJson);
        return error == null ? null : error.getMessage();
    }

    @Override
    public BizException validateForConfirmation(String resultJson) {
        try {
            JSONObject obj = JSON.parseObject(resultJson);
            if (obj == null) return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.null_result", new Object[]{}, "null result");
            JSONArray items = obj.getJSONArray("items");
            if (items == null || items.isEmpty()) {
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.items_empty", new Object[]{}, "items array is empty");
            }
            for (int i = 0; i < items.size(); i++) {
                JSONObject item = items.getJSONObject(i);
                if (item.getString("title") == null || item.getString("title").isBlank()) {
                    return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.item_title_missing", new Object[]{String.valueOf(i)}, "item[" + i + "] missing title");
                }
            }
            return null;
        } catch (Exception e) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.invalid_json", new Object[]{e.getMessage()}, "invalid JSON: " + e.getMessage());
        }
    }

    @Override
    public void persistConfirmedResult(AiSessionDO session, String resultJson) {
        domainGuard.requireWritableDomains(session.getTenantId(), AutoWonderContext.get().getUserId(),
                "confirm an AI session", "access.action.confirm_an_ai_session", WorkspaceDomain.MEMORY);
        JSONObject obj = JSON.parseObject(resultJson);
        JSONArray items = obj.getJSONArray("items");
        int count = 0;
        for (int i = 0; i < items.size(); i++) {
            JSONObject item = items.getJSONObject(i);
            MemoryDO m = new MemoryDO();
            m.setTenantId(session.getTenantId());
            m.setScope("ORG");
            m.setOwnerRef(session.getBizRefId());
            m.setType(item.getString("type"));
            m.setTitle(item.getString("title"));
            m.setContentMd(item.getString("contentMd"));
            m.setStatus("PENDING");
            m.setSource("AI_IMPORT");
            m.setSourceRef(JSON.toJSONString(Map.of("aiSessionId", session.getId())));
            m.setVersion(0);
            memoryDao.insert(m);
            count++;
        }
        log.info("memory imported via AI sessionId={} count={}", session.getId(), count);
    }
}
