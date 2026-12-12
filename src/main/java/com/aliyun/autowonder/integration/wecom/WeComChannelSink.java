package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.conversation.*;
import com.aliyun.autowonder.im.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;
import java.util.Objects;

@Component
public class WeComChannelSink implements ConversationChannelSink {
    private final AgentConversationTurnDao turns;
    private final WeComBindingDao bindings;
    private final PlatformImChannelConfigService configs;
    private final ImDeliveryFence fence;
    private final WeComConnectionManager connections;
    private final ObjectMapper json;
    public WeComChannelSink(AgentConversationTurnDao turns, WeComBindingDao bindings,
            PlatformImChannelConfigService configs, ImDeliveryFence fence,
            WeComConnectionManager connections, ObjectMapper json) {
        this.turns = turns; this.bindings = bindings; this.configs = configs;
        this.fence = fence; this.connections = connections; this.json = json;
    }
    @Override public String channel() { return "WECOM"; }
    @Override public void deliverReply(AgentConversationDO conversation, String reply, String externalId) {
        fence.run(() -> {
            var turn = turns.findByExternalMsgId(conversation.getTenantId(), externalId);
            if (turn == null || !Objects.equals(turn.getConversationId(), conversation.getId())) throw changed();
            final WeComInboundService.Source source;
            try { source = json.readValue(turn.getSourceContext(), WeComInboundService.Source.class); }
            catch (Exception e) { throw changed(); }
            if (source == null || !Objects.equals(source.externalId(), externalId)
                    || !Objects.equals(source.conversationId(), conversation.getChannelConversationId())) throw changed();
            var route = source.route();
            if (route == null || !route.valid() || !route.shared() || !"WECOM".equals(route.provider())
                    || !Objects.equals(route.tenantId(), conversation.getTenantId())
                    || !Objects.equals(route.agentId(), conversation.getAgentId())) throw changed();
            // Use the same lock order as config/binding writes and inbound admission.
            configs.lockSelection();
            var config = configs.lockGroupChatForDelivery("WECOM");
            var binding = bindings.find(conversation.getTenantId(), route.bindingId(), true);
            if (binding == null || !"ENABLED".equals(binding.getStatus())
                    || !Objects.equals(binding.getAgentId(), route.agentId())
                    || !Objects.equals(binding.getRouteVersion(), route.bindingRouteVersion())
                    || !Objects.equals(binding.getGroupId(), route.groupId())
                    || !Objects.equals(binding.getPlatformConfigId(), route.platformConfigId())
                    || config == null || !"WECOM".equals(config.getProvider())
                    || !Objects.equals(config.getId(), route.platformConfigId())
                    || !Integer.valueOf(1).equals(config.getEnabled())
                    || !Objects.equals(config.getRouteVersion(), route.configRouteVersion())) throw changed();
            try {
                connections.sendMarkdown(config, route.groupId(), reply);
                bindings.health(binding, null);
            } catch (WeComTransportException e) {
                if (e.unknown()) throw new ImDeliveryUnknownException(e.getMessage());
                if (e.retryable()) throw new ImDeliveryRetryableException(e.getMessage());
                throw new ImDeliveryFailedException(e.getMessage());
            }
            return null;
        });
    }
    private ImDeliveryTargetChangedException changed() {
        return new ImDeliveryTargetChangedException("WeCom binding or platform route changed");
    }
}
