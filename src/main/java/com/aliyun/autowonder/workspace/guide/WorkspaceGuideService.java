package com.aliyun.autowonder.workspace.guide;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.mcp.PlatformSkillCatalog;
import com.aliyun.autowonder.mcp.dto.PlatformSkillVO;
import com.aliyun.autowonder.user.UserSettingService;
import com.aliyun.autowonder.user.dto.UserSettingVO;
import com.aliyun.autowonder.workspace.guide.dto.SkipWorkspaceGuideRequest;
import com.aliyun.autowonder.workspace.guide.dto.UpdateWorkspaceGuideRequest;
import com.aliyun.autowonder.workspace.guide.dto.WorkspaceGuideVO;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * New-workspace Chief initialization guide. Eligibility comes from the record registered at
 * workspace creation; progress is isolated by workspace_id + user_id, and every write carries an
 * optimistic-lock version so a late tab request never overwrites newer progress.
 */
@Service
public class WorkspaceGuideService {

    /** Account-level permanent dismissal preference; stored in user settings separately from a plain skip, effective across devices. */
    public static final String DISABLE_SETTING_KEY = "workspace_guide.disabled";
    /** The workspace initialization Skill from 57450; capability is decided by whether the platform skill catalog already includes it, never guessed from work item status. */
    static final String INITIALIZATION_SKILL_ID = "initialize-autowonder-workspace";

    static final int MAX_STAGE = 4;
    static final int MAX_SUBSTEP = 5;

    private final WorkspaceGuideProgressDao guideDao;
    private final UserSettingService userSettingService;
    private final PlatformSkillCatalog platformSkillCatalog;

    public WorkspaceGuideService(WorkspaceGuideProgressDao guideDao,
                                 UserSettingService userSettingService,
                                 PlatformSkillCatalog platformSkillCatalog) {
        this.guideDao = guideDao;
        this.userSettingService = userSettingService;
        this.platformSkillCatalog = platformSkillCatalog;
    }

    /** Registers eligibility for the creator after the workspace creation transaction commits; duplicate registrations are absorbed by the unique key. */
    public void registerEligibility(long workspaceId, long userId) {
        WorkspaceGuideProgressDO row = new WorkspaceGuideProgressDO();
        row.setWorkspaceId(workspaceId);
        row.setUserId(userId);
        row.setStatus(WorkspaceGuideStatus.PENDING.name());
        row.setStage(1);
        row.setSubstep(0);
        row.setCreatorId(userId);
        row.setModifierId(userId);
        guideDao.insertIfAbsent(row);
    }

    /** Reads eligibility and progress. Only an account-preference read failure is converted into a dedicated error code and propagated, so the frontend shows a non-blocking retry instead of a forced dialog. */
    public WorkspaceGuideVO get(long workspaceId, long userId) {
        WorkspaceGuideProgressDO row = guideDao.findByWorkspaceAndUser(workspaceId, userId);
        WorkspaceGuideVO vo = new WorkspaceGuideVO();
        vo.setCapabilityReady(capabilityReady());
        if (row == null || row.getUserId() == null || row.getUserId() != userId) {
            return vo;
        }
        vo.setGloballyDisabled(globallyDisabled(userId));
        vo.setEligible(true);
        vo.setStatus(row.getStatus());
        vo.setStage(row.getStage());
        vo.setSubstep(row.getSubstep());
        vo.setConversationId(row.getConversationId());
        vo.setClientMessageId(row.getClientMessageId());
        vo.setVersion(row.getVersion());
        return vo;
    }

