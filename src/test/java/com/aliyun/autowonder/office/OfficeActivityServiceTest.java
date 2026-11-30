package com.aliyun.autowonder.office;

import com.aliyun.autowonder.dispatch.DispatchStatus;
import com.aliyun.autowonder.executor.ExecutorDao;
import com.aliyun.autowonder.executor.ExecutorDO;
import com.aliyun.autowonder.executor.ExecutorDispatchSnapshot;
import com.aliyun.autowonder.executor.ExecutorRegistry;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import com.aliyun.autowonder.workitem.WorkitemEventDO;
import com.aliyun.autowonder.workitem.WorkitemEventDao;
import org.junit.jupiter.api.Test;
import org.mockito.stubbing.Answer;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Timestamp;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class OfficeActivityServiceTest {

    @Test
    void projectsDecisionsAndCountsOnlyConfirmedWorkitems() {
        var jdbc = mock(JdbcTemplate.class);
        var executors = mock(ExecutorDao.class);
        var registry = mock(ExecutorRegistry.class);
        var workitems = mock(WorkitemDao.class);
        var events = mock(WorkitemEventDao.class);
        long workspace = 2048L;
        var decisions = LongStream.rangeClosed(60, 86).mapToObj(id -> {
            var item = new WorkitemDO();
            item.setId(id);
            item.setTitle("Work item " + id);
            item.setAssigneeType(id == 86 ? "AGENT" : "HUMAN");
            item.setAssigneeRef(id == 86 ? 14L : 3L);
            return item;
        }).toList();
        when(workitems.listOfficeDecisionWorkitems(workspace)).thenReturn(decisions);
        when(events.listAssignEventsByWorkitemIds(workspace, LongStream.rangeClosed(60, 85).boxed().toList()))
                .thenReturn(List.of(assignment(85L, 11L, "3"), assignment(85L, 18L, "3"),
                        assignment(85L, 11L, "8")));
        when(executors.listAll(workspace, null)).thenReturn(List.of(executor(11L), executor(13L),
                executor(14L), executor(15L), executor(18L)));
        when(registry.isOnline(anyLong())).thenReturn(true);
        when(registry.currentDispatchSnapshot(11L)).thenReturn(Optional.of(inventory(Set.of(5L, 10L), Set.of())));
        when(registry.currentDispatchSnapshot(13L)).thenReturn(Optional.of(inventory(Set.of(99L), Set.of())));
        when(registry.currentDispatchSnapshot(14L)).thenReturn(Optional.of(inventory(Set.of(6L, 7L, 8L), Set.of())));
        when(registry.currentDispatchSnapshot(15L)).thenReturn(Optional.of(inventory(Set.of(9L), Set.of(100L))));
        when(registry.currentDispatchSnapshot(18L)).thenReturn(Optional.of(inventory(Set.of(), Set.of())));
        when(jdbc.queryForList(anyString(), anyLong())).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.startsWith("SELECT d.id AS dispatch_id")) return List.of(row(
                    "dispatch_id", 6L, "workitem_id", 86L, "agent_id", 14L));
            var transferred = dispatch(10L, 11L, 85L, DispatchStatus.RUNNING);
            transferred.put("assignee_type", "HUMAN");
            transferred.put("assignee_ref", 3L);
            return List.of(dispatch(5L, 11L, 85L, DispatchStatus.PAUSED),
                    dispatch(6L, 14L, 86L, DispatchStatus.RUNNING),
                    dispatch(7L, 14L, 55L, DispatchStatus.RUNNING),
                    dispatch(8L, 14L, 55L, DispatchStatus.RUNNING),
                    row("id", 9L, "agent_id", 15L, "executor_id", 15L, "status", DispatchStatus.RUNNING,
                            "source_type", "SCHEDULED_TASK_RUN"), transferred);
        });

        var snapshot = new OfficeActivityService(jdbc, executors, registry, workitems, events).snapshot(workspace);
        assertEquals(27, snapshot.decisionItems().size());
        assertEquals(new OfficeActivitySnapshotVO.DecisionItem(85L, "Work item 85", 18L), snapshot.decisionItems().get(25));
        assertEquals(new OfficeActivitySnapshotVO.DecisionItem(86L, "Work item 86", 14L), snapshot.decisionItems().get(26));
        assertEquals(null, snapshot.decisionItems().getFirst().agentId());
        assertEquals(List.of(
                new OfficeAgentStateVO(11L, "PAUSED", true, 0, List.of(), false, false, true),
                new OfficeAgentStateVO(13L, "UNKNOWN", true, 0, List.of(), false, false, true),
                new OfficeAgentStateVO(14L, "WORKING", true, 1, List.of(55L), false, false, false),
                new OfficeAgentStateVO(15L, "IDLE", true, 0, List.of(), true, true, false),
                new OfficeAgentStateVO(18L, "WAITING", true, 0, List.of(), false, false, false)), snapshot.agents());
    }

    @Test
    void projectsDurableBusinessRowsIntoExactOfficeEvents() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        ExecutorDao executors = mock(ExecutorDao.class);
        when(executors.listAll(2048L, null)).thenReturn(List.of());
        long base = System.currentTimeMillis() - 10_000;
        Timestamp createdAt = new Timestamp(base + 1_000);
        Timestamp assignedAt = new Timestamp(base + 2_000);
        Timestamp startedAt = new Timestamp(base + 3_000);
        Timestamp requestedAt = new Timestamp(base + 4_000);
        Timestamp resolvedAt = new Timestamp(base + 5_000);
        Timestamp deliveredAt = new Timestamp(base + 6_000);
        Answer<List<Map<String, Object>>> queryRows = invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.contains("FROM workitem_event")) {
                return List.of(
                        row("id", 1L, "workitem_id", 21L, "title", "New request",
                                "event_type", "CREATE", "actor_type", "HUMAN", "actor_ref", 7L,
                                "gmt_create", createdAt),
                        row("id", 2L, "workitem_id", 21L, "title", "New request",
                                "event_type", "ASSIGN", "from_val", "11", "to_val", "12",
                                "detail_json", "{\"fromType\":\"AGENT\",\"toType\":\"AGENT\"}",
                                "actor_type", "HUMAN", "actor_ref", 7L, "gmt_create", assignedAt),
                        row("id", 3L, "workitem_id", 21L, "title", "New request",
                                "event_type", "STATUS_CHANGE", "to_val", "released",
                                "target_category", "DONE", "actor_type", "AGENT", "actor_ref", 12L,
                                "gmt_create", deliveredAt));
            }
            if (sql.startsWith("SELECT d.id,d.workitem_id")) {
                return List.of(row("id", 31L, "workitem_id", 21L, "title", "New request",
                        "agent_id", 12L, "status", DispatchStatus.RUNNING,
                        "started_at", startedAt, "gmt_modified", startedAt));
            }
            if (sql.startsWith("SELECT r.id,r.dispatch_id")) {
                return List.of(row("id", 41L, "dispatch_id", 31L, "workitem_id", 21L,
                        "title", "New request", "agent_id", 12L, "status", "RESOLVED",
                        "gmt_create", requestedAt, "gmt_modified", resolvedAt));
            }
            return List.of();
        };
        when(jdbc.queryForList(anyString(), anyLong(), any(Timestamp.class))).thenAnswer(queryRows);
        when(jdbc.queryForList(anyString(), anyLong(), any(Timestamp.class), any(Timestamp.class)))
                .thenAnswer(queryRows);

        OfficeActivitySnapshotVO snapshot = new OfficeActivityService(
                jdbc, executors, mock(ExecutorRegistry.class), mock(WorkitemDao.class), mock(WorkitemEventDao.class)).snapshot(2048L);

        assertEquals(List.of("WORKITEM_CREATED", "AGENT_HANDOFF", "DISPATCH_STARTED",
                        "HITL_REQUESTED", "HITL_RESOLVED", "WORKITEM_DELIVERED"),
                snapshot.events().stream().map(OfficeActivityEventVO::type).toList());
        OfficeActivityEventVO handoff = snapshot.events().get(1);
        assertEquals(11L, handoff.sourceAgentId());
        assertEquals(12L, handoff.targetAgentId());
        assertEquals("workitem-event:2", handoff.id());
    }

    private static WorkitemEventDO assignment(long item, long agent, String assignee) {
        var event = new WorkitemEventDO();
        event.setWorkitemId(item);
        event.setActorType("AGENT");
        event.setActorRef(agent);
        event.setToVal(assignee);
        event.setDetailJson("{\"fromType\":\"AGENT\",\"toType\":\"HUMAN\"}");
        return event;
    }

    private static ExecutorDO executor(long agent) {
        var executor = new ExecutorDO();
        executor.setId(agent);
        executor.setAgentId(agent);
        return executor;
    }

    private static ExecutorDispatchSnapshot inventory(Set<Long> dispatches, Set<Long> turns) {
        return new ExecutorDispatchSnapshot("session", 8, true, true, dispatches, dispatches, turns,
                Set.of(ExecutorDispatchSnapshot.COMPUTE_INVENTORY_FEATURE), null, 1, turns);
    }

    private static Map<String, Object> dispatch(long id, long agent, long item, String status) {
        return row("id", id, "agent_id", agent, "executor_id", agent, "workitem_id", item,
                "visible_workitem_id", item, "status", status, "source_type", "WORKITEM");
    }

    private static Map<String, Object> row(Object... values) {
        Map<String, Object> row = new HashMap<>();
        for (int index = 0; index < values.length; index += 2) {
            row.put(String.valueOf(values[index]), values[index + 1]);
        }
        return row;
    }
}
