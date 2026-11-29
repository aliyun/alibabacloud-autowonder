package com.aliyun.autowonder.im;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.im.dto.PlatformImChannelConfigVO;
import com.aliyun.autowonder.im.dto.UpdateDingTalkChannelRequest;
import com.aliyun.autowonder.integration.wecom.WecomBindingDao;
import com.aliyun.autowonder.security.crypto.SecretCrypto;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PlatformImChannelConfigServiceWecomTest {

    private static UpdateDingTalkChannelRequest request(boolean enabled, String botId,
                                                        String secret) {
        UpdateDingTalkChannelRequest request = new UpdateDingTalkChannelRequest();
        request.setEnabled(enabled);
        request.setAppKey(botId);
        request.setAppSecret(secret);
        return request;
    }

    private static PlatformImChannelConfigDO stored(String appKey, String credentialRef) {
        PlatformImChannelConfigDO config = new PlatformImChannelConfigDO();
        config.setId(9L);
        config.setProvider("WECOM");
        config.setPurpose("NOTIFY");
        config.setEnabled(1);
        config.setAppKey(appKey);
        config.setCredentialRef(credentialRef);
        config.setRouteVersion(4L);
        return config;
    }

    @Test
    void savesOneEncryptedCredentialPairForNotificationsAndGroupChat() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        SecretCrypto keys = mock(SecretCrypto.class);
        when(keys.encrypt("secret-1")).thenReturn("ciphertext-wecom");
        PlatformImChannelConfigService service = new PlatformImChannelConfigService(dao, keys);

        PlatformImChannelConfigVO result = service.updateWecom(100L,
                request(true, " bot-1 ", "secret-1"));

        ArgumentCaptor<PlatformImChannelConfigDO> captor =
                ArgumentCaptor.forClass(PlatformImChannelConfigDO.class);
        verify(dao).upsert(captor.capture());
        PlatformImChannelConfigDO saved = captor.getValue();
        assertEquals("WECOM", saved.getProvider());
        assertEquals("NOTIFY", saved.getPurpose());
        assertEquals("LONG_CONNECTION", saved.getSubscriptionMode());
        assertEquals("bot-1", saved.getAppKey());
        assertEquals("ciphertext-wecom", saved.getCredentialRef());
        assertEquals(1, saved.getEnabled());
        assertTrue(result.isReady());
        assertTrue(result.isSelected());
        assertEquals("NOT_APPLICABLE", result.getConnectionStatus());
        verify(dao).disableOthers("WECOM", "NOTIFY", 100L);
        verify(dao).switchProvider("WECOM");
    }

    @Test
    void blankBotIdAndSecretKeepTheStoredCredential() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        SecretCrypto keys = mock(SecretCrypto.class);
        PlatformImChannelConfigDO existing = stored("old-bot", "ciphertext-old");
        when(dao.findByProviderAndPurpose("WECOM", "NOTIFY")).thenReturn(existing);
        PlatformImChannelConfigService service = new PlatformImChannelConfigService(dao, keys);

        service.updateWecom(100L, request(true, "  ", "  "));

        verify(keys, never()).encrypt(anyString());
        ArgumentCaptor<PlatformImChannelConfigDO> captor =
                ArgumentCaptor.forClass(PlatformImChannelConfigDO.class);
        verify(dao).upsert(captor.capture());
        assertEquals("old-bot", captor.getValue().getAppKey());
        assertEquals("ciphertext-old", captor.getValue().getCredentialRef());
    }

    @Test
    void changingTheBotIdRequiresASecret() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        PlatformImChannelConfigService service =
                new PlatformImChannelConfigService(dao, mock(SecretCrypto.class));
        when(dao.findByProviderAndPurpose("WECOM", "NOTIFY"))
                .thenReturn(stored("old-bot", "ciphertext-old"));

        BizException error = assertThrows(BizException.class,
                () -> service.updateWecom(100L, request(true, "new-bot", null)));

        assertEquals("10001", error.getCode());
        assertEquals("im.wecom_secret_required", error.getMessageKey());
        verify(dao, never()).upsert(org.mockito.ArgumentMatchers.any());
    }

    @Test
    void changingTheBotIdInvalidatesOldBindingsAndIdentities() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        SecretCrypto keys = mock(SecretCrypto.class);
        WecomBindingDao bindings = mock(WecomBindingDao.class);
        UserImIdentityDao identities = mock(UserImIdentityDao.class);
        when(dao.findByProviderAndPurpose("WECOM", "NOTIFY"))
                .thenReturn(stored("old-bot", "ciphertext-old"));
        when(keys.encrypt("new-secret")).thenReturn("ciphertext-new");
        PlatformImChannelConfigService service = new PlatformImChannelConfigService(dao, keys);
        service.setWecomIdentityStore(bindings, identities);

        service.updateWecom(100L, request(true, "new-bot", "new-secret"));

        verify(bindings).deleteByPlatformConfig(9L);
        verify(identities).softDeleteByProvider("WECOM", 100L);
    }

    @Test
    void enabledConfigurationWithoutASecretIsRejected() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        PlatformImChannelConfigService service =
                new PlatformImChannelConfigService(dao, mock(SecretCrypto.class));

        BizException error = assertThrows(BizException.class,
                () -> service.updateWecom(100L, request(true, "bot-1", null)));

        assertEquals("28001", error.getCode());
    }

    @Test
    void wecomReadinessOnlyNeedsTheBotIdAndSecret() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        when(dao.selectedProvider()).thenReturn("WECOM");
        when(dao.findByProviderAndPurpose("WECOM", "NOTIFY"))
                .thenReturn(stored("bot-1", "ciphertext-wecom"));
        PlatformImChannelConfigService service =
                new PlatformImChannelConfigService(dao, mock(SecretCrypto.class));

        assertTrue(service.isReady("WECOM"));
        assertTrue(service.isGroupChatReady("WECOM"));
    }

    @Test
    void wecomAlwaysUsesTheLongConnectionSubscriptionMode() {
        assertEquals(PlatformImChannelConfigService.SUBSCRIPTION_MODE_LONG_CONNECTION,
                PlatformImChannelConfigService.subscriptionMode(stored("bot", "kms")));
        assertTrue(PlatformImChannelConfigService.isLongConnection(stored("bot", "kms")));
        assertFalse(PlatformImChannelConfigService.isLongConnection(null));
    }

    @Test
    void botIdAndRequestAreRequired() {
        PlatformImChannelConfigService service = new PlatformImChannelConfigService(
                mock(PlatformImChannelConfigDao.class), mock(SecretCrypto.class));

        assertEquals("10001", assertThrows(BizException.class,
                () -> service.updateWecom(100L, null)).getCode());
        assertEquals("im.wecom_bot_id_required", assertThrows(BizException.class,
                () -> service.updateWecom(100L, request(false, null, null))).getMessageKey());
    }

    @Test
    void groupChatUpdateAcceptsTheSharedWecomIdentityWithoutARobotCode() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        PlatformImChannelConfigService service =
                new PlatformImChannelConfigService(dao, mock(SecretCrypto.class));
        com.aliyun.autowonder.im.dto.UpdateGroupChatConfigRequest request =
                new com.aliyun.autowonder.im.dto.UpdateGroupChatConfigRequest();
        request.setAppKey(" bot-1 ");
        request.setAppSecret("secret-1");
        request.setEnabled(false);

        var result = service.updateGroupChat(100L, "WECOM", request);

        ArgumentCaptor<PlatformImChannelConfigDO> captor =
                ArgumentCaptor.forClass(PlatformImChannelConfigDO.class);
        verify(dao).upsert(captor.capture());
        assertEquals("bot-1", captor.getValue().getAppKey());
        assertNull(captor.getValue().getRobotCode());
        assertEquals(PlatformImChannelConfigService.SUBSCRIPTION_MODE_LONG_CONNECTION,
                captor.getValue().getSubscriptionMode());
        assertEquals("WECOM", result.getProvider());
        assertEquals("LONG_CONNECTION", result.getSubscriptionMode());
    }

    @Test
    void groupChatStatusForWecomUsesTheNotificationRow() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        when(dao.findByProviderAndPurpose("WECOM", "NOTIFY"))
                .thenReturn(stored("bot-1", "ciphertext-wecom"));
        when(dao.selectedProvider()).thenReturn("WECOM");
        PlatformImChannelConfigService service =
                new PlatformImChannelConfigService(dao, mock(SecretCrypto.class));

        assertTrue(service.isGroupChatEnabled("WECOM"));
        assertTrue(service.isGroupChatReady("WECOM"));
        assertEquals("bot-1", service.findNotify("WECOM").getAppKey());
    }

    @Test
    void alreadySelectedWecomKeepsTheSelectionInsteadOfSwitching() {
        PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
        SecretCrypto keys = mock(SecretCrypto.class);
        when(dao.findByProviderAndPurpose("WECOM", "NOTIFY"))
                .thenReturn(stored("bot-1", "ciphertext-old"));
        when(dao.selectedProvider()).thenReturn("WECOM");
        when(keys.encrypt("new-secret")).thenReturn("ciphertext-new");
        PlatformImChannelConfigService service = new PlatformImChannelConfigService(dao, keys);

        service.updateWecom(100L, request(true, "bot-1", "new-secret"));

        verify(dao).selectProvider("WECOM");
        verify(dao, never()).switchProvider("WECOM");
        ArgumentCaptor<PlatformImChannelConfigDO> captor =
                ArgumentCaptor.forClass(PlatformImChannelConfigDO.class);
        verify(dao).upsert(captor.capture());
        assertEquals("ciphertext-new", captor.getValue().getCredentialRef());
        assertEquals(4L, captor.getValue().getRouteVersion());
    }
}
