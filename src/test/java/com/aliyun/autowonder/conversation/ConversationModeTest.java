package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.squad.workflow.SquadWorkflowChannelSink;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Channel-mode mapping and prompt composition.
 *
 * <p>These assertions mainly pin down the pre-refactor behavior rather than describe new behavior:
 * after the two independent ifs in resolveIdentity were extracted into an enum, the composed result
 * for every channel except the platform assistant channel must not change.
 */
class ConversationModeTest {

    private static final String PLATFORM_CHANNEL = PlatformConversationChannel.CHANNEL;
    private static final String INTERNAL_CHANNEL = PlatformIntelligenceChannelSink.CHANNEL;
    private static final String CLARIFICATION_CHANNEL = "WORKITEM_CLARIFICATION";

    /** Verbatim identical to the constant in AgentConversationService before the refactor. */
    private static final String API_MODE_SUFFIX =
            "\n\nImportant: you are running in API mode and cannot use interaction tools such as AskUserQuestion. Ask questions and reply directly with text.";
    private static final String LEGACY_CLARIFICATION_SUFFIX =
            "\n\nThis is a work item requirement clarification conversation. Follow the identity configuration to complete the clarification; upload artifacts only after the user explicitly confirms the final plan."
                    + "When the user asks for a rewrite, first clean up the old artifacts uploaded in this clarification, then upload the new version.";

    private static final String IDENTITY = "IDENTITY";

    @Test
    void eachKnownChannelMapsToItsOwnMode() {
        assertEquals(ConversationMode.PLATFORM_ASSISTANT, ConversationMode.of(PLATFORM_CHANNEL));
        assertEquals(ConversationMode.WORKITEM_CLARIFICATION, ConversationMode.of(CLARIFICATION_CHANNEL));
        assertEquals(ConversationMode.PLATFORM_INTERNAL, ConversationMode.of(INTERNAL_CHANNEL));
    }

    @Test
    void theSquadWorkflowChannelMapsToItsIsolatedAnalysisMode() {
        assertEquals(ConversationMode.SQUAD_WORKFLOW,
                ConversationMode.of(SquadWorkflowChannelSink.CHANNEL));
        assertTrue(ConversationMode.SQUAD_WORKFLOW.oneWay(),
                "No human will answer questions in a workflow analysis conversation");
    }

    @Test
    void theSquadWorkflowPromptNamesTheSubmissionToolAndForbidsAskingTheUser() {
        String suffix = ConversationMode.SQUAD_WORKFLOW.promptSuffix();
        assertTrue(suffix.contains("autowonder.submit_squad_workflow"));
        assertTrue(suffix.contains("No human will answer"));
        assertTrue(suffix.contains("REJECTED"));
        assertTrue(suffix.contains("new submissionId"));
    }

    @Test
    void missingAndUnknownChannelsFallBackToGeneric() {
        assertEquals(ConversationMode.GENERIC, ConversationMode.of(null));
        assertEquals(ConversationMode.GENERIC, ConversationMode.of(""));
        assertEquals(ConversationMode.GENERIC, ConversationMode.of("DINGTALK"));
        // Channel strings are case-sensitive enum names; a typo must fall back to GENERIC instead of guessing a mode.
        assertEquals(ConversationMode.GENERIC, ConversationMode.of("platform_assistant"));
    }

    @Test
    void onlyTheInternalIntelligenceChannelIsInherentlyOneWay() {
        assertTrue(ConversationMode.PLATFORM_INTERNAL.oneWay(),
                "The internal intelligence channel has no human online to answer; questions from interaction tools fall into a black hole");
        assertFalse(ConversationMode.PLATFORM_ASSISTANT.oneWay());
        assertFalse(ConversationMode.WORKITEM_CLARIFICATION.oneWay());
        assertFalse(ConversationMode.GENERIC.oneWay());
    }

    @Test
    void clarificationKeepsThePromptItHadBeforeTheEnumExtraction() {
        assertEquals(LEGACY_CLARIFICATION_SUFFIX, ConversationMode.WORKITEM_CLARIFICATION.promptSuffix());
    }

    @Test
    void modesWithoutExtraGuidanceCarryAnEmptySuffix() {
        assertEquals("", ConversationMode.PLATFORM_INTERNAL.promptSuffix());
        assertEquals("", ConversationMode.GENERIC.promptSuffix());
    }

    @Test
    void preExistingChannelsComposeExactlyThePromptTheyHadBefore() {
        List<String> channels = Arrays.asList(CLARIFICATION_CHANNEL, INTERNAL_CHANNEL, "DINGTALK", null);
        for (String channel : channels) {
            for (boolean acpSupported : new boolean[] {true, false}) {
                assertEquals(legacyCompose(channel, acpSupported), currentCompose(channel, acpSupported),
                        "channel=" + channel + " acpSupported=" + acpSupported);
            }
        }
    }

    @Test
    void thePlatformChannelOnlyAddsItsOwnSuffixOnTopOfTheUnchangedBase() {
        for (boolean acpSupported : new boolean[] {true, false}) {
            assertEquals(legacyCompose(PLATFORM_CHANNEL, acpSupported)
                            + ConversationMode.PLATFORM_ASSISTANT.promptSuffix(),
                    currentCompose(PLATFORM_CHANNEL, acpSupported),
                    "acpSupported=" + acpSupported);
        }
    }

    @Test
    void thePlatformPromptNamesBothActionPlanToolsAndTheOwnerConfirmationGate() {
        String suffix = ConversationMode.PLATFORM_ASSISTANT.promptSuffix();
        assertTrue(suffix.contains("autowonder.propose_platform_actions"),
                "The prompt must name the tool that produces the action plan, otherwise the model will call generic write tools directly");
        assertTrue(suffix.contains("the server executes it"),
                "The prompt must name who executes the action plan");
        assertTrue(suffix.contains("Owner"), "Write operations may only be confirmed by the conversation Owner personally");
    }

    @Test
    void thePlatformPromptForbidsSilentlySkippingAFailedFileRead() {
        String suffix = ConversationMode.PLATFORM_ASSISTANT.promptSuffix();
        assertTrue(suffix.contains("never silently ignore"), "A failed read of a selected file must be reported honestly");
    }

    @Test
    void thePlatformPromptLimitsImageGenerationToEngineeringVisuals() {
        String suffix = ConversationMode.PLATFORM_ASSISTANT.promptSuffix();
        assertTrue(suffix.contains("not general artistic text-to-image"));
    }

    /** Replicates the two ifs in resolveIdentity before the refactor as an invariant behavior baseline. */
    private static String legacyCompose(String channel, boolean acpSupported) {
        StringBuilder sb = new StringBuilder(IDENTITY);
        if (INTERNAL_CHANNEL.equals(channel) || !acpSupported) {
            sb.append(API_MODE_SUFFIX);
        }
        if (CLARIFICATION_CHANNEL.equals(channel)) {
            sb.append(LEGACY_CLARIFICATION_SUFFIX);
        }
        return sb.toString();
    }

    /** Replicates the post-refactor resolveIdentity composition. */
    private static String currentCompose(String channel, boolean acpSupported) {
        StringBuilder sb = new StringBuilder(IDENTITY);
        ConversationMode mode = ConversationMode.of(channel);
        if (mode.oneWay() || !acpSupported) {
            sb.append(API_MODE_SUFFIX);
        }
        sb.append(mode.promptSuffix());
        return sb.toString();
    }
}
