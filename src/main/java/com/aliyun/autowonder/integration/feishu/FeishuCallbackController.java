package com.aliyun.autowonder.integration.feishu;

import com.aliyun.autowonder.im.ImChannelAdmissionService;
import com.aliyun.autowonder.im.PlatformImChannelConfigDO;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.Objects;

@RestController
public class FeishuCallbackController {
    private static final String FEISHU = "FEISHU";
    private static final String MESSAGE_EVENT = "im.message.receive_v1";
    private final FeishuBindingDao dao;
    private final FeishuBindingService bindings;
    private final FeishuInbox inbox;
    private final ObjectMapper json;
    private final PlatformImChannelConfigService imConfigs;
    private final FeishuApiClient api;
    private final ImChannelAdmissionService admission;
    private final FeishuGroupMessageHandler groupHandler;

    public FeishuCallbackController(FeishuBindingDao dao, FeishuBindingService bindings, FeishuInbox inbox, ObjectMapper json) {
        this(dao, bindings, inbox, json, null, null, null);
    }

    @Autowired
    public FeishuCallbackController(FeishuBindingDao dao, FeishuBindingService bindings, FeishuInbox inbox, ObjectMapper json,
            PlatformImChannelConfigService imConfigs, FeishuApiClient api, ImChannelAdmissionService admission) {
        this.dao = dao; this.bindings = bindings; this.inbox = inbox; this.json = json;
        this.imConfigs = imConfigs; this.api = api; this.admission = admission;
        this.groupHandler = new FeishuGroupMessageHandler(bindings, inbox, json, api, admission);
    }

    @PostMapping("/api/integrations/feishu/callback")
    public ResponseEntity<?> callback(@RequestParam Long bindingId,
            @RequestHeader(value="X-Lark-Request-Timestamp", required=false) String timestamp,
            @RequestHeader(value="X-Lark-Request-Nonce", required=false) String nonce,
            @RequestHeader(value="X-Lark-Signature", required=false) String signature,
            @RequestBody String body) {
        // The historical callback must never authenticate a shared binding.
        var binding = dao.findLegacyGlobal(bindingId);
        if (binding == null) return ResponseEntity.status(404).build();
        final JsonNode event;
        try { event = FeishuCallbackSecurity.verify(json, body, bindings.secrets(binding), timestamp, nonce, signature, System.currentTimeMillis() / 1000); }
        catch (SecurityException e) { return ResponseEntity.status(401).build(); }
        if ("url_verification".equals(event.path("type").asText())) {
            String challenge = event.path("challenge").asText();
            return challenge.isBlank() ? ResponseEntity.badRequest().build() : ResponseEntity.ok(Map.of("challenge", challenge));
        }
        if (!binding.getAppId().equals(event.path("header").path("app_id").asText())) return ResponseEntity.status(403).build();
        if ("ENABLED".equals(binding.getStatus()) && MESSAGE_EVENT.equals(event.path("header").path("event_type").asText())) {
            inbox.accept(binding, event.path("event"));
        }
        return ResponseEntity.ok(Map.of("code", 0));
    }

    /** Platform shared group-chat callback; configId only locates credentials and never replaces signature checks. */
    @PostMapping("/api/integrations/feishu/group-callback")
    public ResponseEntity<?> groupCallback(@RequestParam Long configId,
            @RequestHeader(value="X-Lark-Request-Timestamp", required=false) String timestamp,
            @RequestHeader(value="X-Lark-Request-Nonce", required=false) String nonce,
            @RequestHeader(value="X-Lark-Signature", required=false) String signature,
            @RequestBody String body) {
        PlatformImChannelConfigDO config = imConfigs == null ? null : imConfigs.findGroupChatById(configId);
        if (config == null || !FEISHU.equals(config.getProvider())) {
            return ResponseEntity.status(404).build();
        }
        final JsonNode event;
        try {
            event = FeishuCallbackSecurity.verify(json, body, bindings.secrets(config), timestamp, nonce, signature, System.currentTimeMillis() / 1000);
        } catch (SecurityException e) {
            return ResponseEntity.status(401).build();
        }
        if ("url_verification".equals(event.path("type").asText())) {
            String challenge = event.path("challenge").asText();
            return challenge.isBlank() ? ResponseEntity.badRequest().build() : ResponseEntity.ok(Map.of("challenge", challenge));
        }
        if (!Objects.equals(config.getAppKey(), event.path("header").path("app_id").asText())) {
            return ResponseEntity.status(403).build();
        }
        // A channel switched to the persistent connection must not also accept HTTP events.
        if (!MESSAGE_EVENT.equals(event.path("header").path("event_type").asText())
                || !Integer.valueOf(1).equals(config.getEnabled())
                || PlatformImChannelConfigService.isLongConnection(config)) {
            return ResponseEntity.ok(Map.of("code", 0));
        }
        JsonNode payload = event.path("event");
        if (!"group".equals(payload.path("message").path("chat_type").asText())) {
            return ResponseEntity.ok(Map.of("code", 0));
        }
        groupHandler.handle(config, payload);
        return ResponseEntity.ok(Map.of("code", 0));
    }
}