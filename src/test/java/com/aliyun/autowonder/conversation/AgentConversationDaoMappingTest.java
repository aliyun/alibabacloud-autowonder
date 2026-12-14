package com.aliyun.autowonder.conversation;

import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.mapping.ParameterMapping;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The "latest conversation" semantics are determined entirely by SQL conditions and ordering: one extra
 * agent_id condition degrades it to a single-agent view, and dropping last_turn_at from the ordering
 * falls back to creation time. XML text cannot prove such semantics, so following the repository's
 * *DaoMappingTest convention, assert on real BoundSql rendered by MyBatis.
 */
class AgentConversationDaoMappingTest {

    private static final String NS = "com.aliyun.autowonder.conversation.AgentConversationDao.";

    private Configuration configuration;

    @BeforeEach
    void setUp() throws Exception {
        configuration = new Configuration();
        try (InputStream in = getClass().getResourceAsStream("/mapping/AgentConversationDao.xml")) {
            assertNotNull(in, "mapping/AgentConversationDao.xml must be on the classpath");
            new XMLMapperBuilder(in, configuration, "mapping/AgentConversationDao.xml",
                    configuration.getSqlFragments()).parse();
        }
    }

    @Test
    void findLatestByBizRefWithoutAgentSpansEveryAgentOfTheWorkitem() {
        Map<String, Object> args = params();

        String sql = sqlFor(NS + "findLatestByBizRefWithoutAgent", args);

        assertFalse(sql.contains("AND agent_id ="), () -> sql);
        assertTrue(sql.contains("channel = ?"), () -> sql);
        assertTrue(sql.contains("biz_ref_type = ?"), () -> sql);
        assertTrue(sql.contains("biz_ref_id = ?"), () -> sql);
        assertEquals(List.of("tenantId", "channel", "bizRefType", "bizRefId"),
                parameterNames(NS + "findLatestByBizRefWithoutAgent", args));
    }

    /** The conversation opened by default must be the first list item; the two orderings must use the same basis. */
    @Test
    void latestQueriesOrderByLastActiveTimeWithCreateTimeFallback() {
        Map<String, Object> args = params();

        for (String statement : List.of("findLatestByBizRefWithoutAgent", "listByBizRef")) {
            String sql = sqlFor(NS + statement, args);
            assertTrue(sql.contains("ORDER BY CASE WHEN last_turn_at IS NULL THEN 1 ELSE 0 END,"
                            + " last_turn_at DESC, gmt_create DESC, id DESC"),
                    () -> statement + " -> " + sql);
        }
        assertTrue(sqlFor(NS + "findLatestByBizRefWithoutAgent", args).contains("LIMIT 1"));
    }

    /** Submitting a message only refreshes the activity time; it must not rewrite conversation status or update across tenants. */
    @Test
    void updateLastTurnAtOnlyTouchesOwnedConversationActivity() {
        Map<String, Object> args = params();
        args.put("id", 77L);
        args.put("lastTurnAt", new java.util.Date());

        String sql = sqlFor(NS + "updateLastTurnAt", args).replaceAll("\\s+", " ").trim();

        assertTrue(sql.startsWith("UPDATE agent_conversation SET last_turn_at = ?"), () -> sql);
        assertFalse(sql.contains("status"), () -> sql);
        assertTrue(sql.contains("version = version + 1"), () -> sql);
        assertTrue(sql.contains("WHERE tenant_id = ? AND id = ?"), () -> sql);
        assertEquals(List.of("lastTurnAt", "tenantId", "id"),
                parameterNames(NS + "updateLastTurnAt", args));
    }

    private Map<String, Object> params() {
        Map<String, Object> args = new HashMap<>();
        args.put("tenantId", 1L);
        args.put("channel", "WORKITEM_CLARIFICATION");
        args.put("bizRefType", "WORKITEM");
        args.put("bizRefId", 10011L);
        args.put("agentId", 3L);
        return args;
    }

    private String sqlFor(String statementId, Map<String, Object> args) {
        MappedStatement statement = configuration.getMappedStatement(statementId);
        return statement.getBoundSql(args).getSql().replaceAll("\\s+", " ").trim();
    }

    private List<String> parameterNames(String statementId, Map<String, Object> args) {
        MappedStatement statement = configuration.getMappedStatement(statementId);
        BoundSql boundSql = statement.getBoundSql(args);
        return boundSql.getParameterMappings().stream()
                .map(ParameterMapping::getProperty)
                .toList();
    }
}
