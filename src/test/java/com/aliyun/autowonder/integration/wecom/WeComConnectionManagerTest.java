package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.im.*;
import com.aliyun.autowonder.redis.RedisManager;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import redis.clients.jedis.*;
import redis.clients.jedis.params.SetParams;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class WeComConnectionManagerTest {
    final RedisManager redis = mock(RedisManager.class);
    final JedisPool pool = mock(JedisPool.class);
    final Jedis jedis = mock(Jedis.class);
    final PlatformImChannelConfigDao dao = mock(PlatformImChannelConfigDao.class);
    final PlatformImChannelConfigService configs = mock(PlatformImChannelConfigService.class);
    final WeComSocketClient socket = mock(WeComSocketClient.class);
    final ObjectMapper json = new ObjectMapper();
    @SuppressWarnings("unchecked")
    WeComConnectionManager manager() {
        when(redis.getJedisPool()).thenReturn(pool); when(pool.getResource()).thenReturn(jedis);
        when(jedis.get(anyString())).thenReturn("lease-owner");
        return new WeComConnectionManager(redis,dao,configs,mock(ObjectProvider.class),json,(c,s,inbound) -> socket);
    }
    PlatformImChannelConfigDO config() {
        var c = new PlatformImChannelConfigDO(); c.setId(1L); c.setProvider("WECOM"); c.setPurpose("NOTIFY"); c.setAppKey("bot"); c.setEnabled(1); c.setVersion(0); c.setRouteVersion(3L); return c;
    }
    @Test void onlyLeaseOwnerConnectsAndLosingLeaseImmediatelyClosesSocket() {
        var manager=manager(); var c=config(); when(dao.findByProviderAndPurpose("WECOM","NOTIFY")).thenReturn(c);
        when(configs.decryptSecret(c)).thenReturn("secret");
        when(jedis.set(anyString(),anyString(),any(SetParams.class))).thenReturn("OK");
        when(jedis.eval(anyString(),anyList(),anyList())).thenReturn(1L);
        manager.start(); manager.tick(); verify(configs).decryptSecret(c);
        when(jedis.eval(anyString(),anyList(),anyList())).thenReturn(0L);
        manager.tick(); verify(socket).close(); manager.stop();
    }
    @Test void anotherOwnerPreventsOpeningACompetingConnection() {
        var manager=manager(); when(dao.findByProviderAndPurpose("WECOM","NOTIFY")).thenReturn(config());
        manager.start(); manager.tick(); verify(configs,never()).decryptSecret(any()); verifyNoInteractions(socket); manager.stop();
    }
    @Test void crossReplicaRpcReturnsOnlyAfterAckAndCarriesTargetVersionWithoutCredentials() throws Exception {
        var manager=manager(); when(jedis.lpop(startsWith("autowonder:wecom:response:"))).thenReturn("ok");
        manager.sendMarkdown(config(),"user-1","通知");
        var value=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(jedis).rpush(eq("autowonder:wecom:outbound:1"),value.capture());
        var wire=json.readTree(value.getValue()); assertEquals(3L,wire.path("routeVersion").asLong());
        assertEquals("user-1",wire.path("body").path("chatid").asText());
        assertFalse(value.getValue().contains("secret")); verify(jedis,atLeast(2)).close(); manager.stop();
    }
    @Test void unknownAckNeverBecomesDefiniteFailureOrAutomaticRetry() {
        var manager=manager(); when(jedis.lpop(startsWith("autowonder:wecom:response:"))).thenReturn("unknown");
        var failure=assertThrows(WeComTransportException.class,()->manager.sendMarkdown(config(),"user-1","hello"));
        assertTrue(failure.unknown()); assertFalse(failure.retryable()); manager.stop();
    }
}
