package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.access.WorkspaceDomain;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.repo.RepoConclusionDO;
import com.aliyun.autowonder.repo.RepoConclusionDao;
import com.aliyun.autowonder.repo.RepoDao;
import com.aliyun.autowonder.repo.RepoDO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
public class RepoScanAdapter implements SceneAdapter {

    private static final Logger log = LoggerFactory.getLogger(RepoScanAdapter.class);

    private final RepoDao repoDao;
    private final RepoConclusionDao conclusionDao;
    private final WorkspaceDomainGuard domainGuard;

    public RepoScanAdapter(RepoDao repoDao, RepoConclusionDao conclusionDao, WorkspaceDomainGuard domainGuard) {
        this.repoDao = repoDao;
        this.conclusionDao = conclusionDao;
        this.domainGuard = domainGuard;
    }

    @Override
    public String scene() {
        return AiConstants.Scene.REPO_SCAN;
    }

    @Override
    public String buildSystemPrompt(AiSessionDO session) {
        return "You are a code repository analysis expert. Your goal is to scan the workspace code and produce accurate repository analysis conclusions.\n\n" +
                "How to work:\n" +
                "1. First scan the repository code and analyze its purpose, key business, core modules, and upstream/downstream dependencies.\n" +
                "2. Present your analysis conclusions to the user with a concise summary, and ask whether anything needs to be added or corrected.\n" +
                "3. After the user confirms, output the final JSON.\n\n" +
                "Final output JSON format:\n" +
                "{\"purpose\":\"...\", \"keyBusiness\":\"...\", " +
                "\"upstreams\":\"...\", \"downstreams\":\"...\", \"summaryMd\":\"...\"}\n\n" +
                "Do not output JSON before the user confirms.";
    }

    @Override
    public String buildUserPrompt(AiSessionDO session, String userInput) {
        log.info("repo scan buildUserPrompt sessionId={} bizRefId={} userInput={}",
                session.getId(), session.getBizRefId(), userInput);
        if (userInput != null && !userInput.isBlank()) {
            return "Please scan the local repository: " + userInput + ".\n" +
                    "Focus on analyzing the repository's purpose, key business, core modules, upstream/downstream dependencies, and interfaces or tasks that may affect other systems." +
                    "After the analysis, first present a summary of the conclusions and wait for the user to confirm.";
        }
        return "Please scan and analyze the current repository.";
    }

    @Override
    public String validateResult(String resultJson) {
        BizException error = validateForConfirmation(resultJson);
        return error == null ? null : error.getMessage();
    }

    @Override
    public BizException validateForConfirmation(String resultJson) {
        log.info("repo scan validateResult jsonLen={}", resultJson != null ? resultJson.length() : 0);
        try {
            JSONObject obj = JSON.parseObject(resultJson);
            if (obj == null || obj.getString("purpose") == null || obj.getString("purpose").isBlank()) {
                log.warn("repo scan validateResult failed: missing or blank purpose field");
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.purpose_missing", new Object[]{}, "missing or blank purpose field");
            }
            if (obj.getString("summaryMd") == null) {
                log.warn("repo scan validateResult failed: missing summaryMd field");
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.summary_missing", new Object[]{}, "missing summaryMd field");
            }
            log.info("repo scan validateResult passed");
            return null;
        } catch (Exception e) {
            log.warn("repo scan validateResult failed: invalid JSON", e);
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.invalid_json", new Object[]{e.getMessage()}, "invalid JSON: " + e.getMessage());
        }
    }

    @Override
    public void persistConfirmedResult(AiSessionDO session, String resultJson) {
        domainGuard.requireWritableDomains(session.getTenantId(), AutoWonderContext.get().getUserId(),
                "confirm an AI session", "access.action.confirm_an_ai_session", WorkspaceDomain.REPO);
        log.info("repo scan persistConfirmedResult sessionId={} bizRefId={} jsonLen={}",
                session.getId(), session.getBizRefId(), resultJson != null ? resultJson.length() : 0);
        Long repoId = session.getBizRefId();
        RepoDO repo = repoDao.findById(repoId);
        if (repo == null) {
            log.warn("repo not found for scan confirm repoId={}", repoId);
            return;
        }
        JSONObject obj = JSON.parseObject(resultJson);
        RepoConclusionDO existing = conclusionDao.findByRepoId(repoId);
        if (existing == null) {
            RepoConclusionDO c = new RepoConclusionDO();
            c.setTenantId(session.getTenantId());
            c.setRepoId(repoId);
            c.setPurpose(obj.getString("purpose"));
            c.setKeyBusiness(obj.getString("keyBusiness"));
            c.setUpstreams(obj.getString("upstreams"));
            c.setDownstreams(obj.getString("downstreams"));
            c.setSummaryMd(obj.getString("summaryMd"));
            c.setAiSessionId(session.getId());
            c.setVersion(0);
            conclusionDao.insert(c);
        } else {
            conclusionDao.update(existing.getId(), session.getTenantId(),
                    obj.getString("purpose"), obj.getString("keyBusiness"),
                    obj.getString("upstreams"), obj.getString("downstreams"),
                    obj.getString("summaryMd"), existing.getVersion(), null);
        }
        repoDao.updateScanStatus(repoId, session.getTenantId(), "CONCLUDED", repo.getVersion(), null);
        log.info("repo scan concluded repoId={} sessionId={}", repoId, session.getId());
    }
}
