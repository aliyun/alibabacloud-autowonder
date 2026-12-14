package com.aliyun.autowonder.harness;

import com.aliyun.autowonder.agent.AgentRepoPermDao;
import com.aliyun.autowonder.agent.AgentRepoPermDO;
import com.aliyun.autowonder.agent.AgentService;
import com.aliyun.autowonder.agent.dto.AgentVO;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.executor.ExecutorService;
import com.aliyun.autowonder.executor.dto.ExecutorVO;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.skill.SkillService;
import com.aliyun.autowonder.skill.dto.SkillVO;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Read-only readiness check: required variables, Skill bindings, repository permissions, all default executors
 * online, and valid access evidence. Unknown never counts as passed; the check itself does not change READY —
 * only after customer confirmation does the server re-verify and write it.
 */
@Service
public class WorkspaceReadinessService {

    public static final String PASS = "PASS";
    public static final String BLOCKED = "BLOCKED";
    public static final String UNKNOWN = "UNKNOWN";
    public static final String NOT_APPLICABLE = "NOT_APPLICABLE";

    private final WorkspaceOnboardingDao dao;
    private final WorkspaceOnboardingService onboardingService;
    private final HarnessTemplateCatalog catalog;
    private final ExecutorService executorService;
    private final AgentService agentService;
    private final AgentRepoPermDao repoPermDao;
    private final SkillService skillService;

    public WorkspaceReadinessService(WorkspaceOnboardingDao dao, WorkspaceOnboardingService onboardingService,
            HarnessTemplateCatalog catalog, ExecutorService executorService, AgentService agentService,
            AgentRepoPermDao repoPermDao, SkillService skillService) {
        this.dao = dao;
        this.onboardingService = onboardingService;
        this.catalog = catalog;
        this.executorService = executorService;
        this.agentService = agentService;
        this.repoPermDao = repoPermDao;
        this.skillService = skillService;
    }

    /**
     * Purely read-only check: writes no tables, advances no stage, marks no steps. The checkId is determined by
     * the onboarding, configuration version and conclusion; at customer confirmation the server recomputes and
     * re-verifies the current online status.
     */
    public Map<String, Object> check(long workspaceId, long userId, Map<String, Object> args) {
        Long onboardingId = WorkspaceOnboardingService.longArg(args, "onboardingId");
        if (onboardingId == null) {
            throw new BizException(ErrorCode.MCP_TOOL_ARGUMENT_INVALID);
        }
        WorkspaceOnboardingDO onboarding = onboardingService.require(workspaceId, userId, onboardingId);
        Evaluation evaluation = evaluate(onboarding);
        int configVersion = onboarding.getConfigVersion() == null ? 0 : onboarding.getConfigVersion();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("checkId", checkId(onboarding, evaluation.status()));
        result.put("onboardingId", String.valueOf(onboarding.getId()));
        result.put("configVersion", configVersion);
        result.put("checkedAt", new Date().toInstant().toString());
        result.put("status", evaluation.status());
        result.put("checks", evaluation.checks());
        result.put("gaps", evaluation.gaps());
        return result;
    }

