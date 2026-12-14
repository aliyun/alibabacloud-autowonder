package com.aliyun.autowonder.mcp;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.mcp.dto.PlatformSkillVO;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.Set;

@Component
public class PlatformSkillCatalog {
    public static final String ONBOARDING_SKILL_ID = "initialize-autowonder-workspace";
    public static final String OPTIMIZER_SKILL_ID = "optimize-squad-workflow";
    public static final String USER_DIRECTORY_SKILL_ID = "autowonder-user-directory";
    public static final String WORKBENCH_CREATE_SKILL_ID = "autowonder-workbench-create-workitem";
    /**
     * The standard business type for official platform Skills. kind=codex-skill inside installSpec is an executor
     * protocol field, not the same field as the persisted business type; do not mix them.
     */
    public static final String PLATFORM_SKILL_TYPE = "SKILL";
    /** Legacy persisted type, used only to recognize and reuse existing customer records; new installations always write PLATFORM_SKILL_TYPE. */
    public static final String LEGACY_PLATFORM_SKILL_TYPE = "CODEX_SKILL";
    private final List<PlatformSkillVO> skills = List.of(
            skill("autowonder-workitem-operator", PLATFORM_SKILL_TYPE, "AutoWonder Workitem Operator",
                    "Create, inspect, update, assign, comment, watch, pause, resume and transition AutoWonder workitems "
                            + "through MCP tools, including timeline, participant and delivery-progress reads.",
                    List.of("autowonder.create_workitem", "autowonder.list_workitems",
                            "autowonder.get_workitem", "autowonder.add_workitem_comment",
                            "autowonder.list_workitem_comments", "autowonder.update_workitem",
                            "autowonder.update_workitem_tags",
                            "autowonder.delete_workitem", "autowonder.assign_workitem",
                            "autowonder.transition_workitem", "autowonder.pause_workitem",
                            "autowonder.resume_workitem", "autowonder.workitem_cli_upload_token",
                            "autowonder.workitem_cli_download_token",
                            "autowonder.start_workitem_clarification", "autowonder.watch_workitem",
                            "autowonder.list_workitem_watchers", "autowonder.get_workitem_timeline",
                            "autowonder.get_workitem_participants",
                            "autowonder.get_workitem_delivery_progress")),
            skill("autowonder-sdlc-manager", PLATFORM_SKILL_TYPE, "AutoWonder SDLC Manager",
                    "Manage AutoWonder SDLC flows, steps, enablement and workitem status templates.",
                    List.of("autowonder.create_sdlc", "autowonder.list_sdlcs", "autowonder.get_sdlc",
                            "autowonder.update_sdlc", "autowonder.delete_sdlc", "autowonder.add_sdlc_step",
                            "autowonder.update_sdlc_step", "autowonder.delete_sdlc_step",
                            "autowonder.reorder_sdlc_steps", "autowonder.enable_sdlc",
                            "autowonder.disable_sdlc", "autowonder.list_status_templates",
                            "autowonder.get_status_template")),
            skill("autowonder-agent-manager", PLATFORM_SKILL_TYPE, "AutoWonder Digital Worker Manager",
                    "Create, update, list and inspect AutoWonder digital workers from MCP clients, including memory and "
                            + "environment-variable bindings on the editing draft.",
                    List.of("autowonder.create_agent", "autowonder.update_agent",
                            "autowonder.list_agents", "autowonder.get_agent",
                            "autowonder.bind_agent_memories", "autowonder.unbind_agent_memories",
                            "autowonder.bind_agent_environment_variables",
                            "autowonder.unbind_agent_environment_variables")),
            skill("autowonder-project-navigator", PLATFORM_SKILL_TYPE, "AutoWonder Project Navigator",
                    "List AutoWonder projects available to the token owner before selecting an MCP workspace.",
                    List.of("autowonder.list_projects")),
            skill(USER_DIRECTORY_SKILL_ID, PLATFORM_SKILL_TYPE, "AutoWonder User and Member Information",
                    "Query the token owner's personal profile and workspace membership, and list the human "
                            + "members of a workspace through MCP tools.",
                    List.of("autowonder.get_current_user", "autowonder.get_workspace_membership",
                            "autowonder.list_workspace_members")),
            skill("autowonder-skill-manager", PLATFORM_SKILL_TYPE, "AutoWonder Skill Manager",
                    "Manage skills, MCP server records and plugin records, upload Skill packages, browse and download "
                            + "package files, test MCP connections, install reusable AutoWonder platform skills, and "
                            + "organize skills with project-level categories.",
                    List.of("autowonder.list_platform_skills", "autowonder.install_platform_skill",
                            "autowonder.create_skill", "autowonder.list_skills", "autowonder.get_skill",
                            "autowonder.update_skill", "autowonder.delete_skill",
                            "autowonder.inspect_skill_package", "autowonder.upload_skill_package",
                            "autowonder.create_skill_from_package", "autowonder.update_skill_package",
                            "autowonder.list_skill_package_files", "autowonder.get_skill_package_file",
                            "autowonder.download_skill_package", "autowonder.test_skill_connection",
                            "autowonder.list_categories", "autowonder.get_category",
                            "autowonder.create_category", "autowonder.update_category",
                            "autowonder.delete_category", "autowonder.set_skill_category",
                            "autowonder.batch_set_skill_category")),
            skill("autowonder-scheduled-task-operator", PLATFORM_SKILL_TYPE, "AutoWonder Scheduled Task Operator",
                    "Create, inspect, update, delete and transition 7x24 scheduled tasks and their runs through MCP tools.",
                    List.of("autowonder.create_scheduled_task", "autowonder.list_scheduled_tasks",
                            "autowonder.get_scheduled_task", "autowonder.update_scheduled_task",
                            "autowonder.transition_scheduled_task", "autowonder.delete_scheduled_task",
                            "autowonder.get_scheduled_task_run", "autowonder.list_scheduled_task_runs",
                            "autowonder.add_scheduled_task_run_comment")),
            skill(WORKBENCH_CREATE_SKILL_ID, PLATFORM_SKILL_TYPE, "AutoWonder Workbench Smart Workitem Creation",
                    "Create work items through Chief conversations in the personal workbench: collect goals, search and check for duplicates, "
                            + "verify code as needed, generate a draft, then after a single frozen-parameter confirmation create via the existing create_workitem capability, with optional assignment and launch.",
                    List.of("autowonder.create_workitem", "autowonder.list_workitems",
                            "autowonder.get_workitem", "autowonder.list_workitem_comments",
                            "autowonder.add_workitem_comment", "autowonder.assign_workitem",
                            "autowonder.list_squads", "autowonder.get_squad",
                            "autowonder.list_agents", "autowonder.get_agent",
                            "autowonder.list_repos", "autowonder.get_repo")),
            skill(OPTIMIZER_SKILL_ID, PLATFORM_SKILL_TYPE, "AutoWonder Squad Efficiency and Cost Optimization",
                    "Use when optimizing squad workflow efficiency, credits cost, repeated failures, conflicting configuration or stale memory. Squad efficiency, cost, and anomaly optimization.",
                    List.of("autowonder.list_squads", "autowonder.get_squad", "autowonder.list_workitems",
                            "autowonder.get_workitem", "autowonder.get_delivery_recovery",
                            "autowonder.get_dispatch_activities", "autowonder.get_dispatch_runtime_trace",
                            "autowonder.get_dispatch_turn", "autowonder.get_dispatch_observation",
                            "autowonder.get_dispatch_diagnostics", "autowonder.read_dispatch_diagnostic",
                            "autowonder.get_agent", "autowonder.get_agent_version_status", "autowonder.get_agent_version",
                            "autowonder.get_sdlc", "autowonder.get_skill", "autowonder.inspect_skill_package",
                            "autowonder.search_memories", "autowonder.get_memory",
                            "autowonder.get_workitem_delivery_progress", "autowonder.get_workitem_timeline",
                            "autowonder.get_workitem_participants",
                            "autowonder.get_executor_model_upgrade_policy")),
            skill(ONBOARDING_SKILL_ID, PLATFORM_SKILL_TYPE, "AutoWonder Workspace Initialization",
                    "Complete the current workspace's initialization in AutoWonder Chief: initialize delivery templates, guide configuration of project variables, "
                            + "deploy Skills, repository permissions and executors, until the workspace is ready to create work item deliveries.",
                    List.of("autowonder.list_harness_templates", "autowonder.get_harness_template",
                            "autowonder.prepare_workspace_onboarding", "autowonder.get_workspace_onboarding",
                            "autowonder.preview_workspace_initialization", "autowonder.initialize_workspace",
                            "autowonder.get_workspace_initialization", "autowonder.resume_workspace_initialization",
                            "autowonder.preview_harness_initialization", "autowonder.initialize_harness",
                            "autowonder.get_harness_initialization", "autowonder.resume_harness_initialization",
                            "autowonder.preview_workspace_configuration",
                            "autowonder.apply_workspace_configuration",
                            "autowonder.get_workspace_configuration", "autowonder.resume_workspace_configuration",
                            "autowonder.check_workspace_readiness"))
    );

