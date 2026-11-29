package com.aliyun.autowonder.integration.feishu;

import com.aliyun.autowonder.im.ImChannelAdmissionService;
import com.aliyun.autowonder.im.ImGroupChatCredentials;
import com.aliyun.autowonder.im.PlatformImChannelConfigDO;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Owns the single persistent connection of the platform Feishu shared group-chat application.
 * The connection is reconciled against the persisted config: its events are re-checked against
 * the current row before dispatch so a disabled, switched, or HTTP-mode channel cannot keep
 * receiving new business messages.
 */
@Component
public class FeishuLongConnectionClientManager {
    private static final Logger log = LoggerFactory.getLogger(FeishuLongConnectionClientManager.class);
    private static final String FEISHU = "FEISHU";
    private static final String MESSAGE_EVENT = "im.message.receive_v1";

    private final PlatformImChannelConfigService imConfigs;
    private final FeishuInbox inbox;
    private final FeishuBindingService bindings;
    private final FeishuApiClient api;
    private final ImChannelAdmissionService admission;
    private final ObjectMapper json;
    private final FeishuLongConnectionStatusStore statusStore;
    private final FeishuLongConnectionProperties properties;
    private final FeishuLongConnectionClientFactory clientFactory;
    private final FeishuGroupMessageHandler groupHandler;
    private final Map<String, Started> clientsByAppKey = new ConcurrentHashMap<>();

    @Autowired
    public FeishuLongConnectionClientManager(PlatformImChannelConfigService imConfigs,
                                             FeishuInbox inbox, FeishuBindingService bindings,
                                             FeishuApiClient api,
                                             ImChannelAdmissionService admission,
                                             ObjectMapper json,
                                             FeishuLongConnectionStatusStore statusStore,
                                             FeishuLongConnectionProperties properties,
                                             FeishuLongConnectionClientFactory clientFactory) {
        this.imConfigs = imConfigs;
        this.inbox = inbox;
        this.bindings = bindings;
        this.api = api;
        this.admission = admission;
        this.json = json;
        this.statusStore = statusStore;
        this.properties = properties;
        this.clientFactory = clientFactory;
        this.groupHandler = new FeishuGroupMessageHandler(bindings, inbox, json, api, admission);
    }

    /** Starts or restarts the connection only when the persisted config still wants one. */
    public synchronized void start(PlatformImChannelConfigDO config) {
        if (!isEnabledLongConnection(config)) {
            return;
        }
        String appKey = config.getAppKey();
        Snapshot snapshot = Snapshot.from(config);
        Started existing = clientsByAppKey.get(appKey);
        if (existing != null && existing.snapshot().equals(snapshot)) {
            return;
        }
        if (existing != null) {
            log.info("restarting Feishu persistent connection configId={} appKey={}",
                    config.getId(), appKey);
            stopClient(appKey, existing);
        }
        log.info("starting Feishu persistent connection configId={} appKey={}",
                config.getId(), appKey);
        statusStore.markConnecting(config);
        try {
            String secret = sharedSecret(config);
            FeishuLongConnectionClient client = clientFactory.create(config, secret,
                    payload -> dispatch(config.getId(), appKey, payload),
                    () -> statusStore.markConnecting(config),
                    () -> statusStore.markConnected(config));
            client.start(properties.getHandshakeTimeoutMs());
            clientsByAppKey.put(appKey, new Started(client, snapshot, config.getId()));
            statusStore.markConnected(config);
            log.info("Feishu persistent connection connected configId={} appKey={}",
                    config.getId(), appKey);
        } catch (Exception e) {
            statusStore.markFailed(config);
            throw new IllegalStateException(
                    "failed to start Feishu persistent connection configId=" + config.getId(), e);
        }
    }

    public synchronized void stop(PlatformImChannelConfigDO config) {
        if (config == null || config.getAppKey() == null) {
            return;
        }
        Started started = clientsByAppKey.get(config.getAppKey());
        if (started == null || !Objects.equals(started.configId(), config.getId())) {
            return;
        }
        stopClient(config.getAppKey(), started);
    }

