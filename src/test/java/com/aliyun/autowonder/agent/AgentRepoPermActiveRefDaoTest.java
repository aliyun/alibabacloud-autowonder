package com.aliyun.autowonder.agent;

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
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * H2-based regression test for the repository active-reference query, covering the work item scenario
 * "online version binds a repository → draft unbinds (deletion still blocked before publish) → deletion allowed after publish",
 * and verifying that ordinary historical versions, deleted agents, deleted versions, and cross-workspace data
 * are all excluded from active references.
 */
class AgentRepoPermActiveRefDaoTest {

    static final long TENANT = 10002L;
    static final long OTHER_TENANT = 20003L;
    static final long AGENT = 400L;
    static final long OTHER_AGENT = 401L;
    static final long REPO = 501L;
    static final long OTHER_REPO = 502L;
    static final String JDBC_URL = "jdbc:h2:mem:agent_repo_perm_ref_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static AgentRepoPermDao dao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-agent-repo-perm-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            dao = new SqlSessionTemplate(factory).getMapper(AgentRepoPermDao.class);
        }
        execScript("agent-repo-perm-schema-h2.sql");
    }

    @BeforeEach
    void cleanTables() throws Exception {
        execute("DELETE FROM agent_repo_perm", "DELETE FROM agent_version", "DELETE FROM agent");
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

    private static void execute(String... statements) throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            for (String stmt : statements) {
                st.execute(stmt);
            }
        }
    }

    private void insertAgent(long id, long tenantId, String name, Long onlineVersionId,
                             Long editingVersionId, int isDeleted) throws Exception {
        execute("INSERT INTO agent (id, tenant_id, name, status, online_version_id, editing_version_id,"
                + " latest_version_no, is_deleted, version) VALUES (" + id + ", " + tenantId + ", '" + name
                + "', 'ONLINE', " + literal(onlineVersionId) + ", " + literal(editingVersionId)
                + ", 0, " + isDeleted + ", 0)");
    }

    private void insertVersion(long id, long tenantId, long agentId, int versionNo, int isDeleted)
            throws Exception {
        execute("INSERT INTO agent_version (id, tenant_id, agent_id, version_no, status, is_deleted, version)"
                + " VALUES (" + id + ", " + tenantId + ", " + agentId + ", " + versionNo
                + ", 'APPROVED', " + isDeleted + ", 0)");
    }

    private void insertPerm(long tenantId, long agentVersionId, long repoId) throws Exception {
        execute("INSERT INTO agent_repo_perm (tenant_id, agent_version_id, repo_id, perm_level)"
                + " VALUES (" + tenantId + ", " + agentVersionId + ", " + repoId + ", 'READ')");
    }

    private static String literal(Long value) {
        return value == null ? "NULL" : String.valueOf(value);
    }

    @Test
    void onlineVersionReferenceIsReported() throws Exception {
        insertVersion(900L, TENANT, AGENT, 3, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 900L, null, 0);
        insertPerm(TENANT, 900L, REPO);

        List<AgentRepoRefDO> refs = dao.listActiveRefsByRepoId(REPO, TENANT);

        assertEquals(1, refs.size());
        AgentRepoRefDO ref = refs.get(0);
        assertEquals(AGENT, ref.getAgentId().longValue());
        assertEquals("AW Full-stack Dev", ref.getAgentName());
        assertEquals(900L, ref.getAgentVersionId().longValue());
        assertEquals(3, ref.getVersionNo().intValue());
        assertEquals(AgentRepoRefDO.TYPE_ONLINE, ref.getRefType());
    }

    @Test
    void editingDraftReferenceIsReported() throws Exception {
        insertVersion(901L, TENANT, AGENT, 4, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", null, 901L, 0);
        insertPerm(TENANT, 901L, REPO);

        List<AgentRepoRefDO> refs = dao.listActiveRefsByRepoId(REPO, TENANT);

        assertEquals(1, refs.size());
        assertEquals(AgentRepoRefDO.TYPE_EDITING, refs.get(0).getRefType());
        assertEquals(4, refs.get(0).getVersionNo().intValue());
    }

    @Test
    void branchPatternsRoundTripThroughInsertAndScopedUpdate() {
        AgentRepoPermDO permission = new AgentRepoPermDO();
        permission.setTenantId(TENANT);
        permission.setAgentVersionId(900L);
        permission.setRepoId(REPO);
        permission.setPermLevel("WRITE");
        permission.setAllowedBranchPatterns("[\"develop\",\"release/*\"]");

        dao.insert(permission);
        AgentRepoPermDO inserted = dao.listByVersion(900L).get(0);
        assertEquals("[\"develop\",\"release/*\"]", inserted.getAllowedBranchPatterns());
        AgentRepoPermDO locked = dao.findByVersionAndRepoForUpdate(900L, REPO, TENANT);
        assertEquals("WRITE", locked.getPermLevel());

        inserted.setPermLevel("READ");
        inserted.setAllowedBranchPatterns("[\"main\"]");
        assertEquals(1, dao.update(inserted));
        AgentRepoPermDO updated = dao.listByVersion(900L).get(0);
        assertEquals("READ", updated.getPermLevel());
        assertEquals("[\"main\"]", updated.getAllowedBranchPatterns());
    }

    @Test
    void onlineAndEditingReferencesAreBothReported() throws Exception {
        insertVersion(900L, TENANT, AGENT, 3, 0);
        insertVersion(901L, TENANT, AGENT, 4, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 900L, 901L, 0);
        insertPerm(TENANT, 900L, REPO);
        insertPerm(TENANT, 901L, REPO);

        List<AgentRepoRefDO> refs = dao.listActiveRefsByRepoId(REPO, TENANT);

        assertEquals(2, refs.size());
        assertEquals(AgentRepoRefDO.TYPE_ONLINE, refs.get(0).getRefType());
        assertEquals(AgentRepoRefDO.TYPE_EDITING, refs.get(1).getRefType());
    }

    @Test
    void draftUnbindBeforePublishStillBlockedByOnlineVersion() throws Exception {
        // Work item acceptance 1: online version v1 still binds the repository; draft v2 has unbound but is not yet published
        insertVersion(900L, TENANT, AGENT, 1, 0);
        insertVersion(901L, TENANT, AGENT, 2, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 900L, 901L, 0);
        insertPerm(TENANT, 900L, REPO);

        List<AgentRepoRefDO> refs = dao.listActiveRefsByRepoId(REPO, TENANT);

        assertEquals(1, refs.size());
        assertEquals(AgentRepoRefDO.TYPE_ONLINE, refs.get(0).getRefType());
        assertEquals(900L, refs.get(0).getAgentVersionId().longValue());
    }

    @Test
    void publishedUnbindVersionAllowsDeleteEvenIfHistoryKeepsPerm() throws Exception {
        // Work item acceptance 2: the unbound v2 has been published as the online version; historical v1 still keeps its permission snapshot
        insertVersion(900L, TENANT, AGENT, 1, 0);
        insertVersion(901L, TENANT, AGENT, 2, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 901L, null, 0);
        insertPerm(TENANT, 900L, REPO);

        assertTrue(dao.listActiveRefsByRepoId(REPO, TENANT).isEmpty());
    }

    @Test
    void historicalVersionOnlyDoesNotBlock() throws Exception {
        // Work item acceptance 3: only ordinary historical versions reference the repository
        insertVersion(900L, TENANT, AGENT, 1, 0);
        insertVersion(901L, TENANT, AGENT, 2, 0);
        insertVersion(902L, TENANT, AGENT, 3, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 902L, null, 0);
        insertPerm(TENANT, 900L, REPO);
        insertPerm(TENANT, 901L, REPO);

        assertTrue(dao.listActiveRefsByRepoId(REPO, TENANT).isEmpty());
    }

    @Test
    void deletedAgentDoesNotBlock() throws Exception {
        // Work item acceptance 4: permission records of deleted agents do not count as active references
        insertVersion(900L, TENANT, AGENT, 1, 0);
        insertAgent(AGENT, TENANT, "Deleted agent", 900L, null, 1);
        insertPerm(TENANT, 900L, REPO);

        assertTrue(dao.listActiveRefsByRepoId(REPO, TENANT).isEmpty());
    }

    @Test
    void deletedAgentVersionDoesNotBlock() throws Exception {
        // Work item acceptance 4: permission records of deleted agent versions do not count as active references
        insertVersion(900L, TENANT, AGENT, 1, 1);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 900L, null, 0);
        insertPerm(TENANT, 900L, REPO);

        assertTrue(dao.listActiveRefsByRepoId(REPO, TENANT).isEmpty());
    }

    @Test
    void referencesFromOtherWorkspaceAreIgnored() throws Exception {
        // Work item acceptance 6: agents and permission records from another workspace do not affect the current workspace's decision
        insertVersion(910L, OTHER_TENANT, OTHER_AGENT, 1, 0);
        insertAgent(OTHER_AGENT, OTHER_TENANT, "Agent in another workspace", 910L, null, 0);
        insertPerm(OTHER_TENANT, 910L, REPO);

        insertVersion(900L, TENANT, AGENT, 1, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 900L, null, 0);
        insertPerm(OTHER_TENANT, 900L, REPO);

        assertTrue(dao.listActiveRefsByRepoId(REPO, TENANT).isEmpty());
    }

    @Test
    void permissionsOnOtherRepoAreIgnored() throws Exception {
        insertVersion(900L, TENANT, AGENT, 1, 0);
        insertAgent(AGENT, TENANT, "AW Full-stack Dev", 900L, null, 0);
        insertPerm(TENANT, 900L, OTHER_REPO);

        assertTrue(dao.listActiveRefsByRepoId(REPO, TENANT).isEmpty());
        assertEquals(1, dao.listActiveRefsByRepoId(OTHER_REPO, TENANT).size());
    }
}
