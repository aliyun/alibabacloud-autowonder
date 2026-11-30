package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.conversation.AgentConversationService;
import com.aliyun.autowonder.im.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import java.time.Instant;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.regex.Pattern;

@Service
public class WeComInboundService {
    private static final Logger log = LoggerFactory.getLogger(WeComInboundService.class);
    private static final Pattern MENTIONED_COMMAND = Pattern.compile(
            "^@[^\\s@]+\\s+(\\S+)\\s*$", Pattern.UNICODE_CHARACTER_CLASS);
    private final WeComBindingDao bindings;
    private final AgentConversationService conversations;
    private final ImChannelAdmissionService admission;
    private final PlatformImChannelConfigService configs;
    private final WeComConnectionManager connections;
    private final ObjectMapper json;
    public WeComInboundService(WeComBindingDao bindings, AgentConversationService conversations,
            ImChannelAdmissionService admission, PlatformImChannelConfigService configs,
            WeComConnectionManager connections, ObjectMapper json) {
        this.bindings = bindings; this.conversations = conversations; this.admission = admission;
        this.configs = configs; this.connections = connections; this.json = json;
    }
    public record Source(String externalId, String conversationId, ImRouteSnapshot route) {}
    public void handle(PlatformImChannelConfigDO session, long generation, JsonNode frame,
            Consumer<String> reply) {
        JsonNode body = frame.path("body");
        if (!Objects.equals(session.getAppKey(), body.path("aibotid").asText())
                || !"text".equals(body.path("msgtype").asText())) return;
        String text = body.path("text").path("content").asText("").trim();
        String msgId = body.path("msgid").asText();
        if (text.isBlank() || msgId.isBlank() || text.length() > 32768) return;
        if (generation != configs.selectionGeneration() || !admission.allowsManagement("WECOM")) return;
        var current = "GROUP_CHAT".equals(session.getPurpose()) ? configs.findGroupChat("WECOM") : configs.findEnabled("WECOM");
        if (current == null || !Integer.valueOf(1).equals(current.getEnabled())
                || !Objects.equals(current.getId(), session.getId())
                || !Objects.equals(current.getAppKey(), session.getAppKey())
                || !Objects.equals(current.getRouteVersion(), session.getRouteVersion())) return;
        boolean group = "group".equals(body.path("chattype").asText());
        String userId = body.path("from").path("userid").asText();
        if ("NOTIFY".equals(session.getPurpose())) {
            if (!group && "用户信息".equals(text) && !userId.isBlank()) connections.sendMarkdown(current, userId,
                    SystemMessages.render("integration.wecom_user_info", new Object[]{userId}, "企业微信用户 ID：" + userId));
            return;
        }
        if (!group) return;
        final String groupId;
        try { groupId = ImGroupIds.normalize("WECOM", body.path("chatid").asText()); }
        catch (com.aliyun.autowonder.common.error.BizException invalid) { return; }
        if (isGroupInfoCommand(text)) {
            reply.accept(SystemMessages.render("integration.wecom_group_info", new Object[]{groupId},
                    "企业微信群 ID：" + groupId));
            return;
        }
        var binding = bindings.findGroup(current.getId(), groupId);
        if (binding == null || !"ENABLED".equals(binding.getStatus())) {
            log.debug("wecom group message ignored configId={} reason=no_enabled_binding", current.getId());
            return;
        }
        String externalId = "wecom:" + current.getId() + ":" + msgId;
        long timestamp = body.path("create_time").asLong();
        Instant created = timestamp > 0 ? Instant.ofEpochMilli(timestamp < 100000000000L ? timestamp * 1000 : timestamp) : Instant.now();
        admission.admit("WECOM", created, new ImChannelAdmissionService.ReceiptWriter() {
            public boolean alreadyReceived(ImChannelAdmissionService.Context context) {
                return conversations.hasExternalMessage(binding.getTenantId(), externalId);
            }
            public ImRouteSnapshot persist(ImChannelAdmissionService.Context context) {
                if (context.generation() != generation || !context.groupChatEnabled()
                        || !Objects.equals(context.groupChatConfig().getId(), session.getId())
                        || !Objects.equals(context.groupChatConfig().getRouteVersion(), session.getRouteVersion())) return null;
                var row = bindings.find(binding.getTenantId(), binding.getId(), true);
                if (row == null || !"ENABLED".equals(row.getStatus()) || !Objects.equals(row.getGroupId(), groupId)
                        || !Objects.equals(row.getPlatformConfigId(), session.getId())) return null;
                var route = ImRouteSnapshot.shared("WECOM", row.getId(), session.getId(), row.getRouteVersion(),
                        context.groupChatRouteVersion(), row.getTenantId(), row.getAgentId(), groupId, context.generation(), System.currentTimeMillis());
                String conversationId = "shared:wecom:" + row.getId() + ":" + groupId;
                try {
                    conversations.submitTurn(row.getTenantId(), row.getAgentId(), "WECOM", conversationId, text, externalId,
                            json.writeValueAsString(new Source(externalId, conversationId, route)));
                } catch (com.fasterxml.jackson.core.JsonProcessingException e) { throw new IllegalStateException("WeCom source serialization failed"); }
                return route;
            }
        });
    }

    private static boolean isGroupInfoCommand(String text) {
        if (GroupInfoCommand.isGroupInfoCommand(text)) return true;
        var mention = MENTIONED_COMMAND.matcher(text);
        return mention.matches() && GroupInfoCommand.isGroupInfoCommand(mention.group(1));
    }
}
