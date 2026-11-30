package com.aliyun.autowonder.dispatch;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DispatchRuntimeEventDaoContractTest {

    @Test
    void progressProjectionLoadsOnlyLifecycleRowsOfTheWorkitemDispatchesInBothSchemas() throws Exception {
        for (String databaseId : java.util.List.of("autowonder-source-aware", "autowonder-legacy")) {
            org.apache.ibatis.session.Configuration config = new org.apache.ibatis.session.Configuration();
            config.setDatabaseId(databaseId);
            try (var input = getClass().getResourceAsStream("/mapping/DispatchRuntimeEventDao.xml")) {
                new org.apache.ibatis.builder.xml.XMLMapperBuilder(input, config,
                        "mapping/DispatchRuntimeEventDao.xml", config.getSqlFragments()).parse();
            }
            assertTrue(config.hasStatement(DispatchRuntimeEventDao.class.getName() + ".streamForProgress"));
            var statement = config.getMappedStatement(DispatchRuntimeEventDao.class.getName() + ".streamForProgress");
            var bound = statement.getBoundSql(java.util.Map.of("tenantId", 7L, "workitemId", 100L,
                    "dispatchIds", java.util.List.of(10L)));
            String sql = bound.getSql();
            assertTrue(sql.contains("CASE WHEN event_type IN ('workflow.plan_applied', 'step.timing', 'step.started') THEN detail_json ELSE NULL END"));
            assertTrue(sql.contains("e.tenant_id = ? AND e.workitem_id = ?"));
            assertTrue(sql.contains("e.dispatch_id IN"));
            org.junit.jupiter.api.Assertions.assertEquals(3, bound.getParameterMappings().size(),
                    "tenant, workitem and one binding per dispatch id");
            for (String lifecycle : java.util.List.of("LIKE 'step.%'", "LIKE 'workflow.%'", "LIKE 'dispatch.%'",
                    "LIKE 'session.%'", "'completion_requested'", "'agent.progress'", "'turn.failed'",
                    "'runtime.failed'", "'task.failed'")) {
                assertTrue(sql.contains(lifecycle), lifecycle);
            }
            for (String telemetry : java.util.List.of("'agent.message'", "'llm.", "'bash.", "'mcp.")) {
                assertFalse(sql.contains(telemetry), "telemetry must be filtered in the index, not in Java");
            }
            assertFalse(sql.contains("EXISTS"), "listByWorkitem already applies the dispatch fence for the caller");
            assertTrue(sql.contains("ORDER BY id ASC"));
            assertFalse(sql.contains("LIMIT"));
            String emptySql = statement.getBoundSql(java.util.Map.of("tenantId", 7L, "workitemId", 100L,
                    "dispatchIds", java.util.List.<Long>of())).getSql().replaceAll("\\s+", " ");
            assertTrue(emptySql.contains("e.dispatch_id IN (NULL)"),
                    "a workitem without dispatches must not render the syntax error IN ()");
            var lastActivity = config.getMappedStatement(DispatchRuntimeEventDao.class.getName() + ".lastActivityTimes")
                    .getBoundSql(java.util.Map.of("tenantId", 7L, "dispatchIds", java.util.List.of(10L)));
            String lastActivitySql = lastActivity.getSql().replaceAll("\\s+", " ");
            assertTrue(lastActivitySql.contains("MAX(COALESCE(event_time, gmt_create))"));
            String xml = new String(getClass().getResourceAsStream("/mapping/DispatchRuntimeEventDao.xml").readAllBytes(),
                    StandardCharsets.UTF_8);
            int lastActivityStart = xml.indexOf("id=\"lastActivityTimes\"");
            assertTrue(xml.substring(lastActivityStart, xml.indexOf("</select>", lastActivityStart))
                            .contains("DispatchStepTimings@ACTIVITY_EVENT_TYPES"),
                    "the unobserved-tail cutoff keeps the full activity set, as insights does");
            assertTrue(lastActivitySql.contains("GROUP BY dispatch_id, agent_id"));
            try (var db = java.sql.DriverManager.getConnection("jdbc:h2:mem:progress-" + databaseId);
                 var schema = db.createStatement()) {
                schema.execute("CREATE TABLE dispatch_runtime_event(id BIGINT, tenant_id BIGINT, workitem_id BIGINT, dispatch_id BIGINT, agent_id BIGINT, event_id VARCHAR, seq BIGINT, event_type VARCHAR, step_id BIGINT, step_key VARCHAR, step_order INT, step_name VARCHAR, message VARCHAR, error VARCHAR, detail_json VARCHAR, event_time TIMESTAMP, gmt_create TIMESTAMP)");
                schema.execute("INSERT INTO dispatch_runtime_event(id,tenant_id,workitem_id,dispatch_id,agent_id,event_type,detail_json,event_time,gmt_create) VALUES"
                        + "(1,7,100,10,41,'step.timing','timing','2026-11-01 10:00:00','2026-11-01 10:00:00'),"
                        + "(2,7,100,10,41,'workflow.plan_applied','plan','2026-11-01 10:00:01','2026-11-01 10:00:01'),"
                        + "(3,7,100,10,41,'agent.message','private','2026-11-01 10:00:05','2026-11-01 10:00:05'),"
                        + "(4,7,100,10,41,'step.started','{\"stepAttempt\":2}','2026-11-01 10:00:02','2026-11-01 10:00:02'),"
                        + "(5,7,100,10,41,'bash.result',NULL,'2026-11-01 10:00:06','2026-11-01 10:00:06'),"
                        + "(6,7,100,10,41,'dispatch.failed',NULL,'2026-11-01 10:00:04','2026-11-01 10:00:04'),"
                        + "(7,7,100,10,41,'llm.thinking_started',NULL,'2026-11-01 10:00:03','2026-11-01 10:00:03')");
                try (var query = db.prepareStatement(sql)) {
                    query.setLong(1, 7); query.setLong(2, 100); query.setLong(3, 10);
                    try (var rows = query.executeQuery()) {
                        assertTrue(rows.next()); org.junit.jupiter.api.Assertions.assertEquals("timing", rows.getString("detail_json"));
                        assertTrue(rows.next()); org.junit.jupiter.api.Assertions.assertEquals("plan", rows.getString("detail_json"));
                        assertTrue(rows.next()); org.junit.jupiter.api.Assertions.assertEquals("{\"stepAttempt\":2}", rows.getString("detail_json"));
                        assertTrue(rows.next()); org.junit.jupiter.api.Assertions.assertEquals("dispatch.failed", rows.getString("event_type"));
                        assertFalse(rows.next(), "agent.message, bash and llm telemetry must not reach the progress projection");
                    }
                }
                try (var query = db.prepareStatement(lastActivity.getSql())) {
                    java.util.List<Object> arguments = new java.util.ArrayList<>(java.util.List.of(7L, 10L));
                    arguments.addAll(com.aliyun.autowonder.workitem.DispatchStepTimings.ACTIVITY_EVENT_TYPES);
                    org.junit.jupiter.api.Assertions.assertEquals(arguments.size(), lastActivity.getParameterMappings().size(),
                            "tenant, dispatch id and one binding per activity type");
                    for (int index = 0; index < arguments.size(); index++) {
                        query.setObject(index + 1, arguments.get(index));
                    }
                    try (var rows = query.executeQuery()) {
                        assertTrue(rows.next());
                        org.junit.jupiter.api.Assertions.assertEquals(10L, rows.getLong("dispatch_id"));
                        org.junit.jupiter.api.Assertions.assertEquals(41L, rows.getLong("agent_id"));
                        org.junit.jupiter.api.Assertions.assertEquals(java.sql.Timestamp.valueOf("2026-11-01 10:00:06"), rows.getTimestamp("event_time"),
                                "last activity follows the latest activity row, telemetry included");
                        assertFalse(rows.next());
                    }
                }
            }
            String fullSql = config.getMappedStatement(DispatchRuntimeEventDao.class.getName() + ".listByWorkitem")
                    .getBoundSql(java.util.Map.of("tenantId", 7L, "workitemId", 100L)).getSql();
            assertFalse(fullSql.contains("CASE WHEN"));
        }
    }

    @Test
    void workitemTimelineRequiresMatchingWorkitemDispatchSource() throws Exception {
        String xml = new String(getClass().getResourceAsStream(
                "/mapping/DispatchRuntimeEventDao.xml").readAllBytes(), StandardCharsets.UTF_8);
        int start = xml.indexOf("id=\"listByWorkitem\"");
        int end = xml.indexOf("</select>", start);
        String sql = xml.substring(start, end);

        assertTrue(sql.contains("EXISTS"));
        assertTrue(sql.contains("d.tenant_id = #{tenantId}"));
        assertTrue(sql.contains("d.source_type = 'WORKITEM'"));
        assertTrue(sql.contains("d.workitem_id = #{workitemId}"));
        assertTrue(sql.contains("d.id = e.dispatch_id"));
    }

    @Test
    void activityTimelineUsesPersistentArrivalOrderWithoutSequenceFallback() throws Exception {
        String xml = new String(getClass().getResourceAsStream(
                "/mapping/DispatchRuntimeEventDao.xml").readAllBytes(), StandardCharsets.UTF_8);
        int start = xml.indexOf("id=\"listByDispatchInArrivalOrder\"");
        int end = xml.indexOf("</select>", start);
        String sql = xml.substring(start, end);

        assertTrue(sql.contains("ORDER BY id ASC"));
        assertFalse(sql.contains("COALESCE(seq, id)"));
    }

    @Test
    void dispatchAfterIdCursorRequiresTenantIsolationAndStrictlyGreaterId() throws Exception {
        String xml = new String(getClass().getResourceAsStream(
                "/mapping/DispatchRuntimeEventDao.xml").readAllBytes(), StandardCharsets.UTF_8);
        int start = xml.indexOf("id=\"listByDispatchAfterId\"");
        assertTrue(start >= 0, "listByDispatchAfterId select must exist");
        int end = xml.indexOf("</select>", start);
        assertTrue(end > start, "listByDispatchAfterId select must be closed");
        String sql = xml.substring(start, end);
        String normalized = sql.replace("&gt;", ">").replace("&lt;", "<");

        assertTrue(normalized.contains("tenant_id = #{tenantId}"));
        assertTrue(normalized.contains("dispatch_id = #{dispatchId}"));
        assertTrue(normalized.contains("id > #{afterId}"));
        assertFalse(normalized.contains("id >= #{afterId}"),
                "afterId cursor must be strictly greater, otherwise reconnect re-delivers the cursor row");
        assertTrue(normalized.contains("ORDER BY id ASC"));
        assertFalse(normalized.contains("COALESCE(seq, id)"),
                "failover re-runs restart the runtime-numbered seq, so the cursor must follow arrival id");
        assertFalse(sql.contains("${"));
    }
}
