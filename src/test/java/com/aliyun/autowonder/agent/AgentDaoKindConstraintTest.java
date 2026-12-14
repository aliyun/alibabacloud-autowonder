package com.aliyun.autowonder.agent;

import org.apache.ibatis.io.Resources;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.dao.DataIntegrityViolationException;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * Regression test for the real NOT NULL constraint on agent.kind, based on H2 (MODE=MySQL).
 *
 * <p>Root cause from the work item: {@code SquadTemplateService.createAgentFromTemplate} forgot to set kind,
 * while the INSERT in {@code AgentDao.xml} explicitly binds #{kind}; SQL NULL does not fall back to the column DEFAULT,
 * so the real schema (agent.kind VARCHAR(20) NOT NULL DEFAULT 'STANDARD', V055) raises a constraint error and rolls everything back.
 * Mockito unit tests cannot expose this problem; this test executes real SQL to verify the constraint and the value after the fix.
 */
class AgentDaoKindConstraintTest {

    static final long TENANT = 10002L;
    static final String JDBC_URL = "jdbc:h2:mem:agent_kind_constraint_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static AgentDao dao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-agent-kind-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            dao = new SqlSessionTemplate(factory).getMapper(AgentDao.class);
        }
        execScript("agent-kind-schema-h2.sql");
    }

    @BeforeEach
    void cleanTable() throws Exception {
        exec("DELETE FROM agent");
    }

    /** Pre-fix path: kind=null goes into the SQL explicitly → rejected by the real NOT NULL constraint; this is the root cause of template application failures. */
    @Test
    void insert_without_kind_violates_not_null_constraint() {
        AgentDO agent = new AgentDO();
        agent.setTenantId(TENANT);
        agent.setName("template-agent-null-kind");
        agent.setStatus("ONLINE");
        agent.setLatestVersionNo(1);
        agent.setCreatorId(7L);
        agent.setVersion(0);

        assertThrows(DataIntegrityViolationException.class, () -> dao.insert(agent));
    }

    /** Post-fix path: template creation sets kind=STANDARD explicitly (consistent with AgentService.create); insert and read-back succeed. */
    @Test
    void insert_with_standard_kind_succeeds() {
        AgentDO agent = new AgentDO();
        agent.setTenantId(TENANT);
        agent.setName("template-agent-standard");
        agent.setKind("STANDARD");
        agent.setStatus("ONLINE");
        agent.setLatestVersionNo(1);
        agent.setCreatorId(7L);
        agent.setVersion(0);

        dao.insert(agent);

        AgentDO loaded = dao.findById(agent.getId());
        assertNotNull(loaded);
        assertEquals("STANDARD", loaded.getKind());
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

    private static void exec(String sql) throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute(sql);
        }
    }
}
