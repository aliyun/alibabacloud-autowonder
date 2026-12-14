package com.aliyun.autowonder.prd;

import com.aliyun.autowonder.access.WorkspaceDomain;
import com.aliyun.autowonder.access.WorkspaceDomainGuard;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import com.aliyun.autowonder.ai.adapter.SceneAdapter;
import com.aliyun.autowonder.clarification.ClarificationDO;
import com.aliyun.autowonder.clarification.ClarificationDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.frontendproject.FrontendProjectProfileDO;
import com.aliyun.autowonder.frontendproject.FrontendProjectProfileDao;
import com.aliyun.autowonder.prd.dto.PrdDesignVersionVO;
import com.aliyun.autowonder.prd.dto.SaveDesignRequest;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Generation scene for HTML PRDs, running on the existing {@code ai_session} queue so a run is
 * durable, survives a refresh, is swept when its node dies, and streams progress to the workbench.
 *
 * <p>The model returns structured design data only — never HTML. The document is rendered afterwards
 * by {@link PrdHtmlRenderer} from the parsed model, so an untrusted or malformed HTML fragment from
 * the model cannot reach a stored version. That is also what makes the spec's "no content drift
 * from generating them separately" requirement structural rather than a convention.
 *
 * <p>Tools are disabled for this scene (see {@code AiWorkerPool.allowedToolsFor}): repository access
 * happens in the separate probe scene, and the design is derived from the frozen profile snapshot so
 * the same inputs produce the same design.
 */
@Component
public class PrdDesignAdapter implements SceneAdapter {

    private static final Logger log = LoggerFactory.getLogger(PrdDesignAdapter.class);

    private static final int MAX_CONTEXT_CHARS = 24_000;

    private final PrdDesignDao designDao;
    private final PrdDesignVersionDao versionDao;
    private final PrdDesignService designService;
    private final FrontendProjectProfileDao profileDao;
    private final WorkitemDao workitemDao;
    private final ClarificationDao clarificationDao;
    private final WorkspaceDomainGuard domainGuard;

    public PrdDesignAdapter(PrdDesignDao designDao,
                            PrdDesignVersionDao versionDao,
                            PrdDesignService designService,
                            FrontendProjectProfileDao profileDao,
                            WorkitemDao workitemDao,
                            ClarificationDao clarificationDao,
                            WorkspaceDomainGuard domainGuard) {
        this.designDao = designDao;
        this.versionDao = versionDao;
        this.designService = designService;
        this.profileDao = profileDao;
        this.workitemDao = workitemDao;
        this.clarificationDao = clarificationDao;
        this.domainGuard = domainGuard;
    }

    @Override
    public String scene() {
        return AiConstants.Scene.PRD_DESIGN;
    }

    @Override
    public String buildSystemPrompt(AiSessionDO session) {
        StringBuilder sb = new StringBuilder();
        sb.append("You are a senior product designer responsible for writing PRD designs for work items on the AutoWonder platform.\n\n");
        sb.append("Hard rules, mandatory:\n");
        sb.append("1. Only perform requirement clarification and design; do not modify the repository or start a delivery. You may read the screenshots and attachments provided in this conversation as design references; base technical facts about the target project on the user's configuration and existing context, and do not guess repository contents.\n");
        sb.append("2. Output exactly one JSON object as the final answer; no explanations, preamble, postscript, or Markdown code fence markers.\n");
        sb.append("3. Output structured JSON at the top level. pages[].mockHtml must contain a directly previewable HTML/CSS prototype using mock data, with no external requests; do not replace pages with textual descriptions. The system renders it in an isolated preview. Output pages first so the user sees the prototype as early as possible.\n");
        sb.append("4. Every requirement must carry a stable key (such as REQ-001) and at least one acceptanceCriteria. ");
        sb.append("When editing an existing version, keep the original keys; do not renumber them.\n");
        sb.append("5. Anything marked as an unknown in the profile must not be written as an existing capability; for interfaces that are not yet implemented, status must be PLANNED or TO_BE_CONFIRMED, ");
        sb.append("and only interfaces whose existence is supported by profile evidence may be EXISTING.\n");
        sb.append("6. Put anything you cannot determine into openQuestions; mark items that would block development or acceptance with blocking=true, and do not guess answers.\n");
        sb.append("7. Keep names and copy written by the user as-is; do not translate or rewrite them.\n\n");
        sb.append("Generated content defaults to English; when the user asks for Chinese, use Chinese and set language=zh-CN. When editing a version, keep the original language unless the user asks to switch.\n");
        sb.append("JSON Schema:\n").append(schema());
        return sb.toString();
    }

