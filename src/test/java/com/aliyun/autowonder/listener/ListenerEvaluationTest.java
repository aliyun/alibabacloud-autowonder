package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.json.JSON;
import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

class ListenerEvaluationTest {
    @Test void registrationFiltersHistoryAndResolvedButTakesNewGlobalFeedback() {
        var definition=JSON.parseObject("""
            {"mode":"continuous","fieldMap":{"state":"/state","items":"/items","id":"/id",
            "revision":"/revision","changedAt":"/changedAt","itemState":"/state","summary":"/summary"},
            "trackRevision":true,"startBoundary":"registration",
            "events":[{"key":"feedback","when":{"field":"item.state","op":"eq","value":"published_unresolved"}},
            {"key":"merged","when":{"field":"state","op":"eq","value":"merged"}}]}
            """);
        var sample=JSON.parseObject("""
            {"state":"open","items":[
             {"id":"1","revision":"v1","changedAt":"2026-01-01T00:00:00Z","state":"published_unresolved"},
             {"id":"2","revision":"v1","changedAt":"2026-01-03T00:00:00Z","state":"resolved"},
             {"id":"3","revision":"v1","changedAt":"2026-01-03T00:00:00Z","state":"published_unresolved"}]}
            """);
        var result=ListenerEvaluation.evaluate(definition,sample,Instant.parse("2026-01-02T00:00:00Z"),Set.of(),false);
        assertEquals(1,result.events().size());
        assertEquals("3",result.events().getFirst().getString("id"));
    }
}
