package com.aliyun.autowonder.notification;

import org.junit.jupiter.api.Test;
import java.util.Locale;

import static org.assertj.core.api.Assertions.assertThat;

class WorkspaceAccessNotifyTextTest {

    @Test
    void safeReturnsEmptyForNullAndPassesThroughOtherwise() {
        assertThat(WorkspaceAccessNotifyText.safe(null)).isEmpty();
        assertThat(WorkspaceAccessNotifyText.safe("Nebula Workshop")).isEqualTo("Nebula Workshop");
    }

    @Test
    void workspaceLabelFallsBackForNullBlankAndWhitespaceNames() {
        assertThat(WorkspaceAccessNotifyText.workspaceLabel(null)).isEqualTo("Unnamed workspace");
        assertThat(WorkspaceAccessNotifyText.workspaceLabel("")).isEqualTo("Unnamed workspace");
        assertThat(WorkspaceAccessNotifyText.workspaceLabel("   ")).isEqualTo("Unnamed workspace");
        assertThat(WorkspaceAccessNotifyText.workspaceLabel("Nebula Workshop")).isEqualTo("Nebula Workshop");
    }

    @Test
    void accessLevelLabelMapsKnownLevelsAndPassesUnknownThrough() {
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("READ_ONLY")).isEqualTo("Viewer");
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("READ_WRITE")).isEqualTo("Collaborator");
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("ADMIN")).isEqualTo("Administrator");
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel(null)).isEmpty();
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("SUPER")).isEqualTo("SUPER");
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("READ_ONLY", Locale.US)).isEqualTo("Viewer");
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("READ_WRITE", Locale.US)).isEqualTo("Collaborator");
        assertThat(WorkspaceAccessNotifyText.accessLevelLabel("Custom raw text", Locale.US)).isEqualTo("Custom raw text");
    }

    @Test
    void reviewLinkCarriesApprovalTabAndRequestingWorkspace() {
        assertThat(WorkspaceAccessNotifyText.reviewLink(100L))
                .isEqualTo("/settings/members?tab=requests&workspaceId=100");
    }
}
