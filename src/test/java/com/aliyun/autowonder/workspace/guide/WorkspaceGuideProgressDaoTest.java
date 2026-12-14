package com.aliyun.autowonder.workspace.guide;

import org.apache.ibatis.io.Resources;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;
import org.springframework.dao.DataAccessException;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

/**
 * Runs the real SQL from the production WorkspaceGuideProgressDao.xml directly on H2 in MySQL
 * mode, locking down:
 * 1) the query returns null when a legacy workspace has no registration record; eligibility does not depend on account preferences;
 * 2) uk_workspace_guide keeps exactly one row for repeated registrations;
 * 3) a stale optimistic-lock version never overwrites newer progress;
 * 4) when V077 has not run (missing table) the DAO fails outright instead of being swallowed into eligible=false.
 */
class WorkspaceGuideProgressDaoTest {

    static final String JDBC_URL = "jdbc:h2:mem:workspace_guide_dao_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static WorkspaceGuideProgressDao guideDao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-workspace-guide-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            guideDao = new SqlSessionTemplate(factory).getMapper(WorkspaceGuideProgressDao.class);
        }
        execScript("workspace-guide-schema-h2.sql");
    }

    @BeforeEach
    void cleanTable() throws Exception {
        exec("DELETE FROM workspace_guide_progress");
    }

    @Test
    void returnsNullForHistoricalWorkspacesWithoutAnyRecord() {
        assertNull(guideDao.findByWorkspaceAndUser(10L, 7L));
    }

    @Test
    void repeatedRegistrationKeepsOneRowPerWorkspaceAndUser() {
        guideDao.insertIfAbsent(pendingRow(10L, 7L));
        guideDao.insertIfAbsent(pendingRow(10L, 7L));

        WorkspaceGuideProgressDO stored = guideDao.findByWorkspaceAndUser(10L, 7L);
        assertNotNull(stored);
        assertEquals("PENDING", stored.getStatus());
        assertEquals(1, stored.getStage());
        assertEquals(0, stored.getVersion());
        assertNull(guideDao.findByWorkspaceAndUser(10L, 99L));
    }

    @Test
    void staleVersionDoesNotOverwriteNewerProgress() {
        guideDao.insertIfAbsent(pendingRow(10L, 7L));
        WorkspaceGuideProgressDO pending = guideDao.findByWorkspaceAndUser(10L, 7L);
        assertNotNull(pending);

        assertEquals(1, guideDao.updateProgress(pending.getId(), 0, "IN_PROGRESS", 2, 0, null, null, 7L));
        assertEquals(0, guideDao.updateProgress(pending.getId(), 0, "IN_PROGRESS", 3, 0, null, null, 7L));

        WorkspaceGuideProgressDO updated = guideDao.findByWorkspaceAndUser(10L, 7L);
        assertNotNull(updated);
        assertEquals("IN_PROGRESS", updated.getStatus());
        assertEquals(2, updated.getStage());
        assertEquals(1, updated.getVersion());
    }

    /** When V077 has not run, fail explicitly; never disguise it as "the legacy workspace is not eligible". */
    @Test
    void missingMigrationSurfacesAsDataAccessException() throws Exception {
        exec("DROP TABLE workspace_guide_progress");
        try {
            assertThrows(DataAccessException.class, () -> guideDao.findByWorkspaceAndUser(10L, 7L));
        } finally {
            execScript("workspace-guide-schema-h2.sql");
        }
    }

    private static WorkspaceGuideProgressDO pendingRow(long workspaceId, long userId) {
        WorkspaceGuideProgressDO row = new WorkspaceGuideProgressDO();
        row.setWorkspaceId(workspaceId);
        row.setUserId(userId);
        row.setStatus(WorkspaceGuideStatus.PENDING.name());
        row.setStage(1);
        row.setSubstep(0);
        row.setCreatorId(userId);
        row.setModifierId(userId);
        return row;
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
