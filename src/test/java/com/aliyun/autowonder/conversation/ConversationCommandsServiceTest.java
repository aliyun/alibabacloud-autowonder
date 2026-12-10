package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.redis.RedisManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ConversationCommandsServiceTest {

    private AgentConversationDao convDao;
    private ConversationTransport transport;
    private RedisManager redis;
    private ConversationBrowserEventPublisher publisher;
    private ConversationCommandsService service;

    @BeforeEach
    void setUp() {
        convDao = mock(AgentConversationDao.class);
        transport = mock(ConversationTransport.class);
        redis = mock(RedisManager.class);
        publisher = mock(ConversationBrowserEventPublisher.class);
        service = new ConversationCommandsService(convDao, transport, redis);
        service.setBrowserEventPublisher(publisher);
    }

    private AgentConversationDO conv() {
        AgentConversationDO c = new AgentConversationDO();
        c.setId(42L);
        c.setTenantId(1L);
        c.setExecutorId(7L);
        return c;
    }

    /** Dispatch the probe only when the dedup lock is acquired. */
    @Test
    void refreshSendsProbeWhenLockAcquired() {
        when(convDao.findById(1L, 42L)).thenReturn(conv());
        when(redis.setIfAbsent(anyString(), anyString(), anyLong())).thenReturn(true);

        service.refresh(1L, 42L);

        verify(transport).sendCommandsProbe(argThat(c -> c.getId() == 42L));
    }

    /** With a probe already in flight (lock not acquired), do not dispatch again, avoiding a spawn storm. */
    @Test
    void refreshSkipsWhenProbeInFlight() {
        when(convDao.findById(1L, 42L)).thenReturn(conv());
        when(redis.setIfAbsent(anyString(), anyString(), anyLong())).thenReturn(false);

        service.refresh(1L, 42L);

        verify(transport, never()).sendCommandsProbe(any());
    }

    /** An OK result writes the Redis snapshot and pushes the commands verbatim to the browser. */
    @Test
    void onResultOkWritesSnapshotAndPublishes() {
        String cmds = "{\"availableCommands\":[{\"name\":\"quest\"}]}";
        when(convDao.findById(1L, 42L)).thenReturn(conv());

        service.onResult(1L, 7L, 42L, "OK", cmds, "");

        verify(redis).setWithExpire(eq("autowonder:clarification:commands:v1:42"), anyString(),
                anyLong());
        verify(publisher).publishServerEvent(eq(1L), eq(42L), eq(0L), eq("acp_commands"),
                eq("{\"type\":\"acp_commands\",\"data\":" + cmds + "}"));
    }

    /** A non-OK result writes no snapshot and pushes nothing to the browser (the frontend retries on the next open). */
    @Test
    void onResultFailureDoesNotWriteSnapshot() {
        when(convDao.findById(1L, 42L)).thenReturn(conv());

        service.onResult(1L, 7L, 42L, "TIMEOUT", "", "boom");

        verify(redis, never()).setWithExpire(anyString(), anyString(), anyLong());
        verify(publisher, never()).publishServerEvent(anyLong(), anyLong(), anyLong(), anyString(),
                anyString());
    }

    /**
     * The conversationId in the returned frame is supplied by the executor and ownership must be
     * validated (mirroring persistEvent): otherwise any online executor could spoof another user's
     * conversationId and inject arbitrary commands into someone else's snapshot and browser event
     * channel. Unbound conversations and executorId mismatches must both be dropped silently.
     */
    @Test
    void onResultIgnoresForeignExecutor() {
        // Conversation does not exist
        when(convDao.findById(1L, 42L)).thenReturn(null);
        service.onResult(1L, 7L, 42L, "OK", "{\"availableCommands\":[{\"name\":\"quest\"}]}", "");
        // Conversation bound to a different executor
        when(convDao.findById(1L, 43L)).thenReturn(conv());
        service.onResult(1L, 8L, 43L, "OK", "{\"availableCommands\":[{\"name\":\"quest\"}]}", "");
        // Conversation never bound to an executor
        AgentConversationDO unbound = conv();
        unbound.setExecutorId(null);
        when(convDao.findById(1L, 44L)).thenReturn(unbound);
        service.onResult(1L, 7L, 44L, "OK", "{\"availableCommands\":[{\"name\":\"quest\"}]}", "");
        // Malformed conversationId
        service.onResult(1L, 7L, 0L, "OK", "{\"availableCommands\":[{\"name\":\"quest\"}]}", "");

        verify(redis, never()).setWithExpire(anyString(), anyString(), anyLong());
        verify(publisher, never()).publishServerEvent(anyLong(), anyLong(), anyLong(), anyString(),
                anyString());
        verify(convDao, never()).findById(1L, 0L);
    }

    /** Conversation-detail seed: on a snapshot hit, parse it into a VO list. */
    @Test
    void snapshotReturnsParsedCommands() {
        when(redis.getString("autowonder:clarification:commands:v1:42"))
                .thenReturn("{\"availableCommands\":[{\"name\":\"quest\",\"description\":\"d\"}]}");

        var list = service.snapshot(1L, 42L);

        assertEquals(1, list.size());
        assertEquals("quest", list.get(0).getName());
    }

    /** With no cache, return an empty list rather than null; the frontend uses this to decide whether to trigger a probe. */
    @Test
    void snapshotEmptyWhenNoCache() {
        when(redis.getString(anyString())).thenReturn(null);

        assertTrue(service.snapshot(1L, 42L).isEmpty());
    }

    /** A Redis read failure only loses the instant-display seed: degrade to an empty list and never throw into the conversation detail (work item 55411 fix requirement 3). */
    @Test
    void snapshotDegradesToEmptyListWhenRedisReadFails() {
        when(redis.getString(anyString())).thenThrow(new RuntimeException("redis down"));

        assertTrue(service.snapshot(1L, 42L).isEmpty());
    }

    /** A Redis write failure must not drag down the browser: the realtime command push still goes out; the two are independent helper actions. */
    @Test
    void onResultStillPublishesToBrowserWhenRedisWriteFails() {
        String cmds = "{\"availableCommands\":[{\"name\":\"quest\"}]}";
        when(convDao.findById(1L, 42L)).thenReturn(conv());
        doThrow(new RuntimeException("redis down"))
                .when(redis).setWithExpire(anyString(), anyString(), anyLong());

        service.onResult(1L, 7L, 42L, "OK", cmds, "");

        verify(publisher).publishServerEvent(eq(1L), eq(42L), eq(0L), eq("acp_commands"),
                eq("{\"type\":\"acp_commands\",\"data\":" + cmds + "}"));
    }

    /** A browser push failure also drops only the realtime commands; the snapshot is persisted, and no exception escapes into the executor frame handling chain. */
    @Test
    void onResultDegradesWhenBrowserPublishFails() {
        when(convDao.findById(1L, 42L)).thenReturn(conv());
        doThrow(new RuntimeException("push failed"))
                .when(publisher).publishServerEvent(anyLong(), anyLong(), anyLong(), anyString(),
                        anyString());

        service.onResult(1L, 7L, 42L, "OK", "{\"availableCommands\":[{\"name\":\"quest\"}]}", "");

        verify(redis).setWithExpire(eq("autowonder:clarification:commands:v1:42"), anyString(),
                anyLong());
    }

    /** A Redis failure while acquiring the lock makes it impossible to tell whether a probe is in flight: skip this probe and degrade, never fail the API. */
    @Test
    void refreshSkipsProbeWhenRedisLockFails() {
        when(convDao.findById(1L, 42L)).thenReturn(conv());
        when(redis.setIfAbsent(anyString(), anyString(), anyLong()))
                .thenThrow(new RuntimeException("redis down"));

        service.refresh(1L, 42L);

        verify(transport, never()).sendCommandsProbe(any());
    }
}
