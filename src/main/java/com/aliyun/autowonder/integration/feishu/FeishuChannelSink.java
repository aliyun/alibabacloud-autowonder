package com.aliyun.autowonder.integration.feishu;

import com.aliyun.autowonder.conversation.*;
import com.aliyun.autowonder.im.ImDeliveryFence;
import com.aliyun.autowonder.im.ImRouteSnapshot;
import com.aliyun.autowonder.im.PlatformImChannelConfigDO;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.Objects;
import java.util.Set;

@Component
public class FeishuChannelSink implements ConversationChannelSink {

    private static final Logger LOG = LoggerFactory.getLogger(FeishuChannelSink.class);
    private static final String STATUS_ENABLED = "ENABLED";
    private static final String MODE_SHARED = "SHARED";
    static final String DELIVERY_FAILED =
            "Feishu reply failed; check the application permissions, network, and whether the original message can still be replied to";
    private static final Set<Integer> AUTH_BUSINESS_CODES =
            Set.of(-1, 10003, 10014, 99991661, 99991663, 99991668);

    private final AgentConversationTurnDao turns;
    private final FeishuBindingDao bindings;
    private final FeishuApiClient api;
    private final ObjectMapper json;
    private final PlatformImChannelConfigService imConfigs;
    private final ImDeliveryFence fence;

    public FeishuChannelSink(AgentConversationTurnDao turns, FeishuBindingDao bindings,
            FeishuApiClient api, ObjectMapper json) {
        this(turns, bindings, api, json, null, null);
    }

    public FeishuChannelSink(AgentConversationTurnDao turns, FeishuBindingDao bindings,
            FeishuApiClient api, ObjectMapper json, PlatformImChannelConfigService imConfigs) {
        this(turns, bindings, api, json, imConfigs, null);
    }

    @Autowired
    public FeishuChannelSink(AgentConversationTurnDao turns, FeishuBindingDao bindings,
            FeishuApiClient api, ObjectMapper json, PlatformImChannelConfigService imConfigs,
            ImDeliveryFence fence) {
        this.turns = turns;
        this.bindings = bindings;
        this.api = api;
        this.json = json;
        this.imConfigs = imConfigs;
        this.fence = fence;
    }

    @Override
    public String channel() {
        return "FEISHU";
    }

    @Override
    public void deliverReply(AgentConversationDO conv, String reply, String sourceExternalMsgId) {
        FeishuBinding[] target = new FeishuBinding[1];
        try {
            if (fence == null) {
                deliverInWindow(conv, reply, sourceExternalMsgId, false, target);
            } else {
                fence.run(() -> {
                    deliverInWindow(conv, reply, sourceExternalMsgId, true, target);
                    return null;
                });
            }
            writeHealth(target[0], null);
        } catch (ImDeliveryTargetChangedException e) {
            throw e;
        } catch (RuntimeException e) {
            // The fence transaction rolls back on failure, so the health write happens outside it.
            writeHealth(target[0], DELIVERY_FAILED);
            throw classify(e);
        }
    }

    private void writeHealth(FeishuBinding binding, String error) {
        if (binding == null) {
            return;
        }
        try {
            bindings.health(binding, error);
        } catch (RuntimeException e) {
            LOG.warn("feishu binding health write failed bindingId={} errorType={}",
                    binding.getId(), e.getClass().getSimpleName());
        }
    }

    private void deliverInWindow(AgentConversationDO conv, String reply,
            String sourceExternalMsgId, boolean fenced, FeishuBinding[] target) {
        var turn = turns.findByExternalMsgId(conv.getTenantId(), sourceExternalMsgId);
        if (turn == null || !conv.getId().equals(turn.getConversationId())) {
            throw new ImDeliveryTargetChangedException("Feishu reply is missing the original message context");
        }
        final FeishuSourceContext source;
        try {
            source = json.readValue(turn.getSourceContext(), FeishuSourceContext.class);
        } catch (Exception e) {
            throw new ImDeliveryTargetChangedException("Invalid Feishu message context");
        }
        if (source == null || !source.externalId().equals(sourceExternalMsgId)
                || !source.conversationId().equals(conv.getChannelConversationId())) {
            throw new ImDeliveryTargetChangedException("Feishu message context does not match");
        }
        var binding = fenced
                ? bindings.findForUpdate(conv.getTenantId(), source.bindingId())
                : bindings.find(conv.getTenantId(), source.bindingId());
        target[0] = binding;
        ImRouteSnapshot snapshot = source.route();
        PlatformImChannelConfigDO config = null;
        if (snapshot != null && snapshot.shared() && imConfigs != null) {
            // The locked read is the send fence: an identity change waits for this send to end.
            config = fenced ? imConfigs.lockGroupChatForDelivery("FEISHU")
                    : imConfigs.findGroupChatById(snapshot.platformConfigId());
        }
        String invalid = targetInvalid(conv, source, binding, config);
        if (invalid != null) {
            throw new ImDeliveryTargetChangedException(invalid);
        }
        try {
            if (snapshot != null && snapshot.shared()) {
                api.replyForConfig(config, source.messageId(), reply, sourceExternalMsgId);
            } else {
                api.reply(binding, source.messageId(), reply, sourceExternalMsgId);
            }
        } catch (RuntimeException e) {
            throw classify(e);
        }
    }

