package com.aliyun.autowonder.workspace.guide;

import com.aliyun.autowonder.workspace.event.WorkspaceCreatedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Registers guide eligibility for the creator after the workspace creation commits. Registration
 * is only prerequisite data for the guide entry; a failure is logged and must never surface as an
 * error for the already-committed workspace creation.
 */
@Component
public class WorkspaceGuideRegistrationListener {

    private static final Logger log = LoggerFactory.getLogger(WorkspaceGuideRegistrationListener.class);

    private final WorkspaceGuideService guideService;

    public WorkspaceGuideRegistrationListener(WorkspaceGuideService guideService) {
        this.guideService = guideService;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onWorkspaceCreated(WorkspaceCreatedEvent event) {
        try {
            guideService.registerEligibility(event.workspaceId(), event.ownerUserId());
        } catch (RuntimeException registrationFailure) {
            log.warn("Failed to register workspace guide eligibility for workspace {}",
                    event.workspaceId(), registrationFailure);
        }
    }
}
