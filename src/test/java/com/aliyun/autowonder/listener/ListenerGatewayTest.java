package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.executor.ExecutorDO;
import com.aliyun.autowonder.executor.ExecutorDao;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.redis.RedisManager;
import com.aliyun.autowonder.websocket.ExecutorSession;
import com.aliyun.autowonder.websocket.PresenceManager;
import com.aliyun.autowonder.websocket.SessionRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import javax.websocket.RemoteEndpoint;
import javax.websocket.Session;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerGatewayTest {
    @Test void onlyAnAuthorizedExecutorCanCompleteTheSingleRead(@TempDir Path dir) throws Exception {
        var catalog = Files.writeString(dir.resolve("catalog.json"), """
                [{"workspaceId":7,"executorIds":[5],"readOnly":true,
                  "sourceRef":{"kind":"script","key":"demo.status","version":1}}]
                """);
        var executors = mock(ExecutorDao.class);
        var executor = new ExecutorDO();
        executor.setTenantId(7L);
        when(executors.findById(5L)).thenReturn(executor);
        var presence = mock(PresenceManager.class);
        when(presence.isExecutorOnline(5)).thenReturn(true);
        var registry = mock(SessionRegistry.class);
        var cache = new HashMap<String,String>();
        var redis = mock(RedisManager.class);
        when(redis.set(anyString(), anyString(), anyInt())).thenAnswer(call -> {
            cache.put(call.getArgument(0),call.getArgument(1));
            return true;
        });
        when(redis.getAndDelete(anyString())).thenAnswer(call -> cache.remove(call.getArgument(0)));
        var gateway = new ListenerGateway(catalog.toString(),executors,presence,registry,redis);
        var source = gateway.sources(7).getFirst().getJSONObject("sourceRef");
        var parameters = new JSONObject(Map.of("resource","sample"));
        var boundary = Instant.parse("2026-12-14T00:00:00Z");
        assertTrue(gateway.sources(8).isEmpty());
        assertEquals("NO_EXECUTOR",gateway.query(7,source,parameters,boundary).error());
        verifyNoInteractions(registry,redis);
        when(presence.supportsProtocolFeature(5,"LISTENER_QUERY_V1")).thenReturn(true);
        var socket = mock(Session.class);
        var remote = mock(RemoteEndpoint.Basic.class);
        when(socket.isOpen()).thenReturn(true);
        when(socket.getBasicRemote()).thenReturn(remote);
        when(registry.findByExecutorId(5)).thenReturn(new ExecutorSession(5,10,7,socket));
        doAnswer(call -> {
            var frame = JSONObject.parseObject(call.getArgument(0));
            assertEquals(Set.of("type","queryId","workspaceId","executorId","sourceRef","parameters","scope","timeoutSeconds"),
                    frame.keySet());
            assertEquals("LISTENER_QUERY",frame.getString("type"));
            assertEquals(parameters,frame.getJSONObject("parameters"));
            assertEquals(boundary.toString(),frame.getJSONObject("scope").getString("registeredAt"));
            var reply = new JSONObject(Map.of("queryId",frame.getString("queryId"), "success",true,
                    "complete",false, "data",Map.of("state","ready")));
            gateway.complete(8,5,reply);
            gateway.complete(7,6,reply);
            assertTrue(cache.containsValue("pending"));
            gateway.complete(7,5,reply);
            gateway.complete(7,5,reply.fluentPut("complete",true));
            return null;
        }).when(remote).sendText(anyString());
        var result = gateway.query(7,source,parameters,boundary);
        assertEquals("INCOMPLETE",result.error());
        assertNull(result.data());
        assertTrue(cache.isEmpty());
        verify(remote).sendText(anyString());
    }
}
