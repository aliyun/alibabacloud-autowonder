package com.aliyun.autowonder.skill;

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
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * H2-based regression tests for the skill unique key uk_type_name,
 * covering "re-upload/re-create a same-name skill after soft delete", "multiple delete-recreate cycles" and "legacy soft-deleted data occupying the name slot" scenarios.
 */
class SkillDaoUniqueKeyTest {

    static final long TENANT = 10002L;
    static final long USER = 7L;
    static final String JDBC_URL = "jdbc:h2:mem:skill_uk_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static SkillDao dao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-skill-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            dao = new SqlSessionTemplate(factory).getMapper(SkillDao.class);
        }
        execScript("skill-schema-h2.sql");
    }

    @BeforeEach
    void cleanTable() throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("DELETE FROM skill");
            st.execute("ALTER TABLE skill ALTER COLUMN id RESTART WITH 10000");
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

    private SkillDO insertSkill(String type, String name) {
        return insertSkill(TENANT, type, name);
    }

    private SkillDO insertSkill(long tenantId, String type, String name) {
        SkillDO skill = new SkillDO();
        skill.setTenantId(tenantId);
        skill.setType(type);
        skill.setName(name);
        skill.setInstallSpec("\"npx\"");
        skill.setDescription("desc");
        skill.setSourceType("INSTALL_SPEC");
        skill.setCreatorId(USER);
        skill.setVersion(0);
        dao.insert(skill);
        return skill;
    }

    private String rawName(long id) throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("SELECT name FROM skill WHERE id = " + id)) {
            assertTrue(rs.next());
            return rs.getString(1);
        }
    }

    @Test
    void soft_delete_releases_name_so_same_name_can_be_recreated() throws Exception {
        SkillDO original = insertSkill("SKILL", "team-tool");

        assertEquals(1, dao.softDelete(original.getId(), TENANT, 0, USER));
        // Soft-deleted rows must release the name slot (set to the tombstone value) and no longer occupy uk_type_name
        assertEquals("#deleted-" + original.getId(), rawName(original.getId()));
        // The duplicate-name check must no longer hit soft-deleted rows
        assertNull(dao.findByTypeAndName(TENANT, "SKILL", "team-tool"));

        // Reproduce the work item scenario: re-uploading/creating a same-name skill after deletion must not hit a unique-key conflict
        SkillDO recreated = insertSkill("SKILL", "team-tool");
        assertNotNull(recreated.getId());
        assertTrue(recreated.getId() > original.getId());
        assertEquals("team-tool", rawName(recreated.getId()));
    }

    @Test
    void repeated_delete_recreate_cycles_all_succeed() throws Exception {
        SkillDO first = insertSkill("MCP", "cycle-server");
        assertEquals(1, dao.softDelete(first.getId(), TENANT, 0, USER));

        SkillDO second = insertSkill("MCP", "cycle-server");
        assertEquals(1, dao.softDelete(second.getId(), TENANT, 0, USER));

        // Multiple delete-recreate cycles: each soft delete's tombstone value is distinct, and recreation always succeeds
        SkillDO third = insertSkill("MCP", "cycle-server");
        assertNotNull(third.getId());
        assertEquals("cycle-server", rawName(third.getId()));
    }

    @Test
    void legacy_soft_deleted_row_released_by_migration_dml() throws Exception {
        // Simulate legacy data: soft-deleted rows still occupy the slot with their original names
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("INSERT INTO skill (tenant_id, type, name, is_deleted) "
                    + "VALUES (" + TENANT + ", 'SKILL', 'legacy-skill', 1)");
        }

        // While the slot is occupied, creating a same-name skill is blocked by the unique key
        assertThrows(DataIntegrityViolationException.class, () -> insertSkill("SKILL", "legacy-skill"));

        // After applying migration V044's cleanup DML, the name is released and creation succeeds
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("UPDATE skill SET name = CONCAT('#deleted-', id) WHERE is_deleted = 1");
        }
        SkillDO added = insertSkill("SKILL", "legacy-skill");
        assertNotNull(added.getId());
        assertEquals("legacy-skill", rawName(added.getId()));
    }

    @Test
    void unique_key_still_enforced_between_active_rows() {
        insertSkill("SKILL", "dup-name");
        assertThrows(DataIntegrityViolationException.class, () -> insertSkill("SKILL", "dup-name"));
    }

    @Test
    void soft_delete_with_stale_version_is_rejected() throws Exception {
        SkillDO skill = insertSkill("SKILL", "version-guard");

        // On version mismatch the soft delete does not take effect and the name slot stays unchanged
        assertEquals(0, dao.softDelete(skill.getId(), TENANT, 5, USER));
        assertEquals("version-guard", rawName(skill.getId()));

        assertEquals(1, dao.softDelete(skill.getId(), TENANT, 0, USER));
        assertEquals("#deleted-" + skill.getId(), rawName(skill.getId()));
    }

    @Test
    void release_soft_deleted_name_frees_legacy_placeholder_so_insert_succeeds() throws Exception {
        // Simulate legacy data: soft-deleted rows still occupy the slot with their original names; V044 cleanup has not run
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("INSERT INTO skill (tenant_id, type, name, is_deleted) "
                    + "VALUES (" + TENANT + ", 'SKILL', 'legacy-skill', 1)");
        }

        assertEquals(1, dao.releaseSoftDeletedName(TENANT, "SKILL", "legacy-skill"));

        SkillDO added = insertSkill("SKILL", "legacy-skill");
        assertNotNull(added.getId());
        assertEquals("legacy-skill", rawName(added.getId()));
    }

    @Test
    void release_soft_deleted_name_never_touches_active_rows() throws Exception {
        SkillDO active = insertSkill("SKILL", "in-use");

        assertEquals(0, dao.releaseSoftDeletedName(TENANT, "SKILL", "in-use"));
        assertEquals("in-use", rawName(active.getId()));
    }

    @Test
    void release_soft_deleted_name_is_idempotent_and_scoped_to_tenant_and_type() throws Exception {
        SkillDO skill = insertSkill("MCP", "scoped");
        assertEquals(1, dao.softDelete(skill.getId(), TENANT, 0, USER));

        // Releasing again after tombstoning is an idempotent no-op
        assertEquals(0, dao.releaseSoftDeletedName(TENANT, "MCP", "scoped"));
        // Neither a type mismatch nor a tenant mismatch should match
        assertEquals(0, dao.releaseSoftDeletedName(TENANT, "SKILL", "scoped"));
        assertEquals(0, dao.releaseSoftDeletedName(999L, "MCP", "scoped"));
        assertEquals("#deleted-" + skill.getId(), rawName(skill.getId()));
    }

    @Test
    void count_is_scoped_to_tenant_and_type_and_excludes_soft_deleted() {
        insertSkill("SKILL", "s1");
        insertSkill("MCP", "m1");
        SkillDO removed = insertSkill("SKILL", "s2");
        assertEquals(1, dao.softDelete(removed.getId(), TENANT, 0, USER));

        // Without type filtering: 2 active rows (s1 + m1); soft-deleted s2 is not counted
        assertEquals(2L, dao.count(TENANT, null, null, false));
        // Scoped by type
        assertEquals(1L, dao.count(TENANT, "SKILL", null, false));
        assertEquals(1L, dao.count(TENANT, "MCP", null, false));
    }

    @Test
    void count_ignores_other_tenant_rows_sharing_type_and_name() {
        // uk_type_name is keyed by (tenant_id,type,name), so different tenants may share names; count must count only this tenant to avoid cross-tenant leakage
        insertSkill(TENANT, "SKILL", "shared-name");
        insertSkill(999L, "SKILL", "shared-name");

        assertEquals(1L, dao.count(TENANT, "SKILL", null, false));
        assertEquals(1L, dao.count(999L, "SKILL", null, false));
        assertEquals(0L, dao.count(12345L, "SKILL", null, false));
    }

    // ---- QA-1 regression guard: execute the production SkillDao.xml list statement directly (real SQL on H2), locking down the tenant_id filter of this fix ----

    @Test
    void list_is_scoped_to_tenant_and_never_leaks_other_tenant_rows() {
        SkillDO mine = insertSkill(TENANT, "SKILL", "mine");
        insertSkill(999L, "SKILL", "other-tenant");

        // This tenant sees only its own records; removing AND tenant_id from list would leak 2 rows here and fail the case
        List<SkillDO> result = dao.list(TENANT, null, null, false, 0, 20);
        assertEquals(1, result.size());
        assertEquals("mine", result.get(0).getName());
        assertEquals(mine.getId(), result.get(0).getId());

        // The other tenant likewise sees only its own records; no leakage across tenants
        List<SkillDO> other = dao.list(999L, null, null, false, 0, 20);
        assertEquals(1, other.size());
        assertEquals("other-tenant", other.get(0).getName());

        // A tenant with no records gets an empty list
        assertTrue(dao.list(12345L, null, null, false, 0, 20).isEmpty());
    }

    @Test
    void list_pages_by_id_desc_within_tenant_and_is_not_squeezed_out_by_other_tenant_high_ids() {
        // This tenant has 3 rows with increasing ids: page-a(10000) < page-b(10001) < page-c(10002)
        SkillDO a = insertSkill(TENANT, "SKILL", "page-a");
        SkillDO b = insertSkill(TENANT, "SKILL", "page-b");
        SkillDO c = insertSkill(TENANT, "SKILL", "page-c");

        // The first page (limit=2) takes the newest c, b by id DESC
        List<SkillDO> page1 = dao.list(TENANT, null, null, false, 0, 2);
        assertEquals(2, page1.size());
        assertEquals(c.getId(), page1.get(0).getId());
        assertEquals(b.getId(), page1.get(1).getId());

        // Page 2 reaches the oldest row a — reproducing and locking down the fix for the original symptom "records exist but cannot be paged to"
        List<SkillDO> page2 = dao.list(TENANT, null, null, false, 2, 1);
        assertEquals(1, page2.size());
        assertEquals(a.getId(), page2.get(0).getId());

        // Another tenant inserts 5 rows with larger ids: with the tenant_id filter, this tenant's pagination is not squeezed at all
        for (int i = 0; i < 5; i++) {
            insertSkill(999L, "SKILL", "noise-" + i);
        }
        List<SkillDO> page1After = dao.list(TENANT, null, null, false, 0, 2);
        assertEquals(2, page1After.size());
        assertEquals(c.getId(), page1After.get(0).getId());
        assertEquals(b.getId(), page1After.get(1).getId());
        List<SkillDO> page2After = dao.list(TENANT, null, null, false, 2, 1);
        assertEquals(1, page2After.size());
        assertEquals(a.getId(), page2After.get(0).getId());
        // This tenant's total stays 3, not inflated by other tenants' high-id records
        assertEquals(3L, dao.count(TENANT, null, null, false));
    }

    @Test
    void list_and_count_share_the_same_where_for_tenant_type_and_soft_delete() {
        insertSkill(TENANT, "SKILL", "s1");
        insertSkill(TENANT, "SKILL", "s2");
        insertSkill(TENANT, "MCP", "m1");
        SkillDO removed = insertSkill(TENANT, "SKILL", "s3");
        insertSkill(999L, "SKILL", "other");
        assertEquals(1, dao.softDelete(removed.getId(), TENANT, 0, USER));

        // Without type filtering: list and count must agree (active s1/s2/m1=3; soft-deleted s3 and cross-tenant other are not counted)
        List<SkillDO> all = dao.list(TENANT, null, null, false, 0, 100);
        assertEquals(3, all.size());
        assertEquals(dao.count(TENANT, null, null, false), (long) all.size());

        // With type filtering: list and count still share the same where (is_deleted=0 AND tenant_id AND type)
        List<SkillDO> skills = dao.list(TENANT, "SKILL", null, false, 0, 100);
        assertEquals(2, skills.size());
        assertEquals(dao.count(TENANT, "SKILL", null, false), (long) skills.size());
        List<SkillDO> mcps = dao.list(TENANT, "MCP", null, false, 0, 100);
        assertEquals(1, mcps.size());
        assertEquals(dao.count(TENANT, "MCP", null, false), (long) mcps.size());
    }

    @Test
    void list_excludes_soft_deleted_rows() {
        SkillDO keep = insertSkill(TENANT, "SKILL", "keep");
        SkillDO gone = insertSkill(TENANT, "SKILL", "gone");
        assertEquals(2, dao.list(TENANT, null, null, false, 0, 20).size());

        assertEquals(1, dao.softDelete(gone.getId(), TENANT, 0, USER));

        List<SkillDO> after = dao.list(TENANT, null, null, false, 0, 20);
        assertEquals(1, after.size());
        assertEquals(keep.getId(), after.get(0).getId());
        // Soft-deleted records (already tombstone-renamed) must never appear in list results
        assertTrue(after.stream().noneMatch(s -> s.getId().equals(gone.getId())));
    }
}
