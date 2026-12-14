package com.aliyun.autowonder.im.notification;

import com.aliyun.autowonder.notification.NotificationLink;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ImNotificationFormatterTest {

    @ParameterizedTest
    @ValueSource(strings = {ImNotificationTask.TYPE_APPROVAL_REQUIRED, ImNotificationTask.TYPE_INPUT_REQUIRED})
    void localizesHumanRequestEnvelopeWithoutChangingTheRequestBody(String notificationType) {
        ImNotificationTask task = new ImNotificationTask("request:42", 1L, 7L, 42L, 9L,
                "AGENT", 10L, "Agent", "request-1", "Acceptance work item", notificationType, "Full step name: write the acceptance summary");
        var formatter = new ImNotificationFormatter();
        var context = new ImNotificationMessageContext("Test workspace", null, "https://auto.example.com/", 7L);
        String chinese = formatter.format(context, task);
        assertTrue(chinese.contains("**Workspace**: Test workspace"));
        assertTrue(chinese.contains("[Open Work item](https://auto.example.com/workitems/42?workspaceId=7)"));
        String english = formatter.format(context, task.withRecipientLocale("en-US"));
        assertTrue(english.contains("**Workspace**: Test workspace"));
        assertTrue(english.contains("Full step name: write the acceptance summary"));
        assertTrue(english.contains("[Open Work item](https://auto.example.com/workitems/42?workspaceId=7)"));
    }

    @Test
    void formatsWorkitemAssignmentAsMarkdown() {
        ImNotificationTask task = new ImNotificationTask(
                "tenant-7:workitem-42:recipient-9:event-100",
                100L,
                7L,
                42L,
                9L,
                "USER",
                3L,
                "Zhang San",
                "rid-1",
                "Production release approval");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", "Assigned", "https://auto.example.com", 7L),
                task);

        assertEquals("""
                ### Action required

                **Workspace**: R&D Efficiency Department
                **Work item**: Production release approval
                **Status**: Assigned
                **Assigned by**: Zhang San

                [View Work item](https://auto.example.com/workitems/42?workspaceId=7)""", message);
        assertFalse(message.contains("View Work item: https://"));
        assertFalse(message.contains("Body"));
        assertFalse(message.contains("40013"));
        assertFalse(message.contains("agent"));
        assertFalse(message.contains("secret"));
        assertFalse(message.contains("credential"));
    }

    @Test
    void formatsCommentMentionAsMarkdownWithTruncatedCommentSnippet() {
        ImNotificationTask task = new ImNotificationTask(
                "COMMENT_MENTION:7001:DINGTALK:9",
                7001L,
                7L,
                42L,
                9L,
                "AGENT",
                40013L,
                "AW Project Administrator",
                "rid-1",
                "Production release approval",
                "COMMENT_MENTION",
                "@Li Si please confirm this very long comment content should not be fully included in the notification; the rest should be truncated");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", "Verifying", "https://auto.example.com/", 7L),
                task);

        assertEquals("""
                ### You were mentioned in a comment

                **Workspace**: R&D Efficiency Department
                **Work item**: Production release approval
                **Commenter**: AW Project Administrator
                **Mentioned content**:
                > @Li Si please confirm this ver...

                [View Work item](https://auto.example.com/workitems/42?workspaceId=7)""", message);
        assertFalse(message.contains("the rest should be truncated"));
        assertFalse(message.contains("40013"));
    }

    @Test
    void formatsScheduledTaskRunCommentMentionWithRunDetailLink() {
        ImNotificationTask task = new ImNotificationTask(
                "COMMENT_MENTION:7001:DINGTALK:9",
                7001L,
                7L,
                10482L,
                9L,
                "AGENT",
                40013L,
                "Feature Increment Analyst",
                "rid-1",
                "AutoWonder Feature Increment Analysis Report",
                "COMMENT_MENTION",
                "📊 Delta analysis done @Cai He",
                ImNotificationTask.SOURCE_SCHEDULED_TASK_RUN);
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("AutoWonder Self-iteration", "Running", "https://auto.example.com/", 7L),
                task);

        assertEquals("""
                ### You were mentioned in a comment

                **Workspace**: AutoWonder Self-iteration
                **Scheduled task**: AutoWonder Feature Increment Analysis Report
                **Commenter**: Feature Increment Analyst
                **Mentioned content**:
                > 📊 Delta analysis done @Cai He

                [View run](https://auto.example.com/scheduled-task-runs/10482?workspaceId=7)""", message);
        assertFalse(message.contains("**Work item**"));
        assertFalse(message.contains("/workitems/"));
    }

    @Test
    void formatsWorkspaceAccessRequestWithApprovalLink() {
        ImNotificationTask task = accessTask(
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REQUEST, null, "Li Si", "READ_WRITE");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com/", 100L),
                task);

        assertEquals("""
                ### New access request

                **Workspace**: R&D Efficiency Department
                **Requester**: Li Si
                **Requested permissions**: Read-write

                [Review request](https://auto.example.com/settings/members?tab=requests&workspaceId=100)""", message);
        assertFalse(message.contains("Action required"));
        assertFalse(message.contains("/workitems/"));
        assertFalse(message.contains("READ_WRITE"));
    }

    @Test
    void formatsWorkspaceAccessApprovedWithWorkspaceLink() {
        ImNotificationTask task = accessTask(
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REVIEWED, "APPROVED", "Wang Wu", "ADMIN");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L),
                task);

        assertEquals("""
                ### Access request approved

                **Workspace**: R&D Efficiency Department
                **Granted permissions**: Administrator
                **Reviewed by**: Wang Wu

                [Enter Workspace](https://auto.example.com/workspaces)""", message);
        assertFalse(message.contains("Action required"));
        assertFalse(message.contains("/workitems/"));
    }

    @Test
    void formatsWorkspaceAccessRejectedWithReason() {
        ImNotificationTask task = accessTask(
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REVIEWED, "REJECTED", "Wang Wu", "Please complete the security training first");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L),
                task);

        assertEquals("""
                ### Access request rejected

                **Workspace**: R&D Efficiency Department
                **Reviewed by**: Wang Wu
                **Reason**: Please complete the security training first""", message);
        assertFalse(message.contains("Action required"));
        assertFalse(message.contains("/workitems/"));
        assertFalse(message.contains("Enter Workspace"));
    }

    @Test
    void formatsWorkspaceAccessRejectedWithoutReasonOmitsReasonLine() {
        ImNotificationTask task = accessTask(
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REVIEWED, "REJECTED", "Wang Wu", "   ");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L),
                task);

        assertEquals("""
                ### Access request rejected

                **Workspace**: R&D Efficiency Department
                **Reviewed by**: Wang Wu""", message);
        assertFalse(message.contains("Reason"));
        assertFalse(message.contains("Action required"));
    }

    @Test
    void workspaceAccessLabelsUnknownLevelsAsRawValue() {
        ImNotificationTask task = accessTask(
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REQUEST, null, "Li Si", "SUPER_ADMIN");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L),
                task);

        assertTrue(message.contains("**Requested permissions**: SUPER_ADMIN"));
    }

    @Test
    void formatsWorkspaceAccessReadOnlyLevelLabel() {
        ImNotificationTask task = accessTask(
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REQUEST, null, "Li Si", "READ_ONLY");
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L),
                task);

        assertTrue(message.contains("**Requested permissions**: Read-only"));
    }

    @Test
    void workspaceAccessBodyUsesContextWorkspaceNameNotWorkitemTitle() {
        ImNotificationTask task = new ImNotificationTask(
                "WORKSPACE_ACCESS_REQUEST:555:DINGTALK:11",
                555L,
                100L,
                0L,
                11L,
                "USER",
                9L,
                "Li Si",
                null,
                "Work item title that must not appear",
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REQUEST,
                "READ_WRITE",
                null);
        ImNotificationFormatter formatter = new ImNotificationFormatter();

        String message = formatter.format(
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L),
                task);

        assertTrue(message.contains("**Workspace**: R&D Efficiency Department"));
        assertFalse(message.contains("Work item title that must not appear"));
    }

    @Test
    void literalEnglishSnapshotUsesWholeMarkdownAndExplicitSourceIntent() throws Exception {
        ImNotificationTask task = new com.fasterxml.jackson.databind.ObjectMapper().readValue("""
                {"notificationKey":"1:FEISHU:9","workitemId":9007199254740993,"tenantId":7,
                "actorDisplayName":"System","actorNameKind":"SYSTEM_NAME_FALLBACK",
                "workitemTitle":"<b>{raw}</b>","recipientLocale":"en-US"}
                """, ImNotificationTask.class);
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.CHINA);
        try {
            assertEquals("""
                    ### Action required

                    **Workspace**: <i>raw</i>
                    **Work item**: <b>{raw}</b>
                    **Status**: Assigned
                    **Assigned by**: System

                    [View Work item](https://example.com/workitems/9007199254740993?workspaceId=7)""",
                    new ImNotificationFormatter().format(new ImNotificationMessageContext(
                            "<i>raw</i>", "Assigned", " https://example.com/// ", 7), task));
        } finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); }
    }

    @Test
    void scheduledSourceTitleAndRawSnippetUseSnapshotWithoutInterpretingRawNames() throws Exception {
        ImNotificationTask task = new com.fasterxml.jackson.databind.ObjectMapper().readValue("""
                {"notificationKey":"1:DINGTALK:9","workitemId":9007199254740993,"tenantId":7,
                "actorDisplayName":"Agent","notificationType":"COMMENT_MENTION",
                "sourceType":"SCHEDULED_TASK_RUN","workitemTitle":"Scheduled task run #9007199254740993",
                "workitemTitleKind":"SCHEDULED_RUN_ID_FALLBACK","commentContentMd":"  <b>raw</b>  hello  ",
                "recipientLocale":"en-US"}
                """, ImNotificationTask.class);
        assertEquals("""
                ### You were mentioned in a comment

                **Workspace**: raw workspace
                **Scheduled task**: Scheduled task run #9007199254740993
                **Commenter**: Agent
                **Mentioned content**:
                > <b>raw</b> hello

                [View run](https://example.com/scheduled-task-runs/9007199254740993?workspaceId=7)""",
                new ImNotificationFormatter().format(new ImNotificationMessageContext(
                        "raw workspace", null, "https://example.com", 7), task));
    }

    @Test
    void englishSnapshotsCoverAllAccessAndMentionBranchesWithRawParameters() throws Exception {
        String[][] cases = {
            {"WORKSPACE_ACCESS_REQUEST", "", "READ_ONLY", "### New access request\n\n**Workspace**: raw\n**Requester**: User\n**Requested permissions**: Read-only\n\n[Review request](https://example.com/settings/members?tab=requests&workspaceId=7)"},
            {"WORKSPACE_ACCESS_REQUEST", "", "READ_WRITE", "### New access request\n\n**Workspace**: raw\n**Requester**: User\n**Requested permissions**: Read-write\n\n[Review request](https://example.com/settings/members?tab=requests&workspaceId=7)"},
            {"WORKSPACE_ACCESS_REVIEWED", "APPROVED", "ADMIN", "### Access request approved\n\n**Workspace**: raw\n**Granted permissions**: Administrator\n**Reviewed by**: User\n\n[Enter Workspace](https://example.com/workspaces)"},
            {"WORKSPACE_ACCESS_REVIEWED", "REJECTED", " <b>raw</b> ", "### Access request rejected\n\n**Workspace**: raw\n**Reviewed by**: User\n**Reason**: <b>raw</b>"},
            {"WORKSPACE_ACCESS_REVIEWED", "UNKNOWN", "  ", "### Access request rejected\n\n**Workspace**: raw\n**Reviewed by**: User"},
            {"COMMENT_MENTION", "WORKITEM", "", "### You were mentioned in a comment\n\n**Workspace**: raw\n**Work item**: Raw title\n**Commenter**: User\n\n[View Work item](https://example.com/workitems/42?workspaceId=7)"}
        };
        for (String[] c : cases) {
            var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            var tree = mapper.createObjectNode().put("notificationType", c[0]).put("sourceType", c[1])
                    .put("commentContentMd", c[2]).put("actorDisplayName", "User").put("workitemTitle", "Raw title")
                    .put("workitemId", 42).put("recipientLocale", "en-US");
            var task = mapper.treeToValue(tree, ImNotificationTask.class);
            assertEquals(c[3], new ImNotificationFormatter().format(
                    new ImNotificationMessageContext("raw", null, "https://example.com", 7), task), c[0] + c[1]);
        }
    }

    @Test
    void unknownAbsentAndAuthoredSameLookingOriginsRemainRawInBothSnapshotLanguages() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        String[][] actors = {{"AGENT_NAME_FALLBACK", "Agent", "Agent"}, {"HUMAN_NAME_FALLBACK", "User", "User"},
                {"SYSTEM_NAME_FALLBACK", "System", "System"}, {"UNKNOWN", "System", "System"}, {null, "User", "User"}};
        for (String tag : java.util.List.of("en-US", "zh-CN", "fr-FR", "")) {
            for (String[] c : actors) {
                var tree = mapper.createObjectNode().put("recipientLocale", tag).put("actorNameKind", c[0])
                        .put("actorDisplayName", c[1]).put("workitemTitle", "Scheduled task run #42").put("workitemId", 42)
                        .put("notificationType", "COMMENT_MENTION").put("sourceType", "SCHEDULED_TASK_RUN")
                        .put("workitemTitleKind", "UNKNOWN").put("commentContentMd", "012345678901234567890123456789XYZZ");
                var task = mapper.treeToValue(tree, ImNotificationTask.class);
                var text = new ImNotificationFormatter().format(new ImNotificationMessageContext("Workspace", null, "https://example.com", 7), task);
                assertTrue(text.contains("en-US".equals(tag) ? "**Commenter**: " + c[2] : "**Commenter**: " + c[1]));
                assertTrue(text.contains("Scheduled task run #42"));
                assertTrue(text.contains("> 012345678901234567890123456789..."));
                assertTrue(text.contains("https://example.com/scheduled-task-runs/42?workspaceId=7"));
            }
        }
        var legacy = new ImNotificationTask("key", 1, 7, 42, 9, "SYSTEM", 0, "System", null, "raw");
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.US);
        try {
            assertTrue(new ImNotificationFormatter().format(new ImNotificationMessageContext("raw", "Assigned", "url", 7), legacy).contains("**Assigned by**: System"));
        } finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); }
    }

    @Test
    void formatsDuplicateIntentTitlesAsAbsoluteMarkdownLinks() {
        ImNotificationTask task = duplicateTask("new [draft]", "old *copy*");
        ImNotificationFormatter formatter = new ImNotificationFormatter();
        ImNotificationMessageContext context =
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com/", 7L);

        assertEquals("""
                ### Potential duplicate work item

                **Submitted work item**: [new \\[draft\\]](https://auto.example.com/workitems/55?workspaceId=7)
                **Existing duplicates**:
                - [old \\*copy\\*](https://auto.example.com/workitems/2?workspaceId=7)""",
                formatter.format(context, task));

        String english = formatter.format(context, task.withRecipientLocale("en-US"));
        assertTrue(english.contains("**Submitted work item**: [new \\[draft\\]](https://auto.example.com/workitems/55?workspaceId=7)"));
        assertTrue(english.contains("- [old \\*copy\\*](https://auto.example.com/workitems/2?workspaceId=7)"));
    }

    @Test
    void duplicateIntentFallsBackToPlainContentWithoutACompleteSnapshot() {
        ImNotificationFormatter formatter = new ImNotificationFormatter();
        ImNotificationMessageContext context =
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 7L);
        List<List<NotificationLink>> incomplete = List.of(
                List.of(),
                List.of(new NotificationLink("SUBMITTED", "new", "/workitems/55?workspaceId=7")),
                List.of(new NotificationLink("DUPLICATE", "old", "/workitems/2?workspaceId=7")));
        for (List<NotificationLink> links : incomplete) {
            String message = formatter.format(context, duplicateTask("Plain-text new and old titles", links));
            assertTrue(message.contains("Plain-text new and old titles"));
            assertTrue(message.contains("[View work item](https://auto.example.com/workitems/55?workspaceId=7)"));
            assertFalse(message.contains("**Submitted work item**"));
        }
        ImNotificationTask noSnapshot = new ImNotificationTask("duplicate-intent:88:DINGTALK:9", 88L, 7L, 55L, 9L,
                "SYSTEM", 0L, "Agent", null, "Duplicate reminder", ImNotificationTask.TYPE_DUPLICATE_INTENT, "Plain-text new and old titles");
        assertTrue(formatter.format(context, noSnapshot).contains("Plain-text new and old titles"));
    }

    @Test
    void formatsCancelledAccessRequestWithoutTheApprovalLink() {
        ImNotificationTask task = new ImNotificationTask(
                "WORKSPACE_ACCESS_CANCELLED:555:DINGTALK:11", 555L, 100L, 0L, 11L,
                "USER", 9L, "Li Si", null, null,
                ImNotificationTask.TYPE_WORKSPACE_ACCESS_REQUEST, "READ_WRITE",
                ImNotificationTask.SOURCE_ACCESS_CANCELLED);
        ImNotificationFormatter formatter = new ImNotificationFormatter();
        ImNotificationMessageContext context =
                new ImNotificationMessageContext("R&D Efficiency Department", null, "https://auto.example.com", 100L);

        String chinese = formatter.format(context, task);
        assertEquals("""
                ### Access request cancelled

                **Workspace**: R&D Efficiency Department
                **Requester**: Li Si

                This join request was cancelled and no approval is needed.""", chinese);
        String english = formatter.format(context, task.withRecipientLocale("en-US"));
        assertEquals("""
                ### Access request cancelled

                **Workspace**: R&D Efficiency Department
                **Requester**: Li Si

                This join request was cancelled and no approval is needed.""", english);
        for (String message : List.of(chinese, english)) {
            assertFalse(message.contains("/settings/members"));
            assertFalse(message.contains("New access request"));
        }
    }

    @Test
    void formatsSystemNotificationSnapshotInTheRecipientLanguage() {
        ImNotificationFormatter formatter = new ImNotificationFormatter();
        ImNotificationTask task = systemTask().withRelatedLinks(List.of(
                new NotificationLink("SUBMITTED", "new[1]", "https://auto.example.com/workitems/55?workspaceId=7"),
                new NotificationLink("DUPLICATE", "old", "https://auto.example.com/workitems/2?workspaceId=7")));

        assertEquals("""
                ### A new user registered. Please review.

                User A submitted a registration request

                [Open details](https://auto.example.com/workspaces/branding?tab=user-management)

                Related links:
                - [new\\[1\\]](https://auto.example.com/workitems/55?workspaceId=7)
                - [old](https://auto.example.com/workitems/2?workspaceId=7)""",
                formatter.formatSystemNotification(task));

        String english = formatter.formatSystemNotification(task.withRecipientLocale("en-US"));
        assertTrue(english.contains("### A new user registered. Please review."));
        assertTrue(english.contains("[Open details](https://auto.example.com/workspaces/branding?tab=user-management)"));
        assertTrue(english.contains("Related links:"));
    }

    @Test
    void systemNotificationWithoutTitleStillRendersBodyAndLink() {
        ImNotificationTask task = ImNotificationTask.systemNotification("system-notification:88:DINGTALK:9", 88L, 7L,
                9L, "USER_REGISTRATION_REVIEW", null, " ", "Body content", "/workspaces?view=spaces", null);

        assertEquals("Body content\n\n[Open details](/workspaces?view=spaces)",
                new ImNotificationFormatter().formatSystemNotification(task));
    }

    @Test
    void systemNotificationWithTitleOnlySkipsTheBodyAndBlankLink() {
        ImNotificationTask task = ImNotificationTask.systemNotification("system-notification:88:DINGTALK:9", 88L, 7L,
                9L, "USER_REGISTRATION_REVIEW", null, "Title only", "  ", "   ", null);

        assertEquals("### Title only", new ImNotificationFormatter().formatSystemNotification(task));
    }

    @Test
    void systemNotificationWithoutSnapshotRendersNothing() {
        ImNotificationTask task = ImNotificationTask.systemNotification("system-notification:88:DINGTALK:9", 88L, 7L,
                9L, "USER_REGISTRATION_REVIEW", null, null, null, null, null);

        assertEquals("", new ImNotificationFormatter().formatSystemNotification(task));
    }

    private static ImNotificationTask systemTask() {
        return ImNotificationTask.systemNotification("system-notification:88:DINGTALK:9", 88L, 0L, 9L,
                "USER_REGISTRATION_REVIEW", null, "A new user registered. Please review.", "User A submitted a registration request",
                "https://auto.example.com/workspaces/branding?tab=user-management", null);
    }

    private static ImNotificationTask duplicateTask(String submitted, String duplicate) {
        return duplicateTask(submitted, List.of(
                new NotificationLink("SUBMITTED", submitted, "/workitems/55?workspaceId=7"),
                new NotificationLink("DUPLICATE", duplicate, "/workitems/2?workspaceId=7")));
    }

    private static ImNotificationTask duplicateTask(String content, List<NotificationLink> links) {
        return new ImNotificationTask("duplicate-intent:88:DINGTALK:9", 88L, 7L, 55L, 9L,
                "SYSTEM", 0L, "Agent", null, "Duplicate reminder", ImNotificationTask.TYPE_DUPLICATE_INTENT, content)
                .withRelatedLinks(links);
    }

    private static ImNotificationTask accessTask(String notificationType, String outcome,
                                                 String actorDisplayName, String payload) {
        return new ImNotificationTask(
                notificationType + ":555:DINGTALK:11",
                555L,
                100L,
                0L,
                11L,
                "USER",
                9L,
                actorDisplayName,
                null,
                null,
                notificationType,
                payload,
                outcome);
    }
}
