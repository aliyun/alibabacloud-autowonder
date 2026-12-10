package com.aliyun.autowonder.conversation;

public interface ConversationTransport {
    /**
     * Dispatch one conversation turn to the given executor.
     * @param systemPrompt the full identity prompt rendered from the currently online AgentVersion; non-empty every turn
     * @param dispatchAttempt the current delivery sequence number (1-based), used by the runtime to validate the attempt on the way back
     */
    void send(AgentConversationDO conv, Long turnId, String content, String systemPrompt,
            Integer dispatchAttempt);

    /**
     * Notify the runtime to terminate the given turn. The runtime should stop generating immediately
     * and finish with CONVERSATION_TURN_ACK(status=CANCELED, replyMarkdown=the partial content produced so far).
     */
    void sendCancel(AgentConversationDO conv, Long turnId);

    /**
     * Route the user's answer to a pending ACP question card back to the executor. The real routing
     * key is requestId; conversationId and turnId are for executor-side log correlation.
     *
     * @param action     accept / decline / cancel
     * @param answerJson the answer JSON object on accept; null for decline and cancel
     */
    void sendElicitationReply(AgentConversationDO conv, long turnId, String requestId,
            String action, String answerJson);

    default void sendCancelWithAttempt(AgentConversationDO conv, long turnId, int dispatchAttempt) {
        throw new UnsupportedOperationException("fenced cancellation not supported");
    }

    default void sendReliableElicitationReply(AgentConversationDO conv, AgentConversationElicitationDO row, long remainingTtlMs) {
        throw new UnsupportedOperationException("reliable elicitation delivery not supported");
    }

    /** Out-of-band commands probe: ask the executor to fetch the conversation's available slash commands independently of any turn. */
    void sendCommandsProbe(AgentConversationDO conv);
}
