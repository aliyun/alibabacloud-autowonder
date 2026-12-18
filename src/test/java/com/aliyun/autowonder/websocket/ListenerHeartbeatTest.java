package com.aliyun.autowonder.websocket;

import com.aliyun.autowonder.json.JSONObject;
import org.junit.jupiter.api.Test;
import java.util.List;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class ListenerHeartbeatTest {
    @Test void scopesScriptCapabilityToTheAuthenticatedWorkspaceWithoutAffectingExistingFeatures() {
        var features = List.of("dispatch_inventory_v1","LISTENER_SCRIPT_V2");
        var frame = new JSONObject(Map.of("protocolFeatures",features,"listenerScriptWorkspaceIds",List.of(7)));
        InboundFrameRouter.restrictListenerScript(frame,7);
        assertEquals(features,frame.get("protocolFeatures"));
        InboundFrameRouter.restrictListenerScript(frame,8);
        assertEquals(List.of("dispatch_inventory_v1"),frame.get("protocolFeatures"));
        var legacy = new JSONObject(Map.of("protocolFeatures",features));
        InboundFrameRouter.restrictListenerScript(legacy,7);
        assertEquals(List.of("dispatch_inventory_v1"),legacy.get("protocolFeatures"));
    }
}