    private String targetInvalid(AgentConversationDO conv, FeishuSourceContext source,
            FeishuBinding binding, PlatformImChannelConfigDO config) {
        if (binding == null) {
            return "Feishu binding has been deleted";
        }
        if (!Objects.equals(binding.getTenantId(), conv.getTenantId())) {
            return "Feishu binding workspace has changed";
        }
        if (!STATUS_ENABLED.equals(binding.getStatus())) {
            return "Feishu binding has been disabled";
        }
        if (!Objects.equals(binding.getAgentId(), conv.getAgentId())) {
            return "Feishu binding agent has changed";
        }
        ImRouteSnapshot snapshot = source.route();
        if (snapshot == null) {
            // Upgrade-era rows have no snapshot and keep the historical binding rule.
            if (isShared(binding)) {
                return "Shared group-chat binding is missing a route snapshot; not delivered";
            }
            if (!Objects.equals(binding.getAppId(), source.appId())) {
                return "Feishu application has changed";
            }
            return null;
        }
        if (!Objects.equals(binding.getId(), snapshot.bindingId())
                || !Objects.equals(binding.getTenantId(), snapshot.tenantId())
                || !Objects.equals(binding.getAgentId(), snapshot.agentId())) {
            return "Feishu binding has changed";
        }
        if (routeVersion(binding) != snapshot.bindingRouteVersion()) {
            return "Feishu binding route has changed";
        }
        if (snapshot.shared()) {
            if (!isShared(binding)) {
                return "Feishu binding mode has changed";
            }
            if (!Objects.equals(binding.getPlatformConfigId(), snapshot.platformConfigId())) {
                return "Shared group-chat configuration has changed";
            }
            if (!Objects.equals(binding.getGroupId(), snapshot.groupId())
                    || !Objects.equals(source.chatId(), snapshot.groupId())) {
                return "Shared group-chat target group has changed";
            }
            if (!Objects.equals(binding.getAppId(), source.appId())) {
                return "Feishu application has changed";
            }
            return configInvalid(binding, snapshot, config);
        }
        if (isShared(binding)) {
            return "Feishu binding mode has changed";
        }
        if (!Objects.equals(binding.getAppId(), source.appId())) {
            return "Feishu application has changed";
        }
        return null;
    }

    private String configInvalid(FeishuBinding binding, ImRouteSnapshot snapshot,
            PlatformImChannelConfigDO config) {
        if (config == null) {
            return "Shared group-chat Feishu bot configuration has been deleted";
        }
        if (!Objects.equals(config.getId(), snapshot.platformConfigId())) {
            return "Shared group-chat configuration has changed";
        }
        if (!"FEISHU".equals(config.getProvider())) {
            return "Shared group-chat channel has changed";
        }
        if (!Integer.valueOf(1).equals(config.getEnabled())) {
            return "Shared group-chat Feishu bot has been disabled";
        }
        if (routeVersion(config) != snapshot.configRouteVersion()) {
            return "Shared group-chat Feishu bot route has changed";
        }
        return null;
    }

    private RuntimeException classify(RuntimeException failure) {
        if (failure instanceof ImDeliveryFailedException
                || failure instanceof ImDeliveryRetryableException
                || failure instanceof ImDeliveryUnknownException
                || failure instanceof ImDeliveryTargetChangedException) {
            return failure;
        }
        if (failure instanceof IllegalArgumentException) {
            return new ImDeliveryFailedException(messageOf(failure), failure);
        }
        if (failure instanceof FeishuApiException apiFailure) {
            if (apiFailure.isNetworkFailure()) {
                return new ImDeliveryUnknownException(messageOf(failure), failure);
            }
            Integer status = apiFailure.getHttpStatus();
            if (status != null) {
                if (status == 429) {
                    return new ImDeliveryRetryableException(messageOf(failure), failure);
                }
                if (status == 408 || status >= 500) {
                    return new ImDeliveryUnknownException(messageOf(failure), failure);
                }
                if (status >= 400) {
                    return new ImDeliveryFailedException(messageOf(failure), failure);
                }
            }
            Integer code = apiFailure.getBusinessCode();
            if (code != null && AUTH_BUSINESS_CODES.contains(code)) {
                return new ImDeliveryFailedException(messageOf(failure), failure);
            }
            if (code != null) {
                // A deterministic business rejection was definitely not delivered.
                return new ImDeliveryRetryableException(messageOf(failure), failure);
            }
            return new ImDeliveryUnknownException(messageOf(failure), failure);
        }
        String message = messageOf(failure);
        if (message.contains("Shared group-chat Feishu bot configuration has changed")) {
            return new ImDeliveryTargetChangedException(message, failure);
        }
        if (message.contains("Feishu returned an invalid access credential")
                || message.contains("The Feishu bot is not enabled or its information cannot be read")
                || message.contains("Unable to read Feishu credentials")
                || message.contains("credentials are unavailable")) {
            return new ImDeliveryFailedException(message, failure);
        }
        return new ImDeliveryUnknownException(message, failure);
    }

    private String messageOf(Throwable failure) {
        return failure.getMessage() == null ? failure.getClass().getSimpleName()
                : failure.getMessage();
    }

    private static boolean isShared(FeishuBinding binding) {
        return binding != null && MODE_SHARED.equals(binding.getBindingMode());
    }

    private static long routeVersion(FeishuBinding binding) {
        return binding.getRouteVersion() == null ? 0 : binding.getRouteVersion();
    }

    private static long routeVersion(PlatformImChannelConfigDO config) {
        return config.getRouteVersion() == null ? 0 : config.getRouteVersion();
    }
}
