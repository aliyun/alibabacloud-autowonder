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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * H2 (MODE=MySQL)-based regression test for the real {@code AgentVersionDao.listAgentIdsBySdlcId} query.
 *
 * <p>Verifies the agent occupancy basis for SDLC deletion: only the SDLC reference of each agent's
 * "currently effective version" (the version pointed to by agent.online_version_id) is counted;
 * historical versions, inactive drafts, and soft-deleted agents/versions are all excluded. Covers work item
 * acceptance criteria 1–6, executing the real SQL of {@code mapping/AgentVersionDao.xml} directly (no mocks).
 */
class AgentVersionDaoSdlcRefTest {

    static final long TENANT = 10002L;
    static final long SDLC_A = 900L;
    static final long SDLC_B = 901L;
    static final String JDBC_URL = "jdbc:h2:mem:agent_version_sdlc_ref_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static AgentVersionDao dao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-agent-version-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            dao = new SqlSessionTemplate(factory).getMapper(AgentVersionDao.class);
        }
        execScript("agent-version-schema-h2.sql");
    }

    @BeforeEach
    void cleanTables() throws Exception {
        exec("DELETE FROM agent");
        exec("DELETE FROM agent_version");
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

    private static void insertAgent(long id, Long onlineVersionId, int isDeleted) throws Exception {
        String online = onlineVersionId == null ? "NULL" : String.valueOf(onlineVersionId);
        exec("INSERT INTO agent (id, tenant_id, name, status, online_version_id, latest_version_no, is_deleted, version) "
                + "VALUES (" + id + ", " + TENANT + ", 'agent-" + id + "', 'ONLINE', " + online + ", 0, " + isDeleted + ", 0)");
    }

    private static void insertVersion(long id, long agentId, int versionNo, Long sdlcId, int isDeleted) throws Exception {
        String sdlc = sdlcId == null ? "NULL" : String.valueOf(sdlcId);
        exec("INSERT INTO agent_version (id, tenant_id, agent_id, version_no, status, sdlc_id, is_deleted, version) "
                + "VALUES (" + id + ", " + TENANT + ", " + agentId + ", " + versionNo + ", 'APPROVED', " + sdlc + ", " + isDeleted + ", 0)");
    }

    private static void setOnlineVersion(long agentId, Long onlineVersionId) throws Exception {
        String online = onlineVersionId == null ? "NULL" : String.valueOf(onlineVersionId);
        exec("UPDATE agent SET online_version_id = " + online + " WHERE id = " + agentId);
    }

    /** Acceptance 1 & 3: historical v1 references A, the currently effective v2 rebinds to B → A is no longer occupied, B is occupied. */
    @Test
    void historicalVersionReference_doesNotBlock_onlyCurrentOnlineVersionCounts() throws Exception {
        insertVersion(201L, 101L, 1, SDLC_A, 0); // historical v1 references A
        insertVersion(202L, 101L, 2, SDLC_B, 0); // currently effective v2 references B
        insertAgent(101L, 202L, 0);

        assertTrue(dao.listAgentIdsBySdlcId(SDLC_A).isEmpty());
        assertEquals(List.of(101L), dao.listAgentIdsBySdlcId(SDLC_B));
    }

    /** Acceptance 2: the currently effective version still references A → occupied; an unpublished draft rebinding to B does not release the effective version's occupancy of A, and the draft's reference to B does not count as occupancy. */
    @Test
    void currentOnlineVersionStillReferencing_blocksDelete_unpublishedDraftDoesNotRelease() throws Exception {
        insertVersion(212L, 102L, 1, SDLC_A, 0); // effective version references A
        insertVersion(213L, 102L, 2, SDLC_B, 0); // unpublished draft references B
        insertAgent(102L, 212L, 0);
        exec("UPDATE agent SET editing_version_id = 213 WHERE id = 102");

        assertEquals(List.of(102L), dao.listAgentIdsBySdlcId(SDLC_A));
        assertTrue(dao.listAgentIdsBySdlcId(SDLC_B).isEmpty());
    }

    /** Acceptance 3: only historical versions and an inactive draft reference A, the effective version references B → A can be deleted. */
    @Test
    void onlyHistoricalAndDraftReference_doesNotBlock() throws Exception {
        insertVersion(221L, 103L, 1, SDLC_A, 0); // history references A
        insertVersion(222L, 103L, 2, SDLC_A, 0); // draft references A
        insertVersion(223L, 103L, 3, SDLC_B, 0); // effective references B
        insertAgent(103L, 223L, 0);

        assertTrue(dao.listAgentIdsBySdlcId(SDLC_A).isEmpty());
        assertEquals(List.of(103L), dao.listAgentIdsBySdlcId(SDLC_B));
    }

    /** Acceptance 4: among multiple agents, if any currently effective version references A → A is occupied and that referencing agent is returned accurately; other agents' historical A references are not counted. */
    @Test
    void multipleAgents_blockedWhenAnyOnlineVersionReferences() throws Exception {
        insertVersion(231L, 104L, 1, SDLC_A, 0);
        insertAgent(104L, 231L, 0);              // 104 effective references A
        insertVersion(232L, 105L, 1, SDLC_B, 0);
        insertVersion(233L, 105L, 2, SDLC_A, 0); // 105 history references A (not effective)
        insertAgent(105L, 232L, 0);              // 105 effective references B

        assertEquals(List.of(104L), dao.listAgentIdsBySdlcId(SDLC_A));
        assertEquals(List.of(105L), dao.listAgentIdsBySdlcId(SDLC_B));
    }

    /** Acceptance 5: after rollback, judge by the actual effective pointer, not the highest version number; once the effective pointer points back to v1 referencing A, A is occupied and B is released. */
    @Test
    void rollback_judgedByOnlinePointer_notMaxVersionNo() throws Exception {
        insertVersion(241L, 106L, 1, SDLC_A, 0); // v1 references A
        insertVersion(242L, 106L, 2, SDLC_B, 0); // v2 references B (higher version number)
        insertAgent(106L, 242L, 0);              // initially effective v2

        assertEquals(List.of(106L), dao.listAgentIdsBySdlcId(SDLC_B));
        assertTrue(dao.listAgentIdsBySdlcId(SDLC_A).isEmpty());

        setOnlineVersion(106L, 241L);            // roll back to v1

        assertEquals(List.of(106L), dao.listAgentIdsBySdlcId(SDLC_A));
        assertTrue(dao.listAgentIdsBySdlcId(SDLC_B).isEmpty());
    }

    /** Acceptance 6: when the currently effective version has released its SDLC reference (sdlc_id=NULL), historical references to A must not implicitly resurrect. */
    @Test
    void currentOnlineVersionReleasedSdlc_historicalDoesNotResurrect() throws Exception {
        insertVersion(250L, 107L, 1, SDLC_A, 0); // history references A
        insertVersion(251L, 107L, 2, null, 0);   // effective version has released the reference
        insertAgent(107L, 251L, 0);

        assertTrue(dao.listAgentIdsBySdlcId(SDLC_A).isEmpty());
    }

    /** Soft-deleted agents (a.is_deleted=1) and soft-deleted versions (av.is_deleted=1) are both excluded from occupancy. */
    @Test
    void softDeletedAgentAndVersion_areExcluded() throws Exception {
        insertVersion(261L, 108L, 1, SDLC_A, 0);
        insertAgent(108L, 261L, 1);              // agent soft-deleted
        insertVersion(262L, 109L, 1, SDLC_A, 1); // effective version soft-deleted
        insertAgent(109L, 262L, 0);

        assertTrue(dao.listAgentIdsBySdlcId(SDLC_A).isEmpty());
    }

    /** With many referencing agents, keep the existing DISTINCT + ORDER BY a.id + LIMIT 5 semantics (at most 5 returned, ascending by id). */
    @Test
    void limit5_returnsAtMostFiveReferencingAgentsOrderedById() throws Exception {
        for (int i = 0; i < 6; i++) {
            long agentId = 110L + i;
            long versionId = 270L + i;
            insertVersion(versionId, agentId, 1, SDLC_A, 0);
            insertAgent(agentId, versionId, 0);
        }

        List<Long> refs = dao.listAgentIdsBySdlcId(SDLC_A);
        assertEquals(5, refs.size());
        assertEquals(List.of(110L, 111L, 112L, 113L, 114L), refs);
    }

    /** NB-1: when the effective pointer points to another agent's version (av.agent_id != a.id), it is not counted as occupancy, on the same basis as the agentId guard in AgentSdlcResolver. */
    @Test
    void onlinePointerToForeignAgentVersion_isNotCounted_ownershipGuard() throws Exception {
        insertVersion(280L, 999L, 1, SDLC_A, 0); // version 280 actually belongs to agent 999 and references A
        insertAgent(120L, 280L, 0);              // 120's effective pointer wrongly points to foreign version 280 (dirty data)
        insertVersion(281L, 121L, 1, SDLC_A, 0); // 121's effective pointer points to its own version 281 referencing A
        insertAgent(121L, 281L, 0);

        // The av.agent_id = a.id guard excludes 120 (pointer to a foreign version); only 121 is counted. Without the guard it would wrongly return [120,121].
        assertEquals(List.of(121L), dao.listAgentIdsBySdlcId(SDLC_A));
    }

    /** Binding at creation goes through a real insert: after the initial v1 draft writes sdlc_id, the same ID can be read back unchanged. */
    @Test
    void insert_persistsSdlcBindingOnInitialDraft() {
        AgentVersionDO version = new AgentVersionDO();
        version.setTenantId(TENANT);
        version.setAgentId(130L);
        version.setVersionNo(1);
        version.setStatus("DRAFT");
        version.setRoleName("frontend developer");
        version.setRoleCode("FRONTEND_DEV");
        version.setSdlcId(SDLC_A);
        version.setCreatorId(7L);

        dao.insert(version);

        AgentVersionDO stored = dao.findById(version.getId());
        assertEquals(Long.valueOf(SDLC_A), stored.getSdlcId());
        assertEquals(Integer.valueOf(1), stored.getVersionNo());
        assertEquals("DRAFT", stored.getStatus());
    }

    /** Without a binding, NULL is written and read back as null (legacy client behavior). */
    @Test
    void insert_withoutSdlcBinding_readsBackNull() {
        AgentVersionDO version = new AgentVersionDO();
        version.setTenantId(TENANT);
        version.setAgentId(131L);
        version.setVersionNo(1);
        version.setStatus("DRAFT");
        version.setCreatorId(7L);

        dao.insert(version);

        assertNull(dao.findById(version.getId()).getSdlcId());
    }
}