    /** Package resources for official multi-file Skills come from the server-side resource directory; installation goes through the existing package upload capability. */
    private static final Set<String> BUNDLED_PACKAGE_SKILLS = Set.of(ONBOARDING_SKILL_ID);

    public static boolean hasBundledPackage(String id) {
        return BUNDLED_PACKAGE_SKILLS.contains(id);
    }

    /** Same source documents are embedded into Chief's generated skill; no local links are left unresolved. */
    private static String optimizerInstructions() {
        StringBuilder instructions = new StringBuilder("The full body and referenced documents of this Skill follow.\n");
        for (String path : List.of("SKILL.md", "references/collect.md", "references/analyze.md",
                "references/report-and-apply.md")) {
            try (var input = new org.springframework.core.io.ClassPathResource(
                    "skills/optimize-squad-workflow/" + path).getInputStream()) {
                instructions.append("\n## Embedded document: ").append(path).append("\n\n")
                        .append(new String(input.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            } catch (java.io.IOException failure) {
                throw new IllegalStateException("Chief optimizer instructions unavailable: " + path, failure);
            }
        }
        return instructions.toString();
    }

    public List<PlatformSkillVO> list() {
        return skills;
    }

    public PlatformSkillVO get(String id) {
        return skills.stream()
                .filter(skill -> skill.getId().equals(id))
                .findFirst()
                .orElseThrow(() -> new BizException(ErrorCode.SKILL_NOT_FOUND));
    }

    /** Chief's official capabilities generate the Skill directly; it must carry the body, not just a catalog summary. */
    private static String onboardingInstructions() {
        StringBuilder instructions = new StringBuilder(
                "The full rules and referenced documents of this Skill follow. Relative document links correspond to the same-named sections below; no additional local reads are needed.\n");
        for (String path : List.of("SKILL.md", "var.md", "references/repository-intake.md",
                "references/platform-contract.md")) {
            try (var input = new org.springframework.core.io.ClassPathResource("harness/skill/" + path)
                    .getInputStream()) {
                instructions.append("\n## Embedded document: ").append(path).append("\n\n")
                        .append(new String(input.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            } catch (java.io.IOException failure) {
                throw new IllegalStateException("Chief onboarding instructions unavailable: " + path, failure);
            }
        }
        return instructions.toString();
    }

    /** Workbench smart-create body: only bounded search and confirmation; all writes reuse existing MCP tools. */
    private static String workbenchCreateInstructions() {
        try (var input = new org.springframework.core.io.ClassPathResource(
                "skills/autowonder-workbench-create-workitem/SKILL.md").getInputStream()) {
            return new String(input.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
        } catch (java.io.IOException failure) {
            throw new IllegalStateException("Chief workbench create instructions unavailable", failure);
        }
    }

    private static PlatformSkillVO skill(String id, String type, String name, String description, List<String> tools) {
        String spec = JSON.toJSONString(Map.of(
                "kind", "codex-skill",
                "id", id,
                "mcpServer", "autowonder",
                "tools", tools,
                "instructions", WORKBENCH_CREATE_SKILL_ID.equals(id) ? workbenchCreateInstructions()
                        : ONBOARDING_SKILL_ID.equals(id) ? onboardingInstructions()
                        : OPTIMIZER_SKILL_ID.equals(id) ? optimizerInstructions() : description));
        return new PlatformSkillVO(id, type, name, description, spec);
    }
}
