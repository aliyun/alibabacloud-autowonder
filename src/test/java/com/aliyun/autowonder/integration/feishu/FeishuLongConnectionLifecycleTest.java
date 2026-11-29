package com.aliyun.autowonder.integration.feishu;

import com.aliyun.autowonder.im.PlatformImChannelConfigDO;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class FeishuLongConnectionLifecycleTest {

    private final FeishuLongConnectionProperties properties = new FeishuLongConnectionProperties();
    private final FeishuLongConnectionClientManager manager =
            mock(FeishuLongConnectionClientManager.class);
    private final PlatformImChannelConfigService imConfigs =
            mock(PlatformImChannelConfigService.class);

    @Test
    void disabledPropertiesSkipStartupReconciliation() {
        properties.setEnabled(false);
        FeishuLongConnectionLifecycle lifecycle =
                new FeishuLongConnectionLifecycle(properties, manager, imConfigs);

        lifecycle.start();

        assertTrue(lifecycle.isRunning());
        verifyNoInteractions(manager, imConfigs);
    }

    @Test
    void startReconcilesTheSelectedFeishuGroupChat() {
        PlatformImChannelConfigDO config = new PlatformImChannelConfigDO();
        config.setId(50L);
        when(imConfigs.selectedProvider()).thenReturn("FEISHU");
        when(imConfigs.findGroupChat("FEISHU")).thenReturn(config);
        FeishuLongConnectionLifecycle lifecycle =
                new FeishuLongConnectionLifecycle(properties, manager, imConfigs);

        lifecycle.start();

        verify(manager).reconcile(config);
    }

    @Test
    void otherSelectedChannelsStopTheConnection() {
        when(imConfigs.selectedProvider()).thenReturn("DINGTALK");
        FeishuLongConnectionLifecycle lifecycle =
                new FeishuLongConnectionLifecycle(properties, manager, imConfigs);

        lifecycle.start();

        verify(manager).reconcile(null);
    }

    @Test
    void readAndReconcileFailuresNeverBreakTheScheduler() {
        when(imConfigs.selectedProvider()).thenThrow(new IllegalStateException("db down"));
        FeishuLongConnectionLifecycle lifecycle =
                new FeishuLongConnectionLifecycle(properties, manager, imConfigs);
        lifecycle.start();

        verify(manager).reconcile(null);

        org.mockito.Mockito.doReturn("FEISHU").when(imConfigs).selectedProvider();
        org.mockito.Mockito.doReturn(new PlatformImChannelConfigDO())
                .when(imConfigs).findGroupChat("FEISHU");
        doThrow(new IllegalStateException("start failed")).when(manager).reconcile(any());
        lifecycle.reconcile();
    }

    @Test
    void scheduledReconcileDoesNothingBeforeStartOrWithoutConfigService() {
        FeishuLongConnectionLifecycle lifecycle =
                new FeishuLongConnectionLifecycle(properties, manager, imConfigs);

        lifecycle.reconcile();
        verifyNoInteractions(manager);

        FeishuLongConnectionLifecycle withoutService =
                new FeishuLongConnectionLifecycle(properties, manager, null);
        withoutService.start();
        verify(manager).reconcile(null);
    }

    @Test
    void stopReleasesConnections() {
        FeishuLongConnectionLifecycle lifecycle =
                new FeishuLongConnectionLifecycle(properties, manager, imConfigs);
        lifecycle.start();
        verify(manager).reconcile(null);
        clearInvocations(manager);

        lifecycle.stop();

        assertFalse(lifecycle.isRunning());
        verify(manager).stopAll();
        verify(manager, never()).reconcile(any());
    }
}