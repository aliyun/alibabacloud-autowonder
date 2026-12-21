package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.artifact.ArtifactDO;
import com.aliyun.autowonder.artifact.ArtifactDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchWorkflowSnapshotStore;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.storage.ObjectStorage;
import org.junit.jupiter.api.*;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.nio.charset.StandardCharsets;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerRegistrationTest {
    private final ListenerGateway gateway = mock(ListenerGateway.class);
    private final DispatchWorkflowSnapshotStore snapshots = mock(DispatchWorkflowSnapshotStore.class);
    private final ArtifactDao artifacts = mock(ArtifactDao.class);
    private final ObjectStorage storage = mock(ObjectStorage.class);
    private JdbcTemplate db;
    private ListenerService service;
    private ListenerRegistration inbox;
    private ListenerRuns runs;
    private final JSONObject ref = new JSONObject(Map.of("templateKey","demo","templateVersion",1));

    @BeforeEach void setup() {
        var ds = new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new FileSystemResource("docs/migration/V171__active_listener.sql")).execute(ds);
        db = new JdbcTemplate(ds);
        db.execute("CREATE TABLE dispatch_runtime_event(id BIGINT,tenant_id BIGINT,workitem_id BIGINT,dispatch_id BIGINT,"
                +"step_id BIGINT,event_type VARCHAR(64),seq BIGINT,detail_json TEXT,event_time TIMESTAMP,gmt_create TIMESTAMP)");
        db.execute("CREATE TABLE workitem(id BIGINT,tenant_id BIGINT,gmt_create TIMESTAMP)");
        db.update("INSERT INTO workitem VALUES(3,1,CURRENT_TIMESTAMP)");
        var manager = new DataSourceTransactionManager(ds);
        runs = new ListenerRuns(db,manager);
        service = new ListenerService(db,manager,gateway,runs,mock(ListenerActions.class));
        inbox = new ListenerRegistration(runs,service,snapshots,artifacts,storage);
        when(gateway.enabled()).thenReturn(true);
        when(gateway.ready(1)).thenReturn(true);
        when(gateway.query(eq(1L),any(),any())).thenReturn(new ListenerGateway.Reply(
                new JSONObject(Map.of("events",List.of())),null));
    }

    private JSONObject draft() {
        var def = ListenerEvaluationTest.definition();
        var trial = service.execute(1,2,"preview_listener",new JSONObject(Map.of("templateKey","demo",
                "definition",def,"parameters",Map.of("repo","sample","num",0))));
        assertTrue(trial.getBooleanValue("complete"));
        return new JSONObject(Map.of("templateKey","demo","expectedVersion",0,"definition",def,
                "trialId",trial.getString("trialId"),"idempotencyKey","create"));
    }

    @Test void trialIsScopedAndBoundToTheExactDefinitionAndDoesNotDispatch() {
        var draft = draft();
        assertThrows(BizException.class,()->service.execute(1,3,"register_listener_template",draft));
        var changed = JSONObject.parseObject(draft.toJSONString());
        changed.getJSONObject("definition").put("maxConcurrency",2);
        assertThrows(BizException.class,()->service.execute(1,2,"register_listener_template",changed));
        var published = service.execute(1,2,"register_listener_template",draft);
        assertFalse(published.getBooleanValue("ready"));
        assertEquals(published,service.execute(1,2,"register_listener_template",draft));
        assertTrue(service.execute(1,2,"deploy_listener_template",new JSONObject(ref)
                .fluentPut("idempotencyKey","deploy")).getBooleanValue("ready"));
        assertTrue(service.execute(1,2,"list_listener_templates",new JSONObject()).getJSONArray("items")
                .getJSONObject(0).getBooleanValue("ready"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM listener_run",Integer.class));
    }

    @Test void anExpiredTrialCannotBePublishedAndAnOfflineDeploymentIsRetryable() {
        var args = draft();
        db.update("UPDATE listener_request SET expires_at=0 WHERE op='trial'");
        assertEquals("TRIAL_REQUIRED",assertThrows(BizException.class,
                ()->service.execute(1,2,"register_listener_template",args)).getCode());
        service.execute(1,2,"register_listener_template",draft());
        when(gateway.ready(1)).thenReturn(false);
        var deploy = new JSONObject(ref).fluentPut("idempotencyKey","deploy");
        assertEquals("NO_EXECUTOR",assertThrows(BizException.class,
                ()->service.execute(1,2,"deploy_listener_template",deploy)).getCode());
        when(gateway.ready(1)).thenReturn(true);
        assertTrue(service.execute(1,2,"deploy_listener_template",deploy).getBooleanValue("ready"));
    }

    @Test void bindingValidationHasNoSideEffectsAndRejectsUnmappedEvents() {
        deploy();
        var routes = new JSONObject(Map.of("NEW", Map.of("action","record")));
        var binding = new JSONObject(Map.of("templateRef",ref,"onEvent",routes));
        var args = new JSONObject(Map.of("binding",binding));
        assertThrows(BizException.class,()->ListenerApi.invoke(service,1,2,"preview_listener_binding",args));
        args.getJSONObject("binding").getJSONObject("onEvent").put("CLOSED",Map.of("action","complete"));
        assertTrue(ListenerApi.invoke(service,1,2,"preview_listener_binding",args).getBooleanValue("valid"));
        assertEquals(0,db.queryForObject("SELECT count(*) FROM listener_registration",Integer.class));
    }

    private void deploy() {
        service.execute(1,2,"register_listener_template",draft());
        service.execute(1,2,"deploy_listener_template",new JSONObject(ref).fluentPut("idempotencyKey","deploy"));
    }

    private void submit(long id,String path,String text) throws Exception {
        var row = new DispatchDO();
        row.setTenantId(1L);
        row.setWorkitemId(3L);
        row.setId(id);
        var snapshot = new DispatchWorkflowSnapshotStore.Snapshot(id,null,4L,5L,6L,"""
            {"listenerProtocol":"LISTENER_SCRIPT_V2","steps":[{"id":"5","gatePolicy":{
              "listenerBindings":[{"templateRef":{"templateKey":"demo","templateVersion":1},
              "onEvent":{"NEW":{"action":"comment"},"CLOSED":{"action":"notify"}}}]}}]}
            ""","digest",null);
        when(snapshots.find(1,id)).thenReturn(snapshot);
        db.update("INSERT INTO dispatch_runtime_event VALUES(1,1,3,?,5,'step.completed',1,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                id,new JSONObject(Map.of("evidenceRefs",List.of(path))).toJSONString());
        var doc = new ArtifactDO();
        doc.setTenantId(1L);
        doc.setWorkitemId(3L);
        doc.setDispatchId(id);
        doc.setName("artifacts/output/"+path);
        doc.setOssRef("ref"+id);
        when(artifacts.listByDispatch(1L,id)).thenReturn(List.of(doc));
        when(storage.get("ref"+id,262144)).thenReturn(text.getBytes(StandardCharsets.UTF_8));
        inbox.capture(row,null);
        inbox.drain(System.currentTimeMillis()+1);
    }

    @Test void repeatedSubmissionAcrossFormatsDoesNotResetCadenceOrReviveStoppedTargets() throws Exception {
        deploy();
        submit(10,"review.md","""
            | repo | num | active |
            | --- | --- | --- |
            | team/a | 0 | false |
            | team/b | 0 | true |
            """);
        var list = db.query("SELECT * FROM listener_run ORDER BY id",(r,i)->new ListenerRuns.Run(r));
        assertEquals(2,list.size());
        var a = list.stream().filter(r->"team/a".equals(r.data.getJSONObject("target").getString("repo"))).findFirst().orElseThrow();
        assertEquals(a.data.getLongValue("registeredAt")+900000,a.due);
        a.data.put("lastSuccessAt",42);
        runs.save(a);
        var b = list.stream().filter(r->r!=a).findFirst().orElseThrow();
        b.stop("MANUAL",5);
        runs.save(b);
        submit(11,"result.json","""
            {"results":[{"num":0,"repo":"team/a","active":true},{"num":0,"repo":"team/b","active":false}]}
            """);
        var after = runs.load(1,a.id,false);
        assertEquals(11,after.dispatch);
        assertEquals(a.due,after.due);
        assertEquals(42,after.data.getLongValue("lastSuccessAt"));
        assertTrue(after.data.getJSONObject("target").getBooleanValue("active"));
        assertEquals("STOPPED",runs.load(1,b.id,false).state);
        submit(9,"review.json","{\"num\":0,\"repo\":\"team/a\",\"active\":false}");
        assertEquals(11,runs.load(1,a.id,false).dispatch);
        assertEquals(2,db.queryForObject("SELECT count(*) FROM listener_run",Integer.class));
    }

    @Test void conflictingRowsAndIncompleteKeysDoNotPreventUnrelatedRegistration() throws Exception {
        deploy();
        submit(12,"release.json","""
            [{"repo":"x","num":0,"active":false},{"repo":"x","num":0,"active":true},
             {"repo":"y"},{"num":2},{"repo":"z","num":3},
             {"repo":"q","num":2,"active":true},{"repo":"q","num":2,"active":"false"}]
            """);
        var result = db.queryForObject("SELECT payload FROM listener_run",String.class);
        assertEquals("z",JSONObject.parseObject(result).getJSONObject("target").getString("repo"));
        assertEquals("FAILED",db.queryForObject("SELECT status FROM listener_registration",String.class));
    }
}
