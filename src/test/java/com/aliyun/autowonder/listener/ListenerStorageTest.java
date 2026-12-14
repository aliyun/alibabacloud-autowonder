package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.artifact.ArtifactDO;
import com.aliyun.autowonder.artifact.ArtifactDao;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchService;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.workitem.WorkitemDao;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.dispatch.DispatchWorkflowSnapshotStore;
import com.aliyun.autowonder.storage.ObjectStorage;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerStorageTest {
    private JdbcTemplate db;
    private ListenerRuns runs;
    private ListenerService service;
    private JSONObject definition;
    private ListenerGateway gateway;

    @BeforeEach void setup() {
        var data = new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new FileSystemResource("docs/migration/V131__active_listener.sql")).execute(data);
        db = new JdbcTemplate(data);
        var manager = new DataSourceTransactionManager(data);
        runs = new ListenerRuns(db,manager);
        gateway = mock(ListenerGateway.class);
        when(gateway.enabled()).thenReturn(true);
        service = new ListenerService(db,manager,gateway,runs,mock(ListenerActions.class));
        definition=JSON.parseObject("""
            {"mode":"continuous","defaultIntervalSeconds":900,"maxConcurrency":1,"name":"Review",
             "sourceRef":{"kind":"script","key":"test","version":1},
             "parameterSchema":{"type":"object","required":["id"],"properties":{"id":{"type":"string"}}},
             "fieldMap":{"state":"/state","items":"/items","itemState":"/state","changedAt":"/time","id":"/id"},
             "startBoundary":"registration","trackRevision":false,
             "events":[{"key":"feedback","when":{"field":"item.state","op":"eq","value":"published"}},
                       {"key":"closed","when":{"field":"state","op":"eq","value":"closed"}}]}
            """);
        when(gateway.requireSource(1,definition.getJSONObject("sourceRef"))).thenReturn(definition);
    }

    private JSONObject register(String token,int expected) {
        return service.execute(1,5,"register_listener_template",new JSONObject(Map.of(
                "templateKey","review","idempotencyKey",token,"expectedVersion",expected,"definition",definition)));
    }

    @Test void versionsAndPreviewShareQuotaAndDoNotCreateRuns() {
        assertEquals(register("first",0),register("first",0));
        assertEquals("IDEMPOTENCY_CONFLICT",assertThrows(BizException.class,()->register("first",1)).getCode());
        assertEquals("VERSION_CONFLICT",assertThrows(BizException.class,()->register("stale",0)).getCode());
        var slot=runs.previewSlot(1,"review",1);
        assertNotNull(slot);
        assertNull(runs.previewSlot(1,"review",1));
        definition.put("maxConcurrency",2);
        assertEquals(2,register("second",1).getIntValue("templateVersion"));
        assertNotNull(runs.previewSlot(1,"review",2));
        assertNull(runs.previewSlot(1,"review",2));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM listener_run",Integer.class));
        assertThrows(BizException.class,()->service.template(2,new JSONObject(Map.of("templateKey","review","templateVersion",1))));
    }

    private ListenerRuns.Run install() {
        var data = new JSONObject(Map.of("binding",Map.of("bindingKey","test","onEvent",Map.of(
                "feedback",Map.of("action","comment"),"closed",Map.of("action","stop_target"))),
                "sourceRef",definition.get("sourceRef"),"definition",definition,
                "registeredAt",Instant.parse("2026-01-01T00:00:00Z").toEpochMilli()));
        db.update("INSERT INTO listener_run(id,tenant_id,workitem_id,identity_hash,template_key,template_version,source_key,"
                + "dispatch_id,round_no,state_version,state,due_at,payload) VALUES('sample',1,2,'key','review',1,'test',3,1,1,'ACTIVE',1,?)",
                data.toJSONString());
        return runs.load(1,"sample",false);
    }

    @Test void largeSummariesOnlyAcknowledgeReferencesActuallySent() {
        var run=install();
        run.data.put("target",Map.of("id","42"));
        var events=new ArrayList<JSONObject>();
        for (int i=0;i<40;i++) events.add(new JSONObject(Map.of("id","note-"+i,"summary","x".repeat(240))));
        run.data.put("pending",events);
        String text=ListenerActions.summary(List.of(run),new JSONObject(Map.of("action","notify")));
        var sent=run.data.getJSONArray("pending");
        assertTrue(text.length()<=830);
        assertTrue(sent.size()>0 && sent.size()<40);
        assertTrue(text.contains("note-"+(sent.size()-1)));
        assertFalse(text.contains("note-"+sent.size()));
    }

    @Test void pendingEventsAreRecheckedAndTerminalStateWins() {
        var r=install();
        JSONObject sample=JSON.parseObject("""
            {"state":"open","items":[{"state":"published","id":"c","time":"2026-02-02T00:00:00Z"}]}
            """);
        ListenerPump.observe(r,sample,15);
        assertEquals(15,r.actionAt);
        ListenerPump.fail(r,"TIMEOUT",20);
        assertEquals(15,r.data.getLongValue("lastSuccessAt"));
        assertEquals(0,r.actionAt);
        sample.getJSONArray("items").getJSONObject(0).put("state","resolved");
        ListenerPump.observe(r,sample,25);
        assertFalse(r.data.containsKey("pending"));
        sample.put("state","closed");
        ListenerPump.observe(r,sample,30);
        assertEquals("STOPPED",r.state);
    }

    @Test void stopConfirmationIsBoundToIdentityAndVersion() {
        register("first",0);
        install();
        var args=new JSONObject(Map.of("listenerRunId","sample","action","stop","reason","cancel",
                "idempotencyKey","stop-1","expectedVersion",1));
        var confirm=service.execute(1,5,"control_listener_run",args);
        assertEquals("CONFIRMATION_REQUIRED",confirm.get("code"));
        assertEquals("ACTIVE",runs.get(1,"sample").get("state"));
        args.put("idempotencyKey","stop-2");
        args.put("confirmationRef",confirm.get("confirmationRef"));
        assertThrows(BizException.class,()->service.execute(1,6,"control_listener_run",args));
        assertTrue(service.execute(1,5,"control_listener_run",args).getBooleanValue("accepted"));
        assertEquals("STOPPED",runs.get(1,"sample").get("state"));
        assertThrows(BizException.class,()->runs.get(2,"sample"));
    }

    @Test void pausingDoesNotLetASecondReadOvertakeTheRunningQuery() {
        register("first",0);
        var run=install();
        run.lease="old";
        run.leaseUntil=System.currentTimeMillis()+30000;
        runs.save(run);
        for (var op:List.of("pause","resume")) {
            service.execute(1,5,"control_listener_run",new JSONObject(Map.of("listenerRunId","sample","reason","test",
                    "expectedVersion",runs.load(1,"sample",false).version,"action",op,"idempotencyKey",op)));
            assertNull(runs.previewSlot(1,"review",1));
            assertNotEquals("old",runs.load(1,"sample",false).lease);
        }
    }

    @Test void acceptedUploadUsesCanonicalPathAndDoesNotConsumeFailedAttemptsOrForeignEvidence() {
        register("first",0);
        db.execute("CREATE TABLE workitem(tenant_id BIGINT,id BIGINT)");
        db.update("INSERT INTO workitem VALUES(1,2)");
        db.execute("CREATE TABLE dispatch_runtime_event(id BIGINT,tenant_id BIGINT,workitem_id BIGINT,dispatch_id BIGINT,"
                +"seq BIGINT,step_id BIGINT,event_type VARCHAR(64),detail_json TEXT)");
        db.update("INSERT INTO dispatch_runtime_event VALUES(1,1,2,3,1,111,'step.completed',?)",
                "{\"evidenceRefs\":[\"deliverables/delivery-evidence.json\"]}");
        var snapshots=mock(DispatchWorkflowSnapshotStore.class);
        var files=mock(ArtifactDao.class);
        var storage=mock(ObjectStorage.class);
        var receiver=new ListenerRegistration(runs,service,snapshots,files,storage);
        var d=new DispatchDO();
        d.setTenantId(1L); d.setWorkitemId(2L); d.setId(3L);
        String flow="""
                {"listenerProtocol":"LISTENER_QUERY_V1","steps":[{"id":"111","gatePolicy":{
                "evidenceDeclarations":[{"key":"submission","kind":"CODE_REVIEW","when":{"confirmed":true},
                "cardinality":"many","requiredFields":["repository","externalId","commit"]}],
                "listenerBindings":[{"bindingKey":"qa","templateRef":{"templateKey":"review","templateVersion":1},
                "targets":{"from":"evidence","key":"submission","each":true,"keyFields":["repository","externalId"]},
                "parameterBindings":{"id":{"field":"externalId"}},"onEvent":{
                "feedback":{"action":"comment"},"closed":{"action":"stop_target"}}}]}}]}
                """;
        when(snapshots.find(1,3)).thenReturn(new DispatchWorkflowSnapshotStore.Snapshot(3,null,1L,111L,2L,flow,"sha",null));
        var canonical=new ArtifactDO();
        canonical.setTenantId(1L); canonical.setDispatchId(3L); canonical.setWorkitemId(2L);
        canonical.setName("artifacts/output/deliverables/delivery-evidence.json");
        canonical.setOssRef("fixture");
        var failed=new ArtifactDO();
        failed.setTenantId(1L); failed.setDispatchId(3L); failed.setWorkitemId(2L);
        failed.setName("artifacts/attempts/111/attempt-1/deliverables/delivery-evidence.json");
        when(files.listByDispatch(1L,3L)).thenReturn(List.of(failed,canonical));
        when(storage.get("fixture",262144)).thenReturn("""
                {"confirmed":true,"evidence":[
                {"key":"submission","kind":"CODE_REVIEW","repository":"org/a","externalId":"42","commit":"abcdeff"},
                {"key":"submission","kind":"CODE_REVIEW","repository":"org/b","externalId":"42","commit":"1234567"}]}
                """.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        receiver.capture(d,new JSONObject(Map.of("targetType","HUMAN","reasonCode","REQUESTED_HUMAN")));
        receiver.drain(System.currentTimeMillis()+1000);
        assertEquals(2,runs.recovery(1,2).getJSONArray("listenerRunRefs").size());
        assertTrue(runs.recovery(1,2).getJSONArray("registrationIssues").isEmpty());
        verify(storage,only()).get("fixture",262144);
        db.execute("CREATE TABLE status_node(id BIGINT,category VARCHAR(64))");
        db.execute("CREATE TABLE workitem_execution_control(tenant_id BIGINT,workitem_id BIGINT,closed INT)");
        var work=new WorkitemDO();
        work.setId(2L);
        work.setStatusNodeId(10L);
        var items=mock(WorkitemDao.class);
        when(items.findByIdForUpdate(2L,1L)).thenReturn(work);
        var delivery=mock(DispatchService.class);
        when(delivery.listenerSourceCurrent(1,2,3)).thenReturn(true);
        var actions=mock(ListenerActions.class);
        var pump=new ListenerPump(runs,gateway,receiver,actions,items,mock(DispatchDao.class),delivery);
        long now=System.currentTimeMillis();
        var fresh=JSON.parseObject("""
                {"state":"open","items":[{"id":"note","state":"published","time":"2099-01-01T00:00:00Z"}]}
                """);
        for (String id:db.queryForList("SELECT id FROM listener_run",String.class)) {
            var run=runs.load(1,id,false);
            ListenerPump.observe(run,fresh,now);
            runs.save(run);
        }
        pump.deliver(now);
        pump.deliver(now+2000);
        verify(actions,times(1)).perform(eq(work),argThat(group->group.size()==2),any(),anyString());
        for (String id:db.queryForList("SELECT id FROM listener_run",String.class)) {
            var run=runs.load(1,id,false);
            ListenerPump.observe(run,fresh,now+60000);
            assertEquals(0,run.actionAt);
        }
    }
}