    /**
     * Advances a stage or substep. Forward-only: a stage may jump at most one level and substeps
     * must not regress; the same stage/substep may backfill the conversation and dedup id
     * (reserved before sending), and stage 4 may be set to COMPLETED.
     */
    @Transactional
    public WorkspaceGuideVO advance(long workspaceId, long userId, UpdateWorkspaceGuideRequest req) {
        if (req == null || req.getStatus() == null || req.getStage() == null
                || req.getSubstep() == null || req.getVersion() == null) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        WorkspaceGuideProgressDO current = requireRow(workspaceId, userId);
        WorkspaceGuideStatus currentStatus = statusOf(current);
        if (currentStatus.terminal()) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        WorkspaceGuideStatus targetStatus = WorkspaceGuideStatus.from(req.getStatus());
        if (targetStatus == null || targetStatus == WorkspaceGuideStatus.PENDING
                || targetStatus == WorkspaceGuideStatus.SKIPPED) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        int stage = req.getStage();
        int substep = req.getSubstep();
        if (stage < 1 || stage > MAX_STAGE || substep < 0 || substep > MAX_SUBSTEP) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        int currentStage = current.getStage() == null ? 1 : current.getStage();
        int currentSubstep = current.getSubstep() == null ? 0 : current.getSubstep();
        if (stage < currentStage || (stage == currentStage && substep < currentSubstep)) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        if (stage > currentStage + 1) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        if (targetStatus == WorkspaceGuideStatus.COMPLETED && stage != MAX_STAGE) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        if (req.getVersion() < 0) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        Long conversationId = req.getConversationId() != null ? req.getConversationId() : current.getConversationId();
        String clientMessageId = req.getClientMessageId() != null ? req.getClientMessageId() : current.getClientMessageId();
        int updated = guideDao.updateProgress(current.getId(), req.getVersion(), targetStatus.name(),
                stage, substep, conversationId, clientMessageId, userId);
        if (updated != 1) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_VERSION_CONFLICT);
        }
        return get(workspaceId, userId);
    }

    /** A plain skip only changes the current workspace's record; when already skipped it returns idempotently without touching the version. */
    @Transactional
    public WorkspaceGuideVO skip(long workspaceId, long userId, SkipWorkspaceGuideRequest req) {
        WorkspaceGuideProgressDO current = requireRow(workspaceId, userId);
        WorkspaceGuideStatus currentStatus = statusOf(current);
        if (currentStatus == WorkspaceGuideStatus.COMPLETED) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        if (currentStatus == WorkspaceGuideStatus.SKIPPED) {
            return get(workspaceId, userId);
        }
        if (req == null || req.getVersion() == null || req.getVersion() < 0) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        int stage = current.getStage() == null ? 1 : current.getStage();
        int substep = current.getSubstep() == null ? 0 : current.getSubstep();
        int updated = guideDao.updateProgress(current.getId(), req.getVersion(),
                WorkspaceGuideStatus.SKIPPED.name(), stage, substep,
                current.getConversationId(), current.getClientMessageId(), userId);
        if (updated != 1) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_VERSION_CONFLICT);
        }
        return get(workspaceId, userId);
    }

    private WorkspaceGuideProgressDO requireRow(long workspaceId, long userId) {
        WorkspaceGuideProgressDO row = guideDao.findByWorkspaceAndUser(workspaceId, userId);
        if (row == null || row.getUserId() == null || row.getUserId() != userId) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_NOT_ELIGIBLE);
        }
        return row;
    }

    private WorkspaceGuideStatus statusOf(WorkspaceGuideProgressDO current) {
        WorkspaceGuideStatus status = WorkspaceGuideStatus.from(current.getStatus());
        if (status == null) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_STATE_INVALID);
        }
        return status;
    }

    /**
     * Account-preference read failures are normalized to a single error code so the frontend can
     * tell them apart from guide-table, authorization, and network failures; the original
     * exception is kept as the cause so no diagnostic information is lost.
     */
    private boolean globallyDisabled(long userId) {
        UserSettingVO setting;
        try {
            setting = userSettingService.get(userId, DISABLE_SETTING_KEY);
        } catch (RuntimeException preferenceFailure) {
            throw new BizException(ErrorCode.WORKSPACE_GUIDE_PREFERENCE_UNAVAILABLE, preferenceFailure);
        }
        String value = setting == null ? null : setting.getValueJson();
        return value != null && "true".equalsIgnoreCase(value.trim());
    }

    private boolean capabilityReady() {
        for (PlatformSkillVO skill : platformSkillCatalog.list()) {
            if (INITIALIZATION_SKILL_ID.equals(skill.getId())) {
                return true;
            }
        }
        return false;
    }
}
