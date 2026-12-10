package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.sdlc.SdlcStepDO;
import com.aliyun.autowonder.sdlc.SdlcStepDao;
import com.aliyun.autowonder.statemachine.StatusNodeDao;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import com.aliyun.autowonder.workitem.WorkitemService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Dispatch completion no longer drives SDLC routing.
 *
 * SDLC is an agent-internal workflow/runbook. TASK_RESULT closes the current
 * dispatch. Any next owner is requested explicitly by the executor through
 * TASK_HANDOFF or platform APIs, according to the SDLC step instructions.
 *
 * Auto-advance on delivery start (work item #55395 spec 3.3, the only automatic transition) is a work item
 * status management responsibility, not SDLC routing: when a dispatch starts executing, {@link #onDeliveryStart}
 * advances work items still in the INIT category to the template's first IN_PROGRESS node; neither execution
 * success nor failure changes the business status.
 */
@Component
public class SdlcDriver {

    private static final Logger log = LoggerFactory.getLogger(SdlcDriver.class);

    private final WorkitemDao workitemDao;
    private final SdlcStepDao stepDao;
    private final WorkitemService workitemService;

    public SdlcDriver(WorkitemDao workitemDao, WorkitemService workitemService,
            SdlcStepDao stepDao, StatusNodeDao nodeDao, AgentRoleResolver roleResolver) {
        this.workitemDao = workitemDao;
        this.workitemService = workitemService;
        this.stepDao = stepDao;
    }

    /**
     * Auto-advance entry point when a dispatch starts executing (delivered to the executor). The main delivery
     * flow cannot afford failures here: advance exceptions are only logged and never affect the dispatch itself.
     */
    public void onDeliveryStart(Long tenantId, Long workitemId) {
        if (tenantId == null || workitemId == null) {
            return;
        }
        try {
            workitemService.autoAdvanceOnDeliveryStart(tenantId, workitemId);
        } catch (RuntimeException e) {
            log.warn("workitem delivery-start auto-advance failed workitemId={}", workitemId, e);
        }
    }

    public DriveResult onSuccess(long tenantId, long workitemId, long currentStepId) {
        log.info("sdlc onSuccess stop workitemId={} stepId={}", workitemId, currentStepId);
        return validatedStop(tenantId, workitemId, currentStepId);
    }

    public DriveResult onFail(long tenantId, long workitemId, long currentStepId) {
        log.info("sdlc onFail stop workitemId={} stepId={}", workitemId, currentStepId);
        return validatedStop(tenantId, workitemId, currentStepId);
    }

    private DriveResult validatedStop(long tenantId, long workitemId, long currentStepId) {
        WorkitemDO w = workitemDao.findById(workitemId);
        SdlcStepDO s = stepDao.findById(currentStepId);
        if (w == null || tenantId != w.getTenantId() || s == null || tenantId != s.getTenantId()) {
            return DriveResult.stop();
        }
        return DriveResult.stop();
    }
}
