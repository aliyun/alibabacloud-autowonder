package com.aliyun.autowonder.conversation;

/**
 * The channel determines the agent's behavioral boundaries within a conversation turn. Extracting this
 * into an enum gives "which channel appends which prompt" a single source of truth: a new channel must
 * explicitly pick a mode and cannot silently inherit someone else's boundaries.
 */
public enum ConversationMode {

    /**
     * Platform assistant conversation. Perform read operations directly; any operation that changes
     * platform data must first produce a parameter-frozen action plan and wait for the conversation
     * Owner's explicit confirmation before executing — no acting while explaining.
     */
    PLATFORM_ASSISTANT(
            "\n\nThis is a platform assistant conversation; the person talking to you is the sole Owner of this conversation."
                    + "Complete query, read and summary requests directly without repeatedly asking for confirmation."
                    + "Any operation that creates, modifies or deletes platform data must first call"
                    + " autowonder.propose_platform_actions to produce a one-shot action plan with frozen parameters,"
                    + " clearly explain the goal, parameters, impact scope and execution steps, and wait for the Owner to explicitly confirm in the platform UI; the server executes it. Never call"
                    + " any direct write tool; no write operation may run before confirmation,"
                    + " and you must not loosen or replace the parameters in the plan on your own."
                    + "If reading a file selected by the Owner fails, report it honestly; never silently ignore it and keep answering."
                    + "The current project is the only workspace bound to this conversation; operating on other projects is forbidden."
                    + "Describe progress and tool purposes with short, shareable analysis summaries; do not output internal chain-of-thought."
                    + "Prefer existing tools, read details on demand, and do not load entire repositories or unrelated history."
                    + "Only create engineering visualization diagrams, not general artistic text-to-image art.",
            false),

    /** Work item requirement clarification. */
    WORKITEM_CLARIFICATION(
            "\n\nThis is a work item requirement clarification conversation. Follow the identity configuration to complete the clarification; upload artifacts only after the user explicitly confirms the final plan."
                    + "When the user asks for a rewrite, first clean up the old artifacts uploaded in this clarification, then upload the new version.",
            false),

    /**
     * Squad workflow analysis: no human will answer; candidate graphs can only be submitted and
     * structured repair feedback received through the task-specific tool. Questions, action plans
     * and any generic write tools are not allowed.
     */
    SQUAD_WORKFLOW(
            "\n\nThis is an isolated squad-workflow analysis task. No human will answer questions. "
                    + "Read the complete INPUT, analyze the squad once, self-review the result against "
                    + "the seven checks, and submit it with autowonder.submit_squad_workflow. "
                    + "When the tool returns REJECTED, fix the reported fields and resubmit with a new "
                    + "submissionId; never ask the user and never call any other write tool.",
            true),

    WORKITEM_PRD("\n\nThis is a PRD design conversation. Only generate the design; do not execute delivery or modify repositories. When clarification is needed, reply with text and do not call interaction tools.", true),

    /** Internal intelligence channel: no human is online to answer, so questions from interaction tools fall into a black hole. */
    PLATFORM_INTERNAL("", true),

    /** Other channels: whether interaction is possible depends on whether the executor declared ACP capability. */
    GENERIC("", false);

    private final String promptSuffix;
    private final boolean oneWay;

    ConversationMode(String promptSuffix, boolean oneWay) {
        this.promptSuffix = promptSuffix;
        this.oneWay = oneWay;
    }

    public static ConversationMode of(String channel) {
        if ("WORKITEM_PRD".equals(channel)) return WORKITEM_PRD;
        if (channel == null) {
            return GENERIC;
        }
        if (PlatformConversationChannel.CHANNEL.equals(channel)) {
            return PLATFORM_ASSISTANT;
        }
        if ("WORKITEM_CLARIFICATION".equals(channel)) {
            return WORKITEM_CLARIFICATION;
        }
        if (com.aliyun.autowonder.squad.workflow.SquadWorkflowChannelSink.CHANNEL.equals(channel)) {
            return SQUAD_WORKFLOW;
        }
        if (PlatformIntelligenceChannelSink.CHANNEL.equals(channel)) {
            return PLATFORM_INTERNAL;
        }
        return GENERIC;
    }

    /** The channel itself is inherently one-way, regardless of executor capability. */
    public boolean oneWay() {
        return oneWay;
    }

    public String promptSuffix() {
        return promptSuffix;
    }

    public String applyToIdentity(String identity, boolean supportsAcpInteraction) {
        return identity + (oneWay || !supportsAcpInteraction
                ? "\n\nImportant: you are running in API mode and cannot use interaction tools such as AskUserQuestion. Ask questions and reply directly with text." : "")
                + promptSuffix;
    }
}