    @Override
    public String buildUserPrompt(AiSessionDO session, String userInput) {
        Long workitemId = session.getBizRefId();
        StringBuilder sb = new StringBuilder();

        WorkitemDO workitem = workitemId == null ? null : workitemDao.findById(workitemId);
        if (workitem == null || !java.util.Objects.equals(workitem.getTenantId(), session.getTenantId())) {
            throw new BizException(ErrorCode.WORKITEM_NOT_FOUND);
        }
        if (workitem != null) {
            sb.append("[Work item requirement]\nTitle: ").append(nz(workitem.getTitle())).append("\n")
              .append(truncate(workitem.getContentMd())).append("\n\n");
        }
        if (workitemId != null) {
            ClarificationDO clarification = clarificationDao.findByWorkitem(workitemId);
            if (clarification != null && clarification.getContentMd() != null
                    && !clarification.getContentMd().isBlank()) {
                sb.append("[Requirement clarification conclusions]\n").append(truncate(clarification.getContentMd())).append("\n\n");
            }
        }

        appendTargetProfile(sb, session.getTenantId(), workitemId);
        appendCurrentDesign(sb, session.getTenantId(), workitemId);

        if (userInput != null && !userInput.isBlank()) {
            sb.append("[Revision feedback for this round]\n").append(truncate(userInput)).append("\n\n");
            sb.append("Based on the current version, produce a new complete JSON following the revision feedback. Keep untouched parts unchanged and do not renumber requirement keys.");
        } else {
            sb.append("Based on the requirement and project profile above, produce the complete PRD design JSON.");
        }
        return sb.toString();
    }

    private void appendTargetProfile(StringBuilder sb, Long workspaceId, Long workitemId) {
        if (workspaceId == null || workitemId == null) {
            return;
        }
        PrdDesignDO design = designDao.findByWorkitem(workspaceId, workitemId);
        if (design != null && design.getTargetConfigJson() != null) {
            PrdProjectSnapshot config = designService.targetSnapshot(design);
            sb.append("[User-configured target frontend project]\n")
              .append("Repository ID: ").append(config.getRepoId()).append("\n")
              .append("App directory: ").append(config.getAppRoot()).append("\n")
              .append("Project notes (user's original text):\n").append(nz(config.getProjectNotes())).append("\n")
              .append("This information was filled in by the user and has not been probed from the repository. Do not present unprovided information or interfaces as verified facts. ")
              .append("Delivery follows the repository's existing branch configuration.\n\n");
            return;
        }
        if (design == null || design.getTargetProfileId() == null) {
            sb.append("[Target frontend project profile]\nNo target project selected. This round is a concept design: ");
            sb.append("all page and interface dependencies must be marked PLANNED or TO_BE_CONFIRMED, and openQuestions must list a ")
              .append("blocking=true question stating that the target project is undetermined.\n\n");
            return;
        }
        FrontendProjectProfileDO profile = profileDao.findById(design.getTargetProfileId(), workspaceId);
        if (profile == null) {
            sb.append("[Target frontend project profile]\nThe profile cannot be read; treat this as no target project selected.\n\n");
            return;
        }
        sb.append("[Target frontend project profile]\n")
          .append("Repository ID: ").append(profile.getRepoId()).append("\n")
          .append("App root directory: ").append(nz(profile.getAppRoot())).append("\n")
          .append("Commit: ").append(nz(profile.getCommitSha())).append("\n")
          .append("Detector version: ").append(nz(profile.getDetectorVersion())).append("\n")
          .append(truncate(profile.getProfileJson())).append("\n")
          .append("In the profile, facts are verified facts, inferences are inferences, and unknowns are unknown items. ")
          .append("Unknowns must not be written as existing capabilities.\n\n");
    }

    private void appendCurrentDesign(StringBuilder sb, Long workspaceId, Long workitemId) {
        if (workspaceId == null || workitemId == null) {
            return;
        }
        PrdDesignDO design = designDao.findByWorkitem(workspaceId, workitemId);
        if (design == null) {
            return;
        }
        PrdDesignVersionDO latest = versionDao.findLatestByDesign(workspaceId, design.getId());
        if (latest == null || latest.getDesignJson() == null) {
            return;
        }
        sb.append("[Current design version v").append(latest.getVersionNo())
          .append(" (").append(latest.getStatus()).append(")]\n")
          .append(truncate(latest.getDesignJson())).append("\n\n");
    }

    @Override
    public String validateResult(String resultJson) {
        BizException error = validateForConfirmation(resultJson);
        return error == null ? null : error.getMessage();
    }