    /** After the customer confirms the check result, the server re-verifies the version and online status before computing READY. */
    public Map<String, Object> confirm(long workspaceId, long userId, long onboardingId, String checkId) {
        WorkspaceOnboardingDO onboarding = onboardingService.require(workspaceId, userId, onboardingId);
        int configVersion = onboarding.getConfigVersion() == null ? 0 : onboarding.getConfigVersion();
        Evaluation evaluation = evaluate(onboarding);
        if (checkId == null || !checkId.equals(checkId(onboarding, evaluation.status()))) {
            throw BizException.keyed(ErrorCode.HARNESS_ONBOARDING_VERSION_CONFLICT,
                    "harness.readiness.check_mismatch", null, "The readiness result changed; run the check again.");
        }
        if (!PASS.equals(evaluation.status())) {
            throw BizException.keyed(ErrorCode.HARNESS_READINESS_BLOCKED, "harness.readiness.blocked",
                    null, "The readiness check did not pass.");
        }
        WorkspaceReadinessCheckDO record = new WorkspaceReadinessCheckDO();
        record.setTenantId(workspaceId);
        record.setWorkspaceId(workspaceId);
        record.setOnboardingId(onboarding.getId());
        record.setConfigVersion(configVersion);
        record.setStatus(evaluation.status());
        record.setEvidenceJson(JSON.toJSONString(evaluation.checks()));
        record.setCreatorId(userId);
        record.setCheckedAt(new Date());
        dao.insertCheck(record);
        onboardingService.recordAppliedConfig(onboarding, userId, java.util.Set.of("executorRuntime"), null);
        onboardingService.markReady(onboarding, userId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("onboardingId", String.valueOf(onboarding.getId()));
        result.put("stage", onboarding.getStage());
        result.put("configVersion", configVersion);
        result.put("checkId", checkId);
        result.put("checks", evaluation.checks());
        return result;
    }

    static String checkId(WorkspaceOnboardingDO onboarding, String status) {
        int configVersion = onboarding.getConfigVersion() == null ? 0 : onboarding.getConfigVersion();
        return HarnessPreviewService.sha256(onboarding.getId() + ":" + configVersion + ":" + status);
    }

    public Evaluation evaluate(WorkspaceOnboardingDO onboarding) {
        List<Map<String, Object>> checks = new ArrayList<>();
        List<String> gaps = new ArrayList<>();
        HarnessTemplate template = onboardingService.selectedTemplate(onboarding);
        if (template == null) {
            checks.add(check("template", BLOCKED, "No template selected yet"));
            return new Evaluation(BLOCKED, checks, List.of("No template selected yet"));
        }
        JSONObject draft = onboardingService.draft(onboarding);

        boolean initialized = !WorkspaceOnboardingService.STAGE_DRAFT.equals(onboarding.getStage())
                && !WorkspaceOnboardingService.STAGE_INITIALIZING.equals(onboarding.getStage());
        checks.add(check("initialization", initialized ? PASS : BLOCKED,
                initialized ? "Template initialized" : "Template initialization is not complete yet"));

        int unresolved = 0;
        JSONObject variables = draft.getJSONObject("variables");
        for (HarnessVariable variable : template.getVariables()) {
            JSONObject entry = variables == null ? null : variables.getJSONObject(variable.token());
            if (entry == null) {
                unresolved++;
                gaps.add(variable.label() + " is not filled in yet");
                continue;
            }
            if (Boolean.TRUE.equals(entry.getBoolean("notApplicable"))) {
                String reason = entry.getString("reason");
                if (reason == null || reason.isBlank()) {
                    unresolved++;
                    gaps.add(variable.label() + " is marked not applicable without a reason");
                }
                continue;
            }
            String value = entry.getString("value");
            if (value == null || value.isBlank() || value.contains("{{")) {
                unresolved++;
                gaps.add(variable.label() + " is not filled in yet or still has placeholders");
            }
        }
        checks.add(check("variables", unresolved == 0 ? PASS : BLOCKED,
                unresolved == 0 ? "All required variables are filled in or confirmed not applicable" : unresolved + " variable(s) incomplete"));

        JSONObject objects = draft.getJSONObject("objects");
        int missingSkills = 0;
        List<String> workspaceSkills = skillService.list(onboarding.getTenantId(), "SKILL", 1, 100).stream()
                .map(SkillVO::getName).toList();
        for (HarnessSkill skill : template.getSkills()) {
            if (!workspaceSkills.contains(skill.name())) {
                missingSkills++;
                gaps.add("Skill " + skill.name() + " is not in this workspace");
            }
        }
        checks.add(check("skills", missingSkills == 0 ? PASS : BLOCKED,
                missingSkills == 0 ? "All template Skills are imported" : missingSkills + " Skill(s) missing"));

        Map<String, Object> repositories = draft.getJSONObject("repositories") == null
                ? Map.of() : new LinkedHashMap<>(draft.getJSONObject("repositories"));
        int missingPermissions = 0;
        if (repositories.isEmpty()) {
            missingPermissions = -1;
            gaps.add("No project repository registered yet");
        } else {
            for (Map.Entry<String, Object> repo : repositories.entrySet()) {
                Long repoId = repo.getValue() instanceof Number number ? number.longValue() : null;
                if (repoId == null || repoId <= 0) {
                    continue;
                }
                for (HarnessAgent agent : template.getAgents()) {
                    String expected = catalog.repoPermissionFor(agent.roleCode());
                    if (expected == null) {
                        continue;
                    }
                    Long agentId = objectId(objects, "agents", agent.roleCode());
                    if (agentId == null) {
                        missingPermissions++;
                        gaps.add("Agent " + agent.name() + " has not been created yet");
                        continue;
                    }
                    AgentVO agentVO = agentService.get(agentId, onboarding.getTenantId());
                    if (agentVO.getOnlineVersionId() == null) {
                        missingPermissions++;
                        gaps.add(agent.name() + " has no published online version yet");
                        continue;
                    }
                    AgentRepoPermDO perm = repoPermDao.listByVersion(agentVO.getOnlineVersionId()).stream()
                            .filter(item -> repoId.equals(item.getRepoId()))
                            .findFirst().orElse(null);
                    if (perm == null || perm.getPermLevel() == null
                            || !perm.getPermLevel().equalsIgnoreCase(expected)) {
                        missingPermissions++;
                        gaps.add(repo.getKey() + " is missing " + expected + " permission for " + agent.roleCode());
                    }
                }
            }
        }
        checks.add(check("repoPermissions", missingPermissions == 0 ? PASS : BLOCKED,
                missingPermissions == 0 ? "Repository permissions are in effect" : "Repository permissions are not fully in effect"));

        int offline = 0;
        for (HarnessAgent agent : template.getAgents()) {
            Long agentId = objectId(objects, "agents", agent.roleCode());
            if (agentId == null) {
                offline++;
                gaps.add("Agent " + agent.name() + " has not been created yet");
                continue;
            }
            String executorName = agent.name() + catalog.manifest().executorDefaults().nameSuffix();
            ExecutorVO executor = executorService.listByAgent(agentId, onboarding.getTenantId()).stream()
                    .filter(item -> executorName.equals(item.getName()))
                    .findFirst().orElse(null);
            if (executor == null || !"ONLINE".equals(executor.getStatus())) {
                offline++;
                gaps.add("The default executor of agent " + agent.name() + " is not online");
            }
        }
        checks.add(check("executors", offline == 0 ? PASS : BLOCKED,
                offline == 0 ? "All default executors are online" : offline + " default executor(s) not online"));

        JSONObject evidence = draft.getJSONObject("evidence");
        boolean gitAccess = evidence != null && truthy(evidence.get("gitAccess"));
        boolean runtimeEnvironment = evidence != null && truthy(evidence.get("runtimeEnvironment"));
        boolean evidencePresent = gitAccess && runtimeEnvironment;
        if (!gitAccess) {
            gaps.add("Missing evidence of Git read-only access");
        }
        if (!runtimeEnvironment) {
            gaps.add("Missing evidence of execution environment readiness");
        }
        checks.add(check("accessEvidence", evidencePresent ? PASS : UNKNOWN,
                evidencePresent ? "Access and runtime environment evidence is valid" : "Access or runtime environment evidence is unknown"));

        boolean allPass = checks.stream().allMatch(item -> PASS.equals(item.get("status"))
                || NOT_APPLICABLE.equals(item.get("status")));
        boolean anyBlocked = checks.stream().anyMatch(item -> BLOCKED.equals(item.get("status")));
        String status = allPass ? PASS : (anyBlocked ? BLOCKED : UNKNOWN);
        return new Evaluation(status, checks, gaps);
    }

    private boolean truthy(Object value) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        if (value instanceof Map<?, ?> map) {
            return Boolean.TRUE.equals(map.get("valid"));
        }
        return false;
    }

    private Long objectId(JSONObject objects, String section, String key) {
        if (objects == null) {
            return null;
        }
        JSONObject group = objects.getJSONObject(section);
        if (group == null) {
            return null;
        }
        Object value = group.get(key);
        return value instanceof Number number ? number.longValue() : null;
    }

    private Map<String, Object> check(String id, String status, String detail) {
        Map<String, Object> check = new LinkedHashMap<>();
        check.put("id", id);
        check.put("status", status);
        check.put("detail", detail);
        check.put("checkedAt", new Date().toInstant().toString());
        return check;
    }

    public record Evaluation(String status, List<Map<String, Object>> checks, List<String> gaps) {
    }
}
