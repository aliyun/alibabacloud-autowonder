package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.executor.ExecutorDO;
import com.aliyun.autowonder.executor.ExecutorDao;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.redis.RedisManager;
import com.aliyun.autowonder.websocket.ExecutorSession;
import com.aliyun.autowonder.websocket.PresenceManager;
import com.aliyun.autowonder.websocket.SessionRegistry;
import org.junit.jupiter.api.Test;

import javax.websocket.RemoteEndpoint;
import javax.websocket.Session;
import java.util.List;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerGatewayTest {
    @Test void onlyAnAuthorizedExecutorCanCompleteTheSingleRead() throws Exception {
        var executors = mock(ExecutorDao.class);
        var executor = new ExecutorDO();
        executor.setTenantId(7L);
        executor.setId(5L);
        when(executors.listAll(7L,null)).thenReturn(List.of(executor));
        var presence = mock(PresenceManager.class);
        when(presence.presenceStates(List.of(5L))).thenReturn(Map.of());
        var registry = mock(SessionRegistry.class);
        var cache = new HashMap<String,String>();
        var redis = mock(RedisManager.class);
        when(redis.set(anyString(), anyString(), anyInt())).thenAnswer(call -> {
            cache.put(call.getArgument(0),call.getArgument(1));
            return true;
        });
        when(redis.getAndDelete(anyString())).thenAnswer(call -> cache.remove(call.getArgument(0)));
        var gateway = new ListenerGateway(true,executors,presence,registry,redis);
        var def = ListenerEvaluationTest.definition();
        var parameters = new JSONObject(Map.of("repo","sample"));
        assertFalse(gateway.ready(8));
        assertEquals("NO_EXECUTOR",gateway.query(7,def,parameters).error());
        verifyNoInteractions(registry,redis);
        when(presence.presenceStates(List.of(5L))).thenReturn(Map.of(5L,
                new PresenceManager.ExecutorPresence(true,Set.of("LISTENER_SCRIPT_V2"),"v","m")));
        var socket = mock(Session.class);
        var remote = mock(RemoteEndpoint.Basic.class);
        when(socket.isOpen()).thenReturn(true);
        when(socket.getBasicRemote()).thenReturn(remote);
        when(registry.findByExecutorId(5)).thenReturn(new ExecutorSession(5,10,7,socket));
        doAnswer(call -> {
            var frame = JSONObject.parseObject(call.getArgument(0));
            assertEquals(Set.of("type","queryId","workspaceId","executorId","script","parameters","eventTypes","timeoutSeconds"),
                    frame.keySet());
            assertEquals("LISTENER_QUERY",frame.getString("type"));
            assertEquals(parameters,frame.getJSONObject("parameters"));
            assertEquals(def.get("script"),frame.get("script"));
            assertEquals(List.of("NEW","CLOSED"),frame.get("eventTypes"));
            var reply = new JSONObject(Map.of("queryId",frame.getString("queryId"), "success",true,
                    "complete",false, "data",Map.of("state","ready")));
            gateway.complete(8,5,reply);
            gateway.complete(7,6,reply);
            assertTrue(cache.containsValue("pending"));
            gateway.complete(7,5,reply);
            gateway.complete(7,5,reply.fluentPut("complete",true));
            return null;
        }).when(remote).sendText(anyString());
        var result = gateway.query(7,def,parameters);
        assertEquals("INCOMPLETE",result.error());
        assertNull(result.data());
        assertTrue(cache.isEmpty());
        verify(remote).sendText(anyString());
    }
}