    @Override
    public BizException validateForConfirmation(String resultJson) {
        if (resultJson == null || resultJson.isBlank()) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.null_result",
                    new Object[]{}, "prd design result is empty");
        }
        PrdDesignData data;
        try {
            data = PrdDesignCodec.parse(resultJson);
        } catch (RuntimeException e) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "ai.validation.invalid_json",
                    new Object[]{e.getMessage()}, "prd design result is not valid JSON: " + e.getMessage());
        }
        if (data.getTitle() == null || data.getTitle().isBlank()) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "prd.design.title_missing",
                    new Object[]{}, "prd design result has no title");
        }
        if (data.getRequirements().isEmpty()) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "prd.design.requirements_missing",
                    new Object[]{}, "prd design result has no requirements");
        }
        // The confirmation gate is re-checked at confirm time; surfacing it here lets the user see
        // what still needs work before they attempt to confirm.
        List<String> problems = PrdDesignCodec.normalizeKeys(data);
        if (!problems.isEmpty()) {
            return BizException.keyed(ErrorCode.AI_CONFIRM_VALIDATION_FAILED, "prd.confirmation.blocked",
                    new Object[]{String.join("; ", problems)},
                    "prd design not confirmable: " + String.join("; ", problems));
        }
        return null;
    }

    @Override
    public void persistConfirmedResult(AiSessionDO session, String resultJson) {
        domainGuard.requireWritableDomains(session.getTenantId(), AutoWonderContext.get().getUserId(),
                "design a PRD", "access.action.design_prd", WorkspaceDomain.PRD);
        Long workitemId = session.getBizRefId();
        long userId = AutoWonderContext.get().getUserId();

        // Re-parse and re-render server-side: the stored version's HTML comes from the parsed model,
        // so any HTML the model may have emitted is discarded rather than trusted.
        PrdDesignData data = PrdDesignCodec.parse(resultJson);
        data.setSchemaVersion(PrdDesignData.SCHEMA_VERSION);
        designService.getOrCreate(session.getTenantId(), workitemId, userId);

        SaveDesignRequest request = new SaveDesignRequest();
        request.setDesignJson(PrdDesignCodec.serialize(data));
        request.setAiSessionId(session.getId());
        request.setChangeSummary(data.getChangeLog());
        PrdDesignVersionVO version = designService.saveDraft(session.getTenantId(), workitemId, request, userId);
        log.info("prd design generated sessionId={} workitemId={} versionId={} versionNo={}",
                session.getId(), workitemId, version.getId(), version.getVersionNo());
    }

    private String schema() {
        return """
                {
                  "language": "zh-CN|en-US",
                  "title": "PRD title",
                  "background": "Background",
                  "goals": "Goals",
                  "userRoles": ["User role"],
                  "inScope": ["In scope this round"],
                  "nonGoals": ["Non-goal"],
                  "featureEntries": [{ "location": "Entry location", "capability": "Capability" }],
                  "userFlows": [{ "order": 1, "actor": "Role", "action": "Action" }],
                  "pages": [{
                    "pageKey": "Stable page identifier",
                    "name": "Page name",
                    "route": "Route",
                    "layout": "Layout description",
                    "interactions": ["Interaction description"],
                    "normalState": "Normal state",
                    "loadingState": "Loading state",
                    "emptyState": "Empty state",
                    "errorState": "Error state",
                    "forbiddenState": "Access-denied state",
                    "mockHtml": "Optional: prototype fragment, mock data only"
                  }],
                  "dataFields": [{ "name": "Field name", "type": "Type", "required": true,
                                   "validation": "Validation rule", "description": "Description" }],
                  "interfaces": [{ "name": "API name", "method": "GET", "path": "/api/...",
                                   "status": "EXISTING|PLANNED|TO_BE_CONFIRMED", "description": "Description" }],
                  "targetProjectAdaptation": "Adaptation and reuse plan for the target project",
                  "requirements": [{ "key": "REQ-001", "title": "Requirement title", "description": "Requirement description",
                                     "priority": "P0", "acceptanceCriteria": ["Acceptance criterion"],
                                     "excluded": false }],
                  "openQuestions": [{ "key": "Q-001", "question": "Question to confirm", "blocking": true,
                                      "resolved": false, "resolution": null }],
                  "risks": ["Risk"],
                  "changeLog": "Changes in this version"
                }
                """;
    }

    private static String nz(String value) {
        return value == null ? "" : value;
    }

    private static String truncate(String value) {
        if (value == null) {
            return "";
        }
        return value.length() <= MAX_CONTEXT_CHARS
                ? value : value.substring(0, MAX_CONTEXT_CHARS) + "\n…(truncated)";
    }
}
