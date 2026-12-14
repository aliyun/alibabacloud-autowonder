package com.aliyun.autowonder.evolution;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import org.junit.jupiter.api.Test;
import org.springframework.core.annotation.AnnotatedElementUtils;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

class EvolutionLeanControllerPermissionTest {

    @Test
    void leanEvolutionEndpointsUseWorkspaceAccessLevels() throws Exception {
        assertAccess(BayesianEvidenceController.class.getMethod("record", BayesianEvidenceCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "record Bayesian evidence");
        assertAccess(BayesianEvidenceController.class.getMethod("recordEvent", EvidenceLedgerEventCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "record an evolution evidence event");
        assertAccess(BayesianEvidenceController.class.getMethod("triggerCheck", BayesianTriggerCheckRequest.class),
                WorkspaceAccessLevel.READ_WRITE, "check evolution trigger conditions");
        assertAccess(EvolutionGateRunController.class.getMethod("record", EvolutionGateRunCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "record an evolution gate run");
        assertAccess(EvolutionRunController.class.getMethod("run", EvolutionRunCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "execute an evolution run");
        assertAccess(EvolutionAutomationController.class.getMethod("orchestrate", EvolutionOrchestrateCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "orchestrate evolution automation");
        assertAccess(EvolutionAutomationController.class.getMethod("executeReplay", EvolutionReplayExecuteCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "run an evolution replay");
        assertAccess(EvolutionAutomationController.class.getMethod(
                        "postprocessCanary", EvolutionCanaryPostprocessCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "process evolution canary results");
        assertAccess(EvolutionTrialController.class.getMethod(
                        "start", Long.class, EvolutionTrialStartRequest.class),
                WorkspaceAccessLevel.READ_WRITE, "start an evolution trial");
        assertAccess(EvolutionTrialController.class.getMethod(
                        "recordOutcome", Long.class, EvolutionTrialEvidenceCommand.class),
                WorkspaceAccessLevel.READ_WRITE, "record evolution trial results");
        assertAccess(EvolutionTrialController.class.getMethod("decide", Long.class),
                WorkspaceAccessLevel.READ_WRITE, "decide an evolution trial");
        assertAccess(EvolutionRollbackController.class.getMethod("rollback", Long.class),
                WorkspaceAccessLevel.READ_WRITE, "roll back evolution changes");
        assertAccess(EvolutionAdminController.class.getMethod("overview", Integer.class),
                WorkspaceAccessLevel.READ_ONLY, "view evolution administration information");
        assertAccess(EvolutionAdminController.class.getMethod(
                        "assetManifest", String.class, String.class, Integer.class),
                WorkspaceAccessLevel.READ_ONLY, "view evolution administration information");
    }

    private void assertAccess(
            java.lang.reflect.Method method, WorkspaceAccessLevel expectedLevel, String expectedAction) {
        RequireWorkspaceAccess access =
                AnnotatedElementUtils.findMergedAnnotation(method, RequireWorkspaceAccess.class);
        if (access == null) {
            access = AnnotatedElementUtils.findMergedAnnotation(
                    method.getDeclaringClass(), RequireWorkspaceAccess.class);
        }
        assertNotNull(access, method.getName() + " should require workspace access");
        assertEquals(expectedLevel, access.value(), method.getName());
        assertEquals(expectedAction, access.action(), method.getName());
    }
}
