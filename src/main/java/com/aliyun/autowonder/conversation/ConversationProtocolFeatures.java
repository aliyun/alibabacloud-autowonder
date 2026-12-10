package com.aliyun.autowonder.conversation;

/**
 * Conversation protocol feature names. The server probes executors by these names and the runtime
 * declares them by the same names; both sides must match verbatim, so they appear only once here.
 */
public final class ConversationProtocolFeatures {
    public static final String TURN_EVENT = "CONVERSATION_TURN_EVENT";
    public static final String TURN_CANCEL = "CONVERSATION_TURN_CANCEL";
    public static final String ACP_INTERACTION = "CONVERSATION_ACP_INTERACTION_V1";
    /** The runtime can receive the Owner's selected file manifest in a single dispatch. */
    public static final String ATTACHMENT_MANIFEST_V1 = "ATTACHMENT_MANIFEST_V1";
    /** The runtime can return generated files as artifacts for online preview and download. */
    public static final String ARTIFACT_OUTPUT_V1 = "ARTIFACT_OUTPUT_V1";
    /** The runtime can accept a parameter-frozen action plan and wait for Owner confirmation before executing. */
    public static final String ACTION_PLAN_V1 = "ACTION_PLAN_V1";

    private ConversationProtocolFeatures() {
    }
}
