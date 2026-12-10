package com.aliyun.autowonder.squad.workflow;

import com.aliyun.autowonder.conversation.AgentConversationDO;
import com.aliyun.autowonder.conversation.ConversationChannelSink;
import org.springframework.stereotype.Component;

/**
 * The workflow conversation has no human-facing transport: the Chief reports progress exclusively
 * through the submit tool. The terminal callback is the only thing this sink needs, so a turn that
 * ends without an accepted submission fails its snapshot immediately instead of waiting for the
 * deadline.
 */
@Component
public class SquadWorkflowChannelSink implements ConversationChannelSink {

    public static final String CHANNEL = "SQUAD_WORKFLOW";

    private final SquadWorkflowFinalizer finalizer;

    public SquadWorkflowChannelSink(SquadWorkflowFinalizer finalizer) {
        this.finalizer = finalizer;
    }

    @Override
    public String channel() {
        return CHANNEL;
    }

    @Override
    public void deliverReply(AgentConversationDO conv, String replyMarkdown, String sourceExternalMsgId) {
        // No external channel to deliver to; the reply stays in the conversation record for troubleshooting only.
    }

    @Override
    public void turnTerminal(AgentConversationDO conv, String status, String replyMarkdown) {
        turnTerminal(conv, status, replyMarkdown, null);
    }

    @Override
    public void turnTerminal(AgentConversationDO conv, String status, String replyMarkdown,
            String error) {
        if (conv == null || conv.getId() == null || conv.getTenantId() == null) {
            return;
        }
        finalizer.conversationTerminal(conv.getTenantId(), conv.getId(), status, error);
    }
}