    public synchronized void stopAll() {
        for (Map.Entry<String, Started> entry : List.copyOf(clientsByAppKey.entrySet())) {
            stopClient(entry.getKey(), entry.getValue());
        }
    }

    /** Keeps exactly the desired application connected; a {@code null} config stops everything. */
    public synchronized void reconcile(PlatformImChannelConfigDO desired) {
        if (!isEnabledLongConnection(desired)) {
            stopAll();
            return;
        }
        for (Map.Entry<String, Started> entry : List.copyOf(clientsByAppKey.entrySet())) {
            if (!entry.getKey().equals(desired.getAppKey())) {
                log.info("stopping stale Feishu persistent connection appKey={}", entry.getKey());
                stopClient(entry.getKey(), entry.getValue());
            }
        }
        start(desired);
    }

    private void stopClient(String appKey, Started started) {
        clientsByAppKey.remove(appKey);
        try {
            started.client().close();
            log.info("Feishu persistent connection stopped configId={} appKey={}",
                    started.configId(), appKey);
        } catch (RuntimeException e) {
            log.warn("failed to stop Feishu persistent connection configId={} appKey={}",
                    started.configId(), appKey);
        }
        PlatformImChannelConfigDO stopped = new PlatformImChannelConfigDO();
        stopped.setId(started.configId());
        statusStore.markNotConnected(stopped);
    }

    void dispatch(Long configId, String appKey, byte[] payload) {
        PlatformImChannelConfigDO current;
        try {
            current = imConfigs.findGroupChatById(configId);
        } catch (RuntimeException e) {
            // A transient read failure must stay retryable, so the SDK reports a failed ack.
            log.warn("Feishu persistent connection config read failed configId={}", configId);
            throw e;
        }
        if (!isEnabledLongConnection(current)
                || !Objects.equals(current.getAppKey(), appKey)) {
            log.info("Feishu persistent connection event ignored configId={}", configId);
            return;
        }
        JsonNode event;
        try {
            event = json.readTree(payload);
        } catch (Exception e) {
            log.warn("Feishu persistent connection event is not valid JSON configId={}", configId);
            return;
        }
        if (!Objects.equals(appKey, event.path("header").path("app_id").asText())
                || !MESSAGE_EVENT.equals(event.path("header").path("event_type").asText())) {
            log.info("Feishu persistent connection event ignored configId={} reason=event_header",
                    configId);
            return;
        }
        JsonNode message = event.path("event");
        if (!"group".equals(message.path("message").path("chat_type").asText())) {
            return;
        }
        groupHandler.handle(current, message);
    }

    private String sharedSecret(PlatformImChannelConfigDO config) {
        ImGroupChatCredentials credentials = imConfigs.decryptGroupChatCredentials(config);
        if (credentials == null || credentials.appSecret() == null
                || credentials.appSecret().isBlank()) {
            throw new IllegalStateException("shared group chat app secret is unavailable");
        }
        return credentials.appSecret();
    }

    static boolean isEnabledLongConnection(PlatformImChannelConfigDO config) {
        return config != null
                && FEISHU.equals(config.getProvider())
                && Integer.valueOf(1).equals(config.getEnabled())
                && PlatformImChannelConfigService.isLongConnection(config)
                && config.getAppKey() != null && !config.getAppKey().isBlank()
                && config.getCredentialRef() != null && !config.getCredentialRef().isBlank();
    }

    private record Started(FeishuLongConnectionClient client, Snapshot snapshot, Long configId) {
    }

    private record Snapshot(Long configId, String appKey, String credentialRef, String baseUrl) {
        static Snapshot from(PlatformImChannelConfigDO config) {
            return new Snapshot(config.getId(), config.getAppKey(), config.getCredentialRef(),
                    config.getBaseUrl());
        }
    }
}