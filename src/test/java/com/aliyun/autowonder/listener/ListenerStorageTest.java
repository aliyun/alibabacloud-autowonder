package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchDao;
import com.aliyun.autowonder.dispatch.DispatchService;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerStorageTest {
    private JdbcTemplate db;
    private ListenerRuns runs;
    private ListenerPump pump;
    private final ListenerGateway gateway=mock(ListenerGateway.class);
    private final DispatchService delivery=mock(DispatchService.class);
    private final ListenerActions actions=mock(ListenerActions.class);
    private final DispatchDao dispatches=mock(DispatchDao.class);
    private final WorkitemDao items=mock(WorkitemDao.class);
    private final WorkitemDO work=new WorkitemDO();
    private final long start=Instant.parse("2026-01-01T00:00:00Z").toEpochMilli();
    private final long now=start+900_000;
    private static final String COMMENT="{\"type\":\"feedback\",\"id\":\"c\",\"summary\":\"Review\"}";
    private static final String MERGED="{\"type\":\"merged\",\"id\":\"42\"}";
    private static final String CLOSED="{\"type\":\"closed\",\"id\":\"42\"}";

    @BeforeEach void setup() {
        var source=new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DB_CLOSE_DELAY=-1","sa","");
        new ResourceDatabasePopulator(new FileSystemResource("docs/migration/V131__active_listener.sql")).execute(source);
        db=new JdbcTemplate(source);
        runs=new ListenerRuns(db,new DataSourceTransactionManager(source));
        runs.ensureQuota(1,"review",1);
        db.execute("CREATE TABLE status_node(id BIGINT,category VARCHAR(64))");
        db.execute("CREATE TABLE workitem_execution_control(tenant_id BIGINT,workitem_id BIGINT,closed INT)");
        db.execute("CREATE TABLE workitem_comment_delivery(tenant_id BIGINT, workitem_id BIGINT, source_type VARCHAR(32), status VARCHAR(16))");
        work.setId(2L);
        work.setTenantId(1L);
        work.setStatusNodeId(10L);
        when(items.findByIdForUpdate(2L,1L)).thenReturn(work);
        when(delivery.listenerSourceCurrent(1,2,3)).thenReturn(true);
        pump=new ListenerPump(runs,gateway,mock(ListenerRegistration.class),actions,items,dispatches,delivery);
    }

    private ListenerRuns.Run install(String id) {
        var data=JSON.parseObject("""
                {"definition":{"defaultIntervalSeconds":900,"maxConcurrency":1,"name":"Review",
                "properties":[{"name":"id","type":"string","primaryKey":true,"required":true}],
                "context":["since","lastSuccessAt"],"events":[{"key":"feedback"},{"key":"recorded"},
                {"key":"note"},{"key":"merged","stop":true},{"key":"closed","stop":true}]},
                "binding":{"onEvent":{"feedback":{"action":"handoff","agentRef":"55","sdlcRef":"66"},
                "recorded":{"action":"record"},"note":{"action":"comment"},
                "merged":{"action":"complete"},"closed":{"action":"notify"}}}}
                """);
        data.put("target",Map.of("id",id));
        data.put("registeredAt",start);
        data.put("stepCompletedAt",start-1);
        data.put("workitemCreatedAt",start-1000);
        db.update("INSERT INTO listener_run(id,tenant_id,workitem_id,identity_hash,template_key,template_version,"
                + "dispatch_id,round_no,state_version,state,due_at,payload) VALUES(?,1,2,?,'review',1,3,1,1,'ACTIVE',?,?)",
                id,id,now,data.toJSONString());
        return runs.load(1,id,false);
    }

    private void check(String id,long at,String... events) {
        var result=JSON.parseObject("{\"events\":["+String.join(",",events)+"]}");
        runs.tx.executeWithoutResult(tx->{
            var run=runs.load(1,id,true);
            pump.observe(run,result,at,at+5000);
            runs.save(run);
        });
    }

    @Test void queryFailureKeepsAnchoredClockAndAlreadySavedActions() {
        var run=install("sample");
        run.actionAt=now;
        run.data.put("lastSuccessAt",now);
        ListenerPump.fail(run,"TIMEOUT",start+1_820_000);
        assertAll(
                ()->assertEquals(start+2_700_000,run.due),
                ()->assertEquals(now,run.actionAt),
                ()->assertEquals(now,run.data.getLongValue("lastSuccessAt")));
    }

    @Test void manualCheckUsesOriginalCadenceEvenAfterMissedSlots() {
        var run=install("sample");
        run.due=System.currentTimeMillis()+120000;
        runs.save(run);
        runs.control(1,5,new JSONObject(Map.of("listenerRunId","sample","action","check_now",
                "reason","review","expectedVersion",run.version)));
        assertTrue(runs.load(1,"sample",false).due<=System.currentTimeMillis());
        check("sample",start+179_000);
        assertEquals(now,runs.get(1,"sample").getLongValue("nextCheckAt"));
        check("sample",start+3_010_000);
        var view=runs.get(1,"sample");
        assertEquals(start+3_600_000,view.getLongValue("nextCheckAt"));
        assertEquals(start+3_010_000,view.getLongValue("lastSuccessAt"));
        assertTrue(view.getJSONArray("events").isEmpty());
    }

    @Test void stopConfirmationIsScopedAndRepeatedStopDoesNotMutateState() {
        install("sample");
        var args=new JSONObject(Map.of("listenerRunId","sample","action","stop","reason","cancel","expectedVersion",1));
        var confirm=runs.control(1,5,args);
        assertEquals("CONFIRMATION_REQUIRED",confirm.get("code"));
        assertEquals("ACTIVE",runs.get(1,"sample").get("state"));
        args.put("confirmationRef",confirm.get("confirmationRef"));
        assertThrows(BizException.class,()->runs.control(1,6,args));
        assertTrue(runs.control(1,5,args).getBooleanValue("accepted"));
        assertTrue(runs.control(1,5,args).getBooleanValue("accepted"));
        var stopped=runs.get(1,"sample");
        assertEquals("STOPPED",stopped.get("state"));
        assertEquals(2,stopped.getLongValue("stateVersion"));
        assertThrows(BizException.class,()->runs.get(2,"sample"));
    }

    @Test void pausingDoesNotLetASecondReadOvertakeTheRunningQuery() {
        var run=install("sample");
        run.lease="old";
        run.leaseUntil=System.currentTimeMillis()+30000;
        runs.save(run);
        for (var op:List.of("pause","resume")) {
            runs.control(1,5,new JSONObject(Map.of("listenerRunId","sample","reason","test",
                    "expectedVersion",runs.load(1,"sample",false).version,"action",op)));
            assertNull(runs.previewSlot(1,"review",1));
            assertNotEquals("old",runs.load(1,"sample",false).lease);
        }
        assertNotNull(runs.previewSlot(2,"review",1));
    }

    @Test void eventIdentityIncludesTypeAndObjectAndTerminalNotificationSurvivesStop() {
        install("one");
        install("two");
        String record="{\"type\":\"recorded\",\"id\":\"c\"}";
        check("one",now,COMMENT,record,COMMENT);
        check("one",now+10_000,COMMENT,record);
        check("two",now,COMMENT);
        assertEquals(2,runs.get(1,"one").getJSONArray("events").size());
        assertEquals(1,runs.get(1,"one").getIntValue("pendingEventCount"));
        check("one",now+20_000,CLOSED);
        assertEquals("STOPPED",runs.get(1,"one").get("state"));
        assertEquals("ACTIVE",runs.get(1,"two").get("state"));
        pump.deliver(now+26_000);
        pump.deliver(now+27_000);
        verify(actions).perform(eq(work),argThat(group->group.size()==1 && group.getFirst().run().id.equals("one")),
                argThat(route->"notify".equals(route.get("action"))),anyString());
        verify(actions).perform(eq(work),argThat(group->group.size()==1 && group.getFirst().run().id.equals("two")),
                argThat(route->"handoff".equals(route.get("action"))),anyString());
        assertEquals(0,runs.get(1,"one").getIntValue("pendingEventCount"));
    }

    @Test void handoffMergesAcrossObjectsAndRetryDoesNotReopenTheQuery() {
        install("one");
        install("two");
        check("one",now,COMMENT);
        check("two",now,COMMENT);
        when(actions.perform(any(),anyList(),any(),anyString())).thenThrow(new IllegalStateException()).thenReturn(99L);
        pump.deliver(now+6000);
        var failed=runs.get(1,"one");
        assertEquals("FAILED",failed.getJSONArray("events").getJSONObject(0).get("status"));
        assertNotNull(failed.get("actionError"));
        assertNull(failed.get("lastError"));
        assertEquals(now,failed.getLongValue("lastSuccessAt"));
        pump.deliver(now+28_000);
        pump.deliver(now+29_000);
        var ids=org.mockito.ArgumentCaptor.forClass(String.class);
        verify(actions,times(2)).perform(eq(work),argThat(group->group.size()==2),any(),ids.capture());
        assertEquals(ids.getAllValues().getFirst(),ids.getAllValues().getLast());
        for (var id:List.of("one","two")) {
            check(id,now+35_000,COMMENT);
            var view=runs.get(1,id);
            assertNull(view.get("actionError"));
            assertEquals(99,view.getLongValue("downstreamDispatchId"));
            assertEquals(0,view.getIntValue("pendingEventCount"));
            assertEquals(1,view.getJSONArray("events").size());
        }
    }

    @Test void busyHandoffMustRevalidateWithOriginalCursorBeforeDelivery() {
        install("sample");
        check("sample",now,COMMENT);
        var running=new DispatchDO();
        running.setStatus("RUNNING");
        when(dispatches.listByWorkitem(1L,2L)).thenReturn(List.of(running));
        pump.deliver(now+6000);
        assertEquals("WORKITEM_BUSY",runs.get(1,"sample").get("actionReason"));
        running.setStatus("SUCCEEDED");
        pump.deliver(now+60_000);
        var recheck=runs.load(1,"sample",false);
        assertEquals(start,recheck.data.getLongValue("verifyCursor"));
        assertTrue(recheck.due<=now+60_000);
        check("sample",now+61_000);
        pump.deliver(now+70_000);
        var view=runs.get(1,"sample");
        assertEquals("CANCELED",view.getJSONArray("events").getJSONObject(0).get("status"));
        assertEquals(now,view.getLongValue("lastSuccessAt"));
        assertEquals(start+1_800_000,view.getLongValue("nextCheckAt"));
        verifyNoInteractions(actions);
    }

    @Test void completionRequiresEveryObjectNoAmbiguityNoApprovalAndNoOpenTask() {
        install("one");
        install("two");
        check("one",now,MERGED);
        pump.deliver(now+6000);
        assertEquals("OBJECTS_INCOMPLETE",runs.get(1,"one").get("actionReason"));
        check("two",now+10_000,MERGED);
        db.update("INSERT INTO listener_registration(tenant_id,workitem_id,dispatch_id,step_id,registered_at,next_at,status) "
                + "VALUES(1,2,3,11,?,0,'FAILED')",now);
        pump.deliver(now+30_000);
        assertEquals("REGISTRATION_AMBIGUOUS",runs.get(1,"one").get("actionReason"));
        db.update("INSERT INTO listener_registration(tenant_id,workitem_id,dispatch_id,step_id,registered_at,next_at,status) "
                + "VALUES(1,2,4,11,?,0,'DONE')",now);
        when(items.listPendingHumanRequestWorkitemIds(1L,List.of(2L))).thenReturn(List.of(2L));
        pump.deliver(now+60_000);
        assertEquals("APPROVAL_PENDING",runs.get(1,"one").get("actionReason"));
        when(items.listPendingHumanRequestWorkitemIds(1L,List.of(2L))).thenReturn(List.of());
        db.update("INSERT INTO workitem_comment_delivery VALUES(1,2,'WORKITEM','QUEUED')");
        pump.deliver(now+90_000);
        assertEquals("WORKITEM_BUSY",runs.get(1,"one").get("actionReason"));
        verifyNoInteractions(actions);
        db.update("UPDATE workitem_comment_delivery SET status='APPLIED'");
        pump.deliver(now+120_000);
        pump.deliver(now+180_000);
        verify(actions).perform(eq(work),argThat(group->group.size()==2),
                argThat(route->"complete".equals(route.get("action"))),anyString());
        assertFalse(runs.get(1,"one").getBooleanValue("pendingAction"));
    }

    @Test void terminalEventSeenDuringRecheckIsNotLost() {
        install("sample");
        check("sample",now,COMMENT);
        pump.deliver(now+60_000);
        check("sample",now+62_000,CLOSED);
        var stopped=runs.get(1,"sample");
        assertEquals("STOPPED",stopped.get("state"));
        assertEquals("closed",stopped.get("reason"));
        assertEquals(2,stopped.getJSONArray("events").size());
        pump.deliver(now+71_000);
        verify(actions).perform(eq(work),anyList(),argThat(route->"notify".equals(route.get("action"))),anyString());
        verifyNoMoreInteractions(actions);
    }

    @Test void invalidEventDoesNotCommitAnEarlierValidPartOfTheBatch() {
        install("sample");
        check("sample",now);
        check("sample",now+20_000,COMMENT,"{\"type\":\"undefined\",\"id\":\"bad\"}");
        var view=runs.get(1,"sample");
        assertEquals("INVALID_RESULT",view.get("lastError"));
        assertEquals(now,view.getLongValue("lastSuccessAt"));
        assertTrue(view.getJSONObject("lastResult").getJSONArray("events").isEmpty());
        assertTrue(view.getJSONArray("events").isEmpty());
    }

    @Test void oldestObjectWinsTheSharedSlotAcrossWorkitems() throws Exception {
        install("later");
        var earlier=install("earlier");
        db.update("UPDATE listener_run SET workitem_id=12,due_at=? WHERE id='earlier'",now-500);
        WorkitemDO other=new WorkitemDO();
        other.setId(12L);
        other.setTenantId(1L);
        when(items.findByIdForUpdate(12L,1L)).thenReturn(other);
        var entered=new java.util.concurrent.CountDownLatch(1);
        var release=new java.util.concurrent.CountDownLatch(1);
        when(gateway.query(eq(1L),any(),any())).thenAnswer(call->{
            entered.countDown();
            release.await(5,java.util.concurrent.TimeUnit.SECONDS);
            return new ListenerGateway.Reply(JSON.parseObject("{\"events\":[]}"),null);
        });
        try {
            long wall=System.currentTimeMillis();
            pump.poll(wall);
            assertTrue(entered.await(5,java.util.concurrent.TimeUnit.SECONDS));
            pump.poll(wall+5);
            assertNull(runs.previewSlot(1,"review",1));
            assertEquals("QUEUED",runs.get(1,"later").get("queryState"));
            assertEquals("RUNNING",runs.get(1,"earlier").get("queryState"));
            var input=new JSONObject(Map.of("id","earlier","since",Instant.ofEpochMilli(start).toString(),
                    "lastSuccessAt",Instant.ofEpochMilli(start).toString()));
            verify(gateway).query(1L,earlier.definition(),input);
        } finally {
            release.countDown();
        }
    }

    @Test void redeliveryFencesStaleReplyAndNoPartialResultCanResetTheCursor() {
        var running=install("sample");
        running.lease=UUID.randomUUID().toString();
        running.leaseUntil=System.currentTimeMillis()+30_000;
        runs.save(running);
        when(gateway.query(eq(1L),any(),any())).thenAnswer(call->{
            var newer=runs.load(1,"sample",false);
            newer.invalidateLease();
            newer.data.getJSONObject("target").put("revision","new");
            runs.save(newer);
            return new ListenerGateway.Reply(JSON.parseObject("{\"events\":["+CLOSED+"]}"),null);
        });
        pump.query(running);
        var updated=runs.load(1,"sample",false);
        assertEquals("new",updated.data.getJSONObject("target").get("revision"));
        assertNull(updated.lease);
        assertEquals(now,updated.due);
        assertTrue(updated.active());
        assertNull(updated.data.get("lastSuccessAt"));
        assertTrue(runs.get(1,"sample").getJSONArray("events").isEmpty());
    }

    @Test void closedWorkitemCancelsQueuedActionsAndStopsEvenPausedPeers() {
        install("queued");
        install("paused");
        check("queued",now,COMMENT);
        runs.control(1,5,new JSONObject(Map.of("listenerRunId","paused","action","pause",
                "reason","review","expectedVersion",1)));
        db.update("INSERT INTO status_node VALUES(10,'DONE')");
        pump.deliver(now+10000);
        for (var id:List.of("paused","queued")) {
            var view=runs.get(1,id);
            assertEquals("STOPPED",view.get("state"));
            assertEquals("WORKITEM_CLOSED",view.get("reason"));
            assertFalse(view.getBooleanValue("pendingAction"));
        }
        verifyNoInteractions(actions);
    }

    @Test void largeSummariesSplitTheTextWithoutOmittingOrDuplicatingEvents() {
        var run=install("sample");
        var group=java.util.stream.IntStream.range(0,40).mapToObj(i ->
                new ListenerEvents.Pending(run,Integer.toString(i),new JSONObject(Map.of(
                        "type","note","id","note-"+i,"summary","x".repeat(300))))).toList();
        var messages=ListenerActions.summaries(group,830);
        assertTrue(messages.size()>1);
        assertTrue(messages.stream().allMatch(text->text.length()<=830));
        for (int i=0;i<40;i++) {
            String ref="#note-"+i+" ";
            assertEquals(1,messages.stream().filter(msg->msg.contains(ref)).count());
        }
    }

    @Test void rolledBackCheckCannotAdvanceOrConsumeAnEvent() {
        install("sample");
        runs.tx.executeWithoutResult(tx->{
            check("sample",now,COMMENT);
            tx.setRollbackOnly();
        });
        var before=runs.get(1,"sample");
        assertFalse(before.containsKey("lastSuccessAt"));
        assertTrue(before.getJSONArray("events").isEmpty());
        check("sample",now+5000,COMMENT);
        assertEquals(1,runs.get(1,"sample").getIntValue("pendingEventCount"));
    }

    @Test void notificationUsesRecipientLocaleAndCommentsStayOnTheOriginalItem() {
        install("sample");
        work.setAssigneeType("HUMAN");
        work.setAssigneeRef(77L);
        var notify=mock(com.aliyun.autowonder.notification.NotifyService.class);
        var comments=mock(com.aliyun.autowonder.workitem.WorkitemCommentDao.class);
        var routes=new ListenerActions(null,null,null,notify,comments,null);
        var dispatcher=new ListenerDelivery(runs,routes,items,dispatches,delivery);
        check("sample",now,"{\"type\":\"note\",\"id\":\"45\",\"summary\":\"raw comment\"}");
        dispatcher.deliver(now+6000);
        verify(comments).insert(argThat(c->c.getTenantId()==1L && c.getWorkitemId()==2L
                && "SYSTEM".equals(c.getAuthorType()) && c.getContentMd().contains("raw comment")));
        check("sample",now+8000,CLOSED);
        dispatcher.deliver(now+15000);
        var sent=org.mockito.ArgumentCaptor.forClass(com.aliyun.autowonder.notification.NotifyEvent.class);
        verify(notify).notify(sent.capture());
        var event=sent.getValue();
        assertEquals(List.of(77L),event.getRecipientIds());
        assertEquals("listener.events",event.getContentKey());
        var en=com.aliyun.autowonder.common.i18n.SystemMessages.render(
                event.getContentKey(),event.getContentArgs(),"",java.util.Locale.US);
        var zh=com.aliyun.autowonder.common.i18n.SystemMessages.render(
                event.getContentKey(),event.getContentArgs(),"",java.util.Locale.CHINA);
        assertNotEquals(en,zh);
        assertTrue(en.contains("closed #42") && zh.contains("closed #42"));
    }

    @Test void stoppedByAnotherEventNeverCountsAsCompleted() {
        install("one");
        install("two");
        check("one",now,MERGED);
        check("two",now,CLOSED);
        pump.deliver(now+6000);
        pump.deliver(now+36000);
        verify(actions,never()).perform(any(),anyList(),argThat(route->"complete".equals(route.get("action"))),anyString());
        assertEquals("OBJECTS_INCOMPLETE",runs.get(1,"one").get("actionReason"));
    }
}
