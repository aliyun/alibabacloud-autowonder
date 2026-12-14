package com.aliyun.autowonder.scheduledtask;

import com.aliyun.autowonder.agent.AgentDO;
import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.squad.SquadDO;
import com.aliyun.autowonder.squad.SquadDao;
import com.aliyun.autowonder.squad.SquadMemberDO;
import com.aliyun.autowonder.squad.SquadMemberDao;

import java.nio.charset.StandardCharsets;
import java.util.Set;

public class ScheduledTaskValidator {

    private static final int MAX_NAME_CHARS = 256;
    private static final int MAX_INSTRUCTION_BYTES = 16_777_215;
    private static final Set<String> SESSION_MODES = Set.of("ISOLATED", "CONTINUOUS");
    private static final Set<String> OVERLAP_POLICIES = Set.of("SKIP", "QUEUE", "ALLOW");
    private static final Set<String> MISFIRE_POLICIES = Set.of("FIRE_LATEST", "FIRE_ALL", "SKIP_ALL");

    private final SquadDao squadDao;
    private final SquadMemberDao memberDao;
    private final AgentDao agentDao;

    public ScheduledTaskValidator(SquadDao squadDao, SquadMemberDao memberDao, AgentDao agentDao) {
        this.squadDao = squadDao;
        this.memberDao = memberDao;
        this.agentDao = agentDao;
    }

    public void validate(ScheduledTaskDO task, long workspaceId, ScheduledTaskSchedule schedule) {
        validateDefinition(task, schedule);
        validateReferences(task, workspaceId);
    }

    public static void validateDefinition(ScheduledTaskDO task, ScheduledTaskSchedule schedule) {
        if (task == null || schedule == null) {
            fail("scheduled_task.validation.definition_required", "Task definition is required");
        }
        if (isBlank(task.getName()) || task.getName().length() > MAX_NAME_CHARS) {
            fail("scheduled_task.validation.name_invalid", "Task name is required and must not exceed 256 characters", MAX_NAME_CHARS);
        }
        if (isBlank(task.getInstructionMd())
                || task.getInstructionMd().getBytes(StandardCharsets.UTF_8).length > MAX_INSTRUCTION_BYTES) {
            fail("scheduled_task.validation.instruction_invalid", "Task instruction is required and must not exceed the size limit");
        }
        if (!positive(task.getSquadId()) || !positive(task.getInitialAgentId())) {
            fail("scheduled_task.validation.assignment_ids_positive", "Squad and initial Agent IDs must be positive");
        }
        validateSchedule(task, schedule);
        validateModes(task.getSessionMode(), task.getOverlapPolicy());
        if (!MISFIRE_POLICIES.contains(task.getMisfirePolicy())) {
            fail("scheduled_task.validation.misfire_policy_invalid", "misfirePolicy is invalid");
        }
        if (task.getStartDeadlineSeconds() == null || task.getStartDeadlineSeconds() <= 0) {
            fail("scheduled_task.validation.start_deadline_positive", "startDeadlineSeconds must be positive");
        }
        if (task.getAffinityTimeoutSeconds() == null) {
            fail("scheduled_task.validation.affinity_timeout_required", "affinityTimeoutSeconds is required");
        }
        if ("CONTINUOUS".equals(task.getSessionMode())
                && task.getAffinityTimeoutSeconds() <= 0) {
            fail("scheduled_task.validation.continuous_affinity_positive", "affinityTimeoutSeconds must be positive in CONTINUOUS mode");
        }
    }

    public static void validateModes(String sessionMode, String overlapPolicy) {
        if (!SESSION_MODES.contains(sessionMode)) {
            fail("scheduled_task.validation.session_mode_invalid", "sessionMode is invalid");
        }
        if (!OVERLAP_POLICIES.contains(overlapPolicy)) {
            fail("scheduled_task.validation.overlap_policy_invalid", "overlapPolicy is invalid");
        }
        if ("CONTINUOUS".equals(sessionMode) && "ALLOW".equals(overlapPolicy)) {
            fail("scheduled_task.validation.continuous_parallel_forbidden", "CONTINUOUS mode cannot run in parallel");
        }
    }

    private static void validateSchedule(ScheduledTaskDO task, ScheduledTaskSchedule schedule) {
        if (isBlank(task.getTimezone())) {
            fail("scheduled_task.validation.timezone_required", "timezone is required");
        }
        if ("ONCE".equals(task.getScheduleType())) {
            if (task.getRunAt() == null || !isBlank(task.getCronExpression())) {
                fail("scheduled_task.validation.once_fields_invalid", "ONCE requires only runAt");
            }
            schedule.validate("0 0 0 * * *", task.getTimezone());
            return;
        }
        if ("CRON".equals(task.getScheduleType())) {
            if (isBlank(task.getCronExpression()) || task.getRunAt() != null) {
                fail("scheduled_task.validation.cron_fields_invalid", "CRON requires only cronExpression");
            }
            schedule.validate(task.getCronExpression(), task.getTimezone());
            return;
        }
        fail("scheduled_task.validation.schedule_type_invalid", "scheduleType supports only ONCE/CRON");
    }

    private void validateReferences(ScheduledTaskDO task, long workspaceId) {
        SquadDO squad = squadDao.findById(task.getSquadId());
        if (squad == null || !sameWorkspace(squad.getTenantId(), workspaceId)
                || Integer.valueOf(1).equals(squad.getIsDeleted())) {
            fail("scheduled_task.validation.squad_unavailable", "Squad does not exist or does not belong to the current workspace");
        }

        AgentDO agent = agentDao.findById(task.getInitialAgentId());
        if (agent == null || !sameWorkspace(agent.getTenantId(), workspaceId)
                || Integer.valueOf(1).equals(agent.getIsDeleted()) || agent.getOnlineVersionId() == null) {
            fail("scheduled_task.validation.initial_agent_unavailable", "Initial Agent does not exist, is offline, or does not belong to the current workspace");
        }

        SquadMemberDO member = memberDao.findBySquadAndAgent(task.getSquadId(), task.getInitialAgentId());
        if (member == null || !sameWorkspace(member.getTenantId(), workspaceId)
                || !task.getSquadId().equals(member.getSquadId())
                || !task.getInitialAgentId().equals(member.getAgentId())) {
            fail("scheduled_task.validation.initial_agent_not_member", "Initial Agent is not a member of this squad");
        }
    }

    private static boolean positive(Long value) {
        return value != null && value > 0;
    }

    private static boolean sameWorkspace(Long actual, long expected) {
        return actual != null && actual == expected;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static void fail(String key, String message, Object... args) {
        throw BizException.keyed(ErrorCode.SCHEDULED_TASK_VALIDATION_FAILED, key, args, message);
    }
}
