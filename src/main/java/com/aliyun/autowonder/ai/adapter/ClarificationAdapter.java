package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.access.WorkspaceDomain;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.clarification.ClarificationDO;
import com.aliyun.autowonder.clarification.ClarificationDao;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.repo.RepoConclusionDO;
import com.aliyun.autowonder.repo.RepoConclusionDao;
import com.aliyun.autowonder.repo.RepoDO;
import com.aliyun.autowonder.repo.RepoDao;
import com.aliyun.autowonder.workitem.WorkitemCommentDO;
import com.aliyun.autowonder.workitem.WorkitemCommentDao;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
public class ClarificationAdapter implements SceneAdapter {

    private static final Logger log = LoggerFactory.getLogger(ClarificationAdapter.class);

    private final ClarificationDao clarificationDao;
    private final WorkitemDao workitemDao;
    private final WorkitemCommentDao workitemCommentDao;
    private final RepoDao repoDao;
    private final RepoConclusionDao repoConclusionDao;
    private final WorkspaceDomainGuard domainGuard;

    public ClarificationAdapter(ClarificationDao clarificationDao,
            WorkitemDao workitemDao,
            WorkitemCommentDao workitemCommentDao,
            RepoDao repoDao,
            RepoConclusionDao repoConclusionDao,
            WorkspaceDomainGuard domainGuard) {
        this.clarificationDao = clarificationDao;
        this.workitemDao = workitemDao;
        this.workitemCommentDao = workitemCommentDao;
        this.repoDao = repoDao;
        this.repoConclusionDao = repoConclusionDao;
        this.domainGuard = domainGuard;
    }

    @Override
    public String scene() {
        return AiConstants.Scene.CLARIFICATION;
    }

    @Override
    public String buildSystemPrompt(AiSessionDO session) {
        StringBuilder sb = new StringBuilder();
        sb.append("You are a requirement clarification expert. Your goal is to help the user turn vague requirements into clear, complete, unambiguous descriptions through conversation.\n\n");
        sb.append("How to work:\n");
        sb.append("1. First read the user's requirement description and identify vague points, ambiguities, and missing information.\n");
        sb.append("2. Each round, follow up on the 2-3 most critical questions; do not list all questions at once.\n");
        sb.append("3. Build a complete understanding step by step, recap the current clarification conclusions with a concise summary, and check whether anything is still missing.\n");
        sb.append("4. After the user explicitly confirms, output the final JSON.\n\n");
        sb.append("Final output JSON format: {\"clarificationMd\":\"...(final clarification material in Markdown)\"}\n\n");
        sb.append("Do not output JSON before the user confirms.");

        appendWorkitemContext(sb, session);
        appendRepoContext(sb, session.getTenantId());

        String prompt = sb.toString();
        log.info("clarification systemPrompt built sessionId={} bizRefId={} tenantId={} promptLen={}\n{}",
                session.getId(), session.getBizRefId(), session.getTenantId(), prompt.length(), prompt);
        return prompt;
    }

    private void appendWorkitemContext(StringBuilder sb, AiSessionDO session) {
        if (!"WORKITEM".equals(session.getBizRefType()) || session.getBizRefId() == null) {
            return;
        }
        try {
            WorkitemDO workitem = workitemDao.findById(session.getBizRefId());
            if (workitem == null) {
                return;
            }
            sb.append("\n\n--- Requirement info ---\n");
            sb.append("Title: ").append(workitem.getTitle() != null ? workitem.getTitle() : "").append("\n");
            if (workitem.getContentMd() != null && !workitem.getContentMd().isBlank()) {
                sb.append("Content:\n").append(workitem.getContentMd()).append("\n");
            }

            List<WorkitemCommentDO> comments = workitemCommentDao.listByWorkitem(session.getTenantId(), workitem.getId());
            if (comments != null && !comments.isEmpty()) {
                sb.append("\nComments:\n");
                for (WorkitemCommentDO c : comments) {
                    String author = c.getAuthorRef() != null ? String.valueOf(c.getAuthorRef()) : "unknown";
                    sb.append("- ").append(author).append(": ").append(c.getContentMd()).append("\n");
                }
            }
            log.info("clarification context appended workitemId={} commentsCount={}",
                    workitem.getId(), comments != null ? comments.size() : 0);
        } catch (Exception e) {
            log.warn("failed to append workitem context bizRefId={}", session.getBizRefId(), e);
        }
    }

    private void appendRepoContext(StringBuilder sb, Long tenantId) {
        if (tenantId == null) {
            return;
        }
        try {
            List<RepoDO> repos = repoDao.list(tenantId, 0, 100);
            if (repos == null || repos.isEmpty()) {
                return;
            }
            sb.append("\n\n--- Project repositories ---\n");
            for (RepoDO repo : repos) {
                sb.append("Repository: ").append(repo.getName());
                if (repo.getUrl() != null) {
                    sb.append(" (").append(repo.getUrl()).append(")");
                }
                sb.append("\n");
                if (repo.getDescription() != null && !repo.getDescription().isBlank()) {
                    sb.append("  Description: ").append(repo.getDescription()).append("\n");
                }
                RepoConclusionDO conclusion = repoConclusionDao.findByRepoId(repo.getId());
                if (conclusion != null) {
                    if (conclusion.getPurpose() != null) {
                        sb.append("  Overview: ").append(conclusion.getPurpose()).append("\n");
                    }
                    if (conclusion.getKeyBusiness() != null) {
                        sb.append("  Key business: ").append(conclusion.getKeyBusiness()).append("\n");
                    }
                    if (conclusion.getUpstreams() != null) {
                        sb.append("  Upstreams: ").append(conclusion.getUpstreams()).append("\n");
                    }
                    if (conclusion.getDownstreams() != null) {
                        sb.append("  Downstreams: ").append(conclusion.getDownstreams()).append("\n");
                    }
                }
            }
            log.info("clarification context appended repoCount={}", repos.size());
        } catch (Exception e) {
            log.warn("failed to append repo context tenantId={}", tenantId, e);
        }
    }

    @Override
    public String buildUserPrompt(AiSessionDO session, String userInput) {
        if (userInput != null && !userInput.isBlank()) {
            return userInput;
        }
        return "Please analyze and clarify this requirement.";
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
            if (obj == null || obj.getString("clarificationMd") == null
                    || obj.getString("clarificationMd").isBlank()) {
                return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.clarification_missing", new Object[]{}, "missing clarificationMd field");
            }
            return null;
        } catch (Exception e) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.invalid_json", new Object[]{e.getMessage()}, "invalid JSON: " + e.getMessage());
        }
    }

    @Override
    public void persistConfirmedResult(AiSessionDO session, String resultJson) {
        domainGuard.requireWritableDomains(session.getTenantId(), AutoWonderContext.get().getUserId(),
                "confirm an AI session", "access.action.confirm_an_ai_session", WorkspaceDomain.CLARIFICATION);
        JSONObject obj = JSON.parseObject(resultJson);
        String md = obj.getString("clarificationMd");

        ClarificationDO existing = clarificationDao.findByWorkitem(session.getBizRefId());
        if (existing == null) {
            ClarificationDO c = new ClarificationDO();
            c.setTenantId(session.getTenantId());
            c.setWorkitemId(session.getBizRefId());
            c.setContentMd(md);
            clarificationDao.insert(c);
        } else {
            clarificationDao.update(existing.getId(), session.getTenantId(), md);
        }
    }
}
