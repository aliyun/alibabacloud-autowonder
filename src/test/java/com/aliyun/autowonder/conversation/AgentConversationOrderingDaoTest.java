package com.aliyun.autowonder.conversation;

import org.apache.ibatis.io.Resources;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * The work item clarification panel's default conversation and first list item are decided by this
 * ordering: conversations with dialogue records (non-null last_turn_at) must sort before newly created
 * empty conversations that never spoke, otherwise a "created but never used" conversation would grab
 * the default selection. The ordering lives only in SQL and XML text cannot prove behavior, so regress
 * against real H2 row data here.
 */
class AgentConversationOrderingDaoTest {

    private static final long TENANT = 1L;
    private static final long AGENT = 3L;
    private static final long WORKITEM = 10011L;
    private static final String CHANNEL = "WORKITEM_CLARIFICATION";
    private static final String JDBC_URL =
            "jdbc:h2:mem:platform_conversation_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    private static AgentConversationDao conversationDao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream(
                "mybatis-platform-conversation-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            conversationDao = new SqlSessionTemplate(factory).getMapper(AgentConversationDao.class);
        }
        execScript("platform-conversation-schema-h2.sql");
    }

    @BeforeEach
    void cleanTables() throws Exception {
        exec("DELETE FROM agent_conversation_turn", "DELETE FROM agent_conversation");
    }

    /** AC-2: a newly created empty conversation that never spoke must not sort before recently active conversations, even with the newest creation time. */
    @Test
    void emptyConversationStaysBehindConversedOnesEvenWhenCreatedLater() throws Exception {
        long conversedOlder = insertConversation("conversed-older");
        long conversedNewer = insertConversation("conversed-newer");
        long emptyNewest = insertConversation("empty-newest");
        updateLastTurn(conversedOlder, "2026-01-01 00:00:00");
        updateLastTurn(conversedNewer, "2026-01-02 00:00:00");
        exec("UPDATE agent_conversation SET gmt_create = TIMESTAMP '2026-01-03 00:00:00'"
                + " WHERE id = " + emptyNewest);

        assertEquals(List.of(conversedNewer, conversedOlder, emptyNewest), listedIds());
        assertEquals(Long.valueOf(conversedNewer), latestId());
    }

    /** With only empty conversations, fall back to creation time descending: no dialogue records to rely on, so candidates come from the most recently created. */
    @Test
    void emptyConversationsFallBackToNewestCreation() throws Exception {
        long emptyOlder = insertConversation("empty-older");
        long emptyNewer = insertConversation("empty-newer");
        exec("UPDATE agent_conversation SET gmt_create = TIMESTAMP '2026-01-01 00:00:00'"
                + " WHERE id = " + emptyOlder,
                "UPDATE agent_conversation SET gmt_create = TIMESTAMP '2026-01-02 00:00:00'"
                        + " WHERE id = " + emptyNewer);

        assertEquals(List.of(emptyNewer, emptyOlder), listedIds());
        assertEquals(Long.valueOf(emptyNewer), latestId());
    }

    /** Equal activity times break ties by id descending; the first list item and /latest must land on the same row. */
    @Test
    void equalActivityBreaksByConversationIdDescending() throws Exception {
        long first = insertConversation("tie-first");
        long second = insertConversation("tie-second");
        updateLastTurn(first, "2026-02-01 00:00:00");
        updateLastTurn(second, "2026-02-01 00:00:00");

        assertEquals(List.of(second, first), listedIds());
        assertEquals(Long.valueOf(second), latestId());
    }

    /** Refreshing activity time touches only the target conversation and respects the tenant boundary. */
    @Test
    void updateLastTurnAtOnlyTouchesTargetConversation() {
        long target = insertConversation("target");
        long untouched = insertConversation("untouched");

        assertEquals(1, conversationDao.updateLastTurnAt(TENANT, target, new Date()));
        assertEquals(0, conversationDao.updateLastTurnAt(TENANT + 1, untouched, new Date()));

        AgentConversationDO updated = conversationDao.findById(TENANT, target);
        assertNotNull(updated.getLastTurnAt());
        assertEquals(Integer.valueOf(1), updated.getVersion());
        AgentConversationDO other = conversationDao.findById(TENANT, untouched);
        assertNull(other.getLastTurnAt());
        assertEquals(Integer.valueOf(0), other.getVersion());
    }

    private List<Long> listedIds() {
        return conversationDao.listByBizRef(TENANT, CHANNEL, "WORKITEM", WORKITEM, AGENT)
                .stream()
                .map(AgentConversationDO::getId)
                .toList();
    }

    private Long latestId() {
        AgentConversationDO latest = conversationDao.findLatestByBizRefWithoutAgent(
                TENANT, CHANNEL, "WORKITEM", WORKITEM);
        assertNotNull(latest);
        return latest.getId();
    }

    private long insertConversation(String suffix) {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setTenantId(TENANT);
        conv.setAgentId(AGENT);
        conv.setChannel(CHANNEL);
        conv.setBizRefType("WORKITEM");
        conv.setBizRefId(WORKITEM);
        conv.setChannelConversationId("ch-" + suffix);
        conv.setStatus("ACTIVE");
        assertEquals(1, conversationDao.insert(conv));
        return conv.getId();
    }

    private void updateLastTurn(long conversationId, String timestamp) throws Exception {
        exec("UPDATE agent_conversation SET last_turn_at = TIMESTAMP '" + timestamp + "'"
                + " WHERE id = " + conversationId);
    }

    private static void exec(String... statements) throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            for (String statement : statements) {
                st.execute(statement);
            }
        }
    }

    private static void execScript(String resource) throws Exception {
        String sql;
        try (InputStream in = Resources.getResourceAsStream(resource)) {
            sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            for (String stmt : sql.split(";")) {
                if (!stmt.isBlank()) {
                    st.execute(stmt);
                }
            }
        }
    }
}
