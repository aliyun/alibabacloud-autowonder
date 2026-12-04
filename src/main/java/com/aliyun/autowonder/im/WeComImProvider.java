package com.aliyun.autowonder.im;

import com.aliyun.autowonder.integration.wecom.WeComConnectionManager;
import com.aliyun.autowonder.integration.wecom.WeComTransportException;
import org.springframework.stereotype.Component;

@Component
public class WeComImProvider implements ImProvider {
    private final PlatformImChannelConfigService configs;
    private final WeComConnectionManager connections;
    public WeComImProvider(PlatformImChannelConfigService configs, WeComConnectionManager connections) {
        this.configs = configs; this.connections = connections;
    }
    @Override public String provider() { return "WECOM"; }
    @Override public void send(ImSendCommand command) {
        var config = configs.findEnabled(provider());
        if (config == null || !configs.isReady(provider())) throw new ImDeliveryException(provider(), false, "channel_not_ready", null, null);
        try { connections.sendMarkdown(config, command.externalUserId(), command.markdown()); }
        catch (WeComTransportException e) { throw new ImDeliveryException(provider(), e.retryable() && !e.unknown(), e.code(), null, null); }
    }
}
