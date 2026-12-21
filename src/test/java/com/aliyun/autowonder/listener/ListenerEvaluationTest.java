package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.json.JSONObject;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class ListenerEvaluationTest {
    static JSONObject definition() {
        return JSONObject.parseObject("""
            {"name":"Checks","properties":[{"name":"repo","type":"string","primaryKey":true,"required":true},
              {"name":"num","type":"integer","primaryKey":true,"required":true},
              {"name":"active","type":"boolean","primaryKey":false,"required":false}],
             "context":["lastSuccessAt"],"defaultIntervalSeconds":900,"maxConcurrency":10,
             "script":"async function check(params){return {events:[]}}",
             "events":[{"key":"NEW","name":"New","stop":false},{"key":"CLOSED","name":"Closed","stop":true}]}
            """);
    }

    @Test void onlyExplicitContextIsInjectedAndFirstSuccessStartsAtRegistration() {
        var def = definition();
        ListenerRules.definition(def);
        var system = ListenerRules.context(9,1000,2000,3000,0);
        var args = ListenerRules.inputs(def,JSONObject.parseObject(
                "{'num':0,'repo':'example','active':false,'lastSuccessAt':'overridden'}".replace('\'', '"')),system);
        assertEquals(4,args.size());
        assertEquals(false,args.get("active"));
        assertEquals("1970-01-01T00:00:03Z",args.get("lastSuccessAt"));
        assertFalse(args.containsKey("workitemId"));
    }

    @Test void rejectsCollisionsDuplicateEventsAndNoKey() {
        var def = definition();
        def.getJSONArray("properties").getJSONObject(1).put("name","lastSuccessAt");
        assertThrows(BizException.class, () -> ListenerRules.definition(def));
        var duplicate = definition();
        duplicate.getJSONArray("events").getJSONObject(1).put("name","New");
        assertThrows(BizException.class, () -> ListenerRules.definition(duplicate));
        var noKey = definition();
        for (int i=0;i<2;i++) noKey.getJSONArray("properties").getJSONObject(i).put("primaryKey",false);
        assertThrows(BizException.class, () -> ListenerRules.definition(noKey));
    }

    @Test void rejectsUnknownOrMalformedEventsButEmptyIsSuccess() {
        assertTrue(ListenerEvaluation.events(definition(), JSONObject.parseObject("{\"events\":[]}")).isEmpty());
        for (var raw : new String[]{"{}", "{\"events\":[{\"type\":\"OTHER\",\"id\":\"a\"}]}",
                "{\"events\":[{\"type\":\"NEW\",\"id\":\" \"}]}", "{\"events\":[{\"type\":\"NEW\",\"id\":1}]}"}) {
            assertThrows(BizException.class, () -> ListenerEvaluation.events(definition(),JSONObject.parseObject(raw)));
        }
    }
}
