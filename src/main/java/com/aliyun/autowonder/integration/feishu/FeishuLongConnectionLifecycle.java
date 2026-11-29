package com.aliyun.autowonder.integration.feishu;

import com.aliyun.autowonder.im.PlatformImChannelConfigDO;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Reconciles the Feishu persistent connection with the persisted shared group-chat config on
 * startup and periodically, so saves, channel switches, disablement and restarts converge without
 * a dedicated message bus.
 */
@Component
public class FeishuLongConnectionLifecycle implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(FeishuLongConnectionLifecycle.class);

    private final FeishuLongConnectionProperties properties;
    private final FeishuLongConnectionClientManager manager;
    private final PlatformImChannelConfigService imConfigs;
    private volatile boolean running;

    public FeishuLongConnectionLifecycle(FeishuLongConnectionProperties properties,
                                         FeishuLongConnectionClientManager manager) {
        this(properties, manager, null);
    }

    @Autowired
    public FeishuLongConnectionLifecycle(FeishuLongConnectionProperties properties,
                                         FeishuLongConnectionClientManager manager,
                                         PlatformImChannelConfigService imConfigs) {
        this.properties = properties;
        this.manager = manager;
        this.imConfigs = imConfigs;
    }

    @Override
    public void start() {
        running = true;
        if (!properties.isEnabled()) {
            return;
        }
        reconcile();
    }

    @Scheduled(fixedDelayString = "${autowonder.feishu.long-connection.reconcile-fixed-delay-ms:30000}")
    public void reconcile() {
        if (!running || !properties.isEnabled()) {
            return;
        }
        try {
            manager.reconcile(desiredConfig());
        } catch (RuntimeException e) {
            log.warn("failed to reconcile Feishu persistent connection");
        }
    }

    private PlatformImChannelConfigDO desiredConfig() {
        if (imConfigs == null) {
            return null;
        }
        try {
            if (!"FEISHU".equals(imConfigs.selectedProvider())) {
                return null;
            }
            return imConfigs.findGroupChat("FEISHU");
        } catch (RuntimeException e) {
            log.warn("failed to read Feishu shared group-chat config");
            return null;
        }
    }

    @Override
    public void stop() {
        manager.stopAll();
        running = false;
    }

    @Override
    public boolean isRunning() {
        return running;
    }
}