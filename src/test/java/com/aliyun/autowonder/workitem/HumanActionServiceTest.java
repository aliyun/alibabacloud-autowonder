package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.agent.*;
import com.aliyun.autowonder.artifact.*;
import com.aliyun.autowonder.dispatch.*;
import com.aliyun.autowonder.statemachine.*;
import com.aliyun.autowonder.common.error.BizException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class HumanActionServiceTest {
    WorkitemDao workitems = mock(WorkitemDao.class);
    WorkitemEventDao events = mock(WorkitemEventDao.class);
    DispatchDao dispatches = mock(DispatchDao.class);
    AgentDao agents = mock(AgentDao.class);
    ArtifactDao artifacts = mock(ArtifactDao.class);
    ArtifactService reports = mock(ArtifactService.class);
    WorkitemService work = mock(WorkitemService.class);
    StatusNodeDao nodes = mock(StatusNodeDao.class);
    HumanActionService service = new HumanActionService(workitems,events,dispatches,agents,artifacts,reports,work,nodes);
    WorkitemDO item; WorkitemEventDO handoff; DispatchDO source; AgentDO agent;
    List<WorkitemEventDO> history;

    @BeforeEach void setup() {
        item = new WorkitemDO(); item.setId(8L); item.setTenantId(1L); item.setVersion(25);
        item.setAssigneeType("HUMAN"); item.setAssigneeRef(10L); item.setStatusNodeId(3L);
        when(workitems.findById(8L)).thenReturn(item); when(workitems.findByIdForUpdate(8L,1L)).thenReturn(item);
        StatusNodeDO node = new StatusNodeDO(); node.setCategory("IN_PROGRESS"); when(nodes.findById(3L)).thenReturn(node);
        handoff = new WorkitemEventDO(); handoff.setId(52L); handoff.setTenantId(1L); handoff.setWorkitemId(8L);
        handoff.setEventType("ASSIGN"); handoff.setActorType("AGENT"); handoff.setActorRef(26L);
        handoff.setToVal("10"); handoff.setDetailJson("{\"fromType\":\"AGENT\",\"toType\":\"HUMAN\"}");
        handoff.setGmtCreate(new Date(200)); history = new ArrayList<>(List.of(handoff));
        when(events.listByWorkitem(8L)).thenAnswer(x -> new ArrayList<>(history));
        doAnswer(x -> { history.add(x.getArgument(0)); return null; }).when(events).insert(any());
        source = new DispatchDO(); source.setId(18L); source.setTenantId(1L); source.setWorkitemId(8L);
        source.setAgentId(26L); source.setStatus("SUCCEEDED"); source.setGmtCreate(new Date(100));
        when(dispatches.listByWorkitem(1L,8L)).thenReturn(List.of(source));
        agent = new AgentDO(); agent.setId(26L); agent.setTenantId(1L); agent.setName("测试验收"); agent.setStatus("ONLINE");
        when(agents.findById(26L)).thenReturn(agent);
        ArtifactDO summary = new ArtifactDO(); summary.setId(7L); summary.setTenantId(1L);
        summary.setWorkitemId(8L); summary.setDispatchId(18L); summary.setName("artifacts/output/handoff/summary.md"); summary.setSize(100L);
        when(artifacts.listByDispatch(1L,18L)).thenReturn(List.of(summary));
        when(reports.getPreviewContent(7L,1L)).thenReturn(new ArtifactService.PreviewContent(summary.getName(),"补验浏览器并提交证据".getBytes(StandardCharsets.UTF_8)));
    }
    @Test void legacyHandoffShowsRealInstructionsAndSourceRole() {
        var result=service.get(8,1); assertEquals(26,result.returnAgentId()); assertEquals(18,result.dispatchId());
        assertEquals("补验浏览器并提交证据", result.summaryMd()); assertTrue(result.canContinue());
    }
    @Test void completePersistsActualResponseAndReturnsToVerifiedWorkerExactlyOnce() {
        var req=new HumanActionService.ContinueRequest(52L,25,"  确认计划  ");
        service.complete(8,1,10,req);
        verify(work).addComment(eq(8L),contains("确认计划"),eq(1L),eq(10L));
        verify(work).assign(8L,"AGENT",26L,null,null,null,"human-action-52",1L,10L);
        item.setAssigneeType("AGENT"); item.setAssigneeRef(26L); item.setVersion(26);
        service.complete(8,1,10,req);
        verify(work,times(1)).assign(anyLong(),anyString(),any(),any(),any(),any(),anyString(),anyLong(),anyLong());
        assertThrows(BizException.class, () -> service.complete(8,1,10,new HumanActionService.ContinueRequest(52L,25,"不同决定")));
    }
    @Test void refusesResponseFromAnotherWorkspaceMember() {
        var request = new HumanActionService.ContinueRequest(52L, 25, "确认");
        assertThrows(BizException.class, () -> service.complete(8, 1, 99, request));
        verifyNoInteractions(work);
        verify(events, never()).insert(any());
    }

    @Test void readsOnlyMarkdownInTheSourceHandoffDirectory() {
        var doc = artifacts.listByDispatch(1L, 18L).getFirst();
        doc.setName("artifacts/output/other/handoff/summary.md");
        assertFalse(service.get(8, 1).canContinue());
        doc.setName("artifacts/output/handoff/summary.md");
        doc.setDispatchId(19L);
        assertFalse(service.get(8, 1).canContinue());
        verifyNoInteractions(reports);
    }

    @Test void rejectsStaleEventOrVersionWithoutWriting() {
        assertThrows(BizException.class, () -> service.complete(8,1,10,new HumanActionService.ContinueRequest(51L,25,"确认")));
        assertThrows(BizException.class, () -> service.complete(8,1,10,new HumanActionService.ContinueRequest(52L,24,"确认")));
        verifyNoInteractions(work);
    }
    @Test void refusesCrossWorkspaceAndNoActorGuessing() {
        assertThrows(BizException.class, () -> service.get(8,2));
        handoff.setActorType("HUMAN"); assertNull(service.get(8,1));
        handoff.setActorType("AGENT"); source.setTenantId(2L); assertNull(service.get(8,1));
    }
    @Test void refusesNewerManualAssignmentRatherThanReturningToOldRole() {
        WorkitemEventDO newer=new WorkitemEventDO(); newer.setId(53L); newer.setEventType("ASSIGN");
        newer.setActorType("HUMAN"); history.add(newer); assertNull(service.get(8,1));
    }
    @Test void blocksBusyOfflineAndFinishedWorkitems() {
        source.setStatus("RUNNING"); assertFalse(service.get(8,1).canContinue());
        assertThrows(BizException.class, () -> service.complete(8,1,10,new HumanActionService.ContinueRequest(52L,25,"确认")));
        source.setStatus("SUCCEEDED"); agent.setStatus("OFFLINE"); assertFalse(service.get(8,1).canContinue());
        nodes.findById(3L).setCategory("DONE"); assertNull(service.get(8,1));
    }
    @Test void missingInstructionsAndBlankResponseDoNotCreateApproval() {
        when(artifacts.listByDispatch(1L,18L)).thenReturn(List.of()); assertFalse(service.get(8,1).canContinue());
        assertThrows(BizException.class, () -> service.complete(8,1,10,new HumanActionService.ContinueRequest(52L,25,"  ")));
        verifyNoInteractions(work);
    }
    @Test void explicitSourceCannotBeReplacedByLaterExecution() {
        handoff.setDetailJson("{\"toType\":\"HUMAN\",\"sourceDispatchId\":99}"); assertNull(service.get(8,1));
    }
}
