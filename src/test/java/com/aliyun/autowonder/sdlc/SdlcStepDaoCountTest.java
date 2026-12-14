package com.aliyun.autowonder.sdlc;

import com.aliyun.autowonder.sdlc.dto.SdlcStepCount;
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
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * H2-based regression tests for the countBySdlcIds aggregate: the list page's "step count" depends on it.
 * Covers grouped counts, soft-delete exclusion, absence of step-less SDLCs, and empty/null inputs not producing an "IN ()" syntax error.
 */
class SdlcStepDaoCountTest {

    static final long TENANT = 10002L;
    static final long USER = 7L;
    // Shares the same table-creation script and mapper configuration with SdlcStepDaoUniqueKeyTest; both classes truncate the table before each case
    static final String JDBC_URL = "jdbc:h2:mem:sdlc_step_uk_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static SdlcStepDao dao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-sdlc-step-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            dao = new SqlSessionTemplate(factory).getMapper(SdlcStepDao.class);
        }
        execScript("sdlc-step-schema-h2.sql");
    }

    @BeforeEach
    void cleanTable() throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("DELETE FROM sdlc_step");
            st.execute("DELETE FROM sdlc");
            st.execute("ALTER TABLE sdlc_step ALTER COLUMN id RESTART WITH 10000");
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

    private SdlcStepDO insertStep(long sdlcId, int order) {
        SdlcStepDO step = new SdlcStepDO();
        step.setTenantId(TENANT);
        step.setSdlcId(sdlcId);
        step.setStepOrder(order);
        step.setName("step-" + order);
        step.setRequired(Boolean.TRUE);
        step.setCreatorId(USER);
        dao.insert(step);
        return step;
    }

    private static Map<Long, Integer> countsBySdlcId(List<SdlcStepCount> rows) {
        Map<Long, Integer> counts = new HashMap<>();
        for (SdlcStepCount row : rows) {
            counts.put(row.getSdlcId(), row.getCnt());
        }
        return counts;
    }

    @Test
    void live_steps_remain_executable_when_the_workflow_header_is_missing_or_deleted() throws Exception {
        insertStep(9L, 1);
        insertStep(10L, 1);
        insertStep(11L, 1);
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("INSERT INTO sdlc (id, tenant_id, is_deleted, stage_timing_enabled) VALUES "
                    + "(9, " + TENANT + ", 0, 1), (10, " + TENANT + ", 1, 1)");
        }
        assertTrue(dao.listForExecution(TENANT, 9L).get(0).isFlowStageTimingEnabled());
        assertFalse(dao.listForExecution(TENANT, 10L).get(0).isFlowStageTimingEnabled());
        assertFalse(dao.listForExecution(TENANT, 11L).get(0).isFlowStageTimingEnabled());
        assertTrue(dao.listForExecution(TENANT + 1, 9L).isEmpty());
    }

    @Test
    void groups_active_step_counts_per_sdlc_in_one_query() {
        insertStep(9L, 1);
        insertStep(9L, 2);
        insertStep(9L, 3);
        insertStep(10L, 1);

        // One query for the whole page, results grouped by sdlc_id; 11L, absent from the results, gets 0 filled in by the service
        Map<Long, Integer> counts = countsBySdlcId(dao.countBySdlcIds(List.of(9L, 10L, 11L)));

        assertEquals(Map.of(9L, 3, 10L, 1), counts);
    }

    @Test
    void excludes_soft_deleted_steps_from_the_count() {
        insertStep(9L, 1);
        SdlcStepDO deleted = insertStep(9L, 2);
        insertStep(9L, 3);

        assertEquals(1, dao.softDelete(deleted.getId(), TENANT, 9L, -1, USER));

        // Acceptance basis: soft-deleted steps are not counted, matching the visible steps from the detail page's listBySdlc
        assertEquals(2, countsBySdlcId(dao.countBySdlcIds(List.of(9L))).get(9L));
        assertEquals(2, dao.listBySdlc(9L).size());
    }

    @Test
    void sdlc_without_any_step_produces_no_group_row() {
        insertStep(9L, 1);

        List<SdlcStepCount> rows = dao.countBySdlcIds(List.of(999L));

        assertTrue(rows.isEmpty());
    }

    @Test
    void empty_id_collection_matches_no_row_instead_of_rendering_in() {
        insertStep(9L, 1);

        // An empty collection would render as "IN ()", a syntax error on both MySQL and H2; the mapper falls back to IN (NULL)
        assertTrue(dao.countBySdlcIds(List.of()).isEmpty());
    }

    @Test
    void null_id_collection_matches_no_row() {
        insertStep(9L, 1);

        assertTrue(dao.countBySdlcIds(null).isEmpty());
    }
}
