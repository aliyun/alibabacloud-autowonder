package com.aliyun.autowonder.category;

import com.aliyun.autowonder.skill.SkillDao;
import com.aliyun.autowonder.skill.SkillDO;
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
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * H2-based category DAO regression tests executing the real SQL from production CategoryDao.xml / SkillCategoryRefDao.xml /
 * SkillDao.xml, pinning down:
 * 1) uk_tenant_parent_name does not deduplicate NULL parents (top-level same names are serialized by app-level locking reads);
 * 2) uk_tenant_asset converges to one row per asset; upsert is idempotent and can replace the primary category;
 * 3) skill list category / uncategorized filters apply only within the tenant and ignore tombstone associations.
 */
class CategoryDaoTest {

    static final long TENANT = 10002L;
    static final long USER = 7L;
    static final String JDBC_URL = "jdbc:h2:mem:category_dao_test;MODE=MySQL;DB_CLOSE_DELAY=-1";

    static CategoryDao categoryDao;
    static SkillCategoryRefDao refDao;
    static SkillDao skillDao;

    @BeforeAll
    static void initDb() throws Exception {
        try (InputStream in = Resources.getResourceAsStream("mybatis-category-test-config.xml")) {
            SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(in);
            SqlSessionTemplate template = new SqlSessionTemplate(factory);
            categoryDao = template.getMapper(CategoryDao.class);
            refDao = template.getMapper(SkillCategoryRefDao.class);
            skillDao = template.getMapper(SkillDao.class);
        }
        execScript("skill-schema-h2.sql");
        execScript("category-schema-h2.sql");
    }

    @BeforeEach
    void cleanTables() throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute("DELETE FROM asset_category_ref");
            st.execute("DELETE FROM asset_category");
            st.execute("DELETE FROM skill");
            st.execute("ALTER TABLE asset_category ALTER COLUMN id RESTART WITH 10000");
            st.execute("ALTER TABLE asset_category_ref ALTER COLUMN id RESTART WITH 20000");
            st.execute("ALTER TABLE skill ALTER COLUMN id RESTART WITH 30000");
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

    private void exec(String sql) throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement()) {
            st.execute(sql);
        }
    }

    private long rawCount(String sql) throws Exception {
        try (Connection c = DriverManager.getConnection(JDBC_URL, "sa", "");
             Statement st = c.createStatement();
             ResultSet rs = st.executeQuery(sql)) {
            assertTrue(rs.next());
            return rs.getLong(1);
        }
    }

    private CategoryDO insertCategory(Long parentId, String name) {
        return insertCategory(TENANT, parentId, name);
    }

    private CategoryDO insertCategory(long tenantId, Long parentId, String name) {
        CategoryDO node = new CategoryDO();
        node.setTenantId(tenantId);
        node.setParentId(parentId);
        node.setName(name);
        node.setCreatorId(USER);
        categoryDao.insert(node);
        return node;
    }

    private SkillDO insertSkill(String type, String name) {
        SkillDO skill = new SkillDO();
        skill.setTenantId(TENANT);
        skill.setType(type);
        skill.setName(name);
        skill.setInstallSpec("\"npx\"");
        skill.setSourceType("INSTALL_SPEC");
        skill.setCreatorId(USER);
        skill.setVersion(0);
        skillDao.insert(skill);
        return skill;
    }

    @Test
    void insertGeneratesIdAndRoundTripsThroughLockedRead() {
        CategoryDO node = insertCategory(null, "Coding");

        assertNotNull(node.getId());
        CategoryDO loaded = categoryDao.findByIdAndTenantForUpdate(node.getId(), TENANT);
        assertEquals("Coding", loaded.getName());
        assertNull(loaded.getParentId());
        assertEquals(0, loaded.getVersion());
    }

    @Test
    void findByIdScopesToTenantAndExcludesSoftDeletedRows() throws Exception {
        CategoryDO node = insertCategory(null, "Coding");

        assertNull(categoryDao.findByIdAndTenantForUpdate(node.getId(), 999L));
        assertNull(categoryDao.findByIdAndTenant(node.getId(), 999L));

        exec("UPDATE asset_category SET is_deleted = 1 WHERE id = " + node.getId());
        assertNull(categoryDao.findByIdAndTenantForUpdate(node.getId(), TENANT));
        assertNull(categoryDao.findByIdAndTenant(node.getId(), TENANT));
    }

    @Test
    void listByTenantScopesToTenantAndOrdersByNameThenId() {
        insertCategory(null, "b");
        CategoryDO first = insertCategory(null, "a");
        CategoryDO second = insertCategory(null, "a");
        insertCategory(null, "c");
        insertCategory(999L, null, "Another tenant");

        List<CategoryDO> rows = categoryDao.listByTenant(TENANT);

        assertEquals(4, rows.size());
        assertEquals(first.getId(), rows.get(0).getId());
        assertEquals(second.getId(), rows.get(1).getId());
        assertEquals("b", rows.get(2).getName());
        assertEquals("c", rows.get(3).getName());
    }

    @Test
    void findSiblingByNameDistinguishesNullParentFromExplicitParent() {
        CategoryDO root = insertCategory(null, "Frontend");
        CategoryDO child = insertCategory(root.getId(), "Frontend");

        assertEquals(root.getId(), categoryDao.findSiblingByNameForUpdate(TENANT, null, "Frontend").getId());
        assertEquals(child.getId(),
                categoryDao.findSiblingByNameForUpdate(TENANT, root.getId(), "Frontend").getId());
        assertNull(categoryDao.findSiblingByNameForUpdate(TENANT, null, "Nonexistent"));
        assertNull(categoryDao.findSiblingByNameForUpdate(999L, null, "Frontend"));
    }

    @Test
    void uniqueKeyRejectsDuplicateSiblingUnderSameExplicitParent() {
        CategoryDO parent = insertCategory(null, "Coding");
        insertCategory(parent.getId(), "Frontend");

        assertThrows(DataIntegrityViolationException.class,
                () -> insertCategory(parent.getId(), "Frontend"));
    }

    @Test
    void topLevelDuplicateNamesRelyOnAppLevelGuardBecauseUkSkipsNullParent() {
        // MySQL unique keys do not deduplicate NULL parent_id: top-level same names can coexist at the DB layer,
        // so duplicate checks must rely on findSiblingByNameForUpdate's locking read + write-transaction serialization
        insertCategory(null, "Top level");
        insertCategory(null, "Top level");

        assertEquals(2, categoryDao.listByTenant(TENANT).size());
        assertNotNull(categoryDao.findSiblingByNameForUpdate(TENANT, null, "Top level"));
    }

    @Test
    void countChildrenCountsOnlyLiveChildrenOfSameParentInTenant() throws Exception {
        CategoryDO parent = insertCategory(null, "Coding");
        CategoryDO other = insertCategory(null, "Testing");
        insertCategory(parent.getId(), "Frontend");
        insertCategory(parent.getId(), "Engineering");
        insertCategory(other.getId(), "Frontend");
        insertCategory(999L, parent.getId(), "Cross-tenant");
        CategoryDO deleted = insertCategory(parent.getId(), "Deprecated");
        exec("UPDATE asset_category SET is_deleted = 1 WHERE id = " + deleted.getId());

        assertEquals(2, categoryDao.listChildIdsForUpdate(TENANT, parent.getId()).size());
    }

    @Test
    void updateBumpsVersionAndRejectsStaleVersion() {
        CategoryDO node = insertCategory(null, "Coding");

        assertEquals(1, categoryDao.update(node.getId(), TENANT, null, "R&D", "Description", 0, USER));

        CategoryDO reloaded = categoryDao.findByIdAndTenantForUpdate(node.getId(), TENANT);
        assertEquals("R&D", reloaded.getName());
        assertEquals("Description", reloaded.getDescription());
        assertEquals(1, reloaded.getVersion());

        // Updating again with the old version: 0 rows affected, content unchanged
        assertEquals(0, categoryDao.update(node.getId(), TENANT, null, "Old", null, 0, USER));
        assertEquals("R&D", categoryDao.findByIdAndTenantForUpdate(node.getId(), TENANT).getName());
    }

    @Test
    void deleteIsPhysicalAndFreesTheNameSlotImmediately() {
        CategoryDO parent = insertCategory(null, "Coding");
        CategoryDO child = insertCategory(parent.getId(), "Frontend");

        assertEquals(1, categoryDao.delete(child.getId(), TENANT));
        assertNull(categoryDao.findByIdAndTenantForUpdate(child.getId(), TENANT));

        // Physically deleting an empty node leaves no tombstone; the same-name slot is immediately reusable
        CategoryDO revived = insertCategory(parent.getId(), "Frontend");
        assertNotEquals(child.getId(), revived.getId());
    }

    @Test
    void upsertInsertsReplacesAndIsIdempotentPerUniqueAssetRow() {
        SkillDO skill = insertSkill("SKILL", "s");
        CategoryDO cat1 = insertCategory(null, "One");
        CategoryDO cat2 = insertCategory(null, "Two");

        assertEquals(1, refDao.upsert(TENANT, "SKILL", skill.getId(), cat1.getId(), USER));
        // Setting the same category again hits uk_tenant_asset's UPDATE branch; H2 and MySQL differ in affected-row semantics
        // (MySQL counts an update as 2 rows), so assert observable invariants rather than the returned row count
        refDao.upsert(TENANT, "SKILL", skill.getId(), cat1.getId(), USER);
        assertEquals(cat1.getId(), refDao.findByAsset(TENANT, "SKILL", skill.getId()).getCategoryId());
        assertEquals(1L, rawCountByAsset(skill.getId()));

        // Replace the primary category: the same asset still has only one association row
        refDao.upsert(TENANT, "SKILL", skill.getId(), cat2.getId(), USER);
        assertEquals(cat2.getId(), refDao.findByAsset(TENANT, "SKILL", skill.getId()).getCategoryId());
        assertTrue(refDao.listIdsByCategoryForUpdate(TENANT, cat1.getId()).isEmpty());
        assertEquals(1, refDao.listIdsByCategoryForUpdate(TENANT, cat2.getId()).size());
        assertEquals(1L, rawCountByAsset(skill.getId()));
    }

    private long rawCountByAsset(long assetId) {
        try {
            return rawCount("SELECT COUNT(*) FROM asset_category_ref WHERE asset_id = " + assetId);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    void findByAssetFiltersTenantAndAssetType() {
        SkillDO skill = insertSkill("SKILL", "s");
        CategoryDO cat = insertCategory(null, "One");
        refDao.upsert(TENANT, "SKILL", skill.getId(), cat.getId(), USER);
        refDao.upsert(TENANT, "MCP", skill.getId(), cat.getId(), USER);

        assertNotNull(refDao.findByAsset(TENANT, "SKILL", skill.getId()));
        assertNotNull(refDao.findByAsset(TENANT, "MCP", skill.getId()));
        assertNull(refDao.findByAsset(999L, "SKILL", skill.getId()));
    }

    @Test
    void listByAssetsReturnsOnlyRequestedLiveAssets() {
        CategoryDO cat = insertCategory(null, "One");
        SkillDO s1 = insertSkill("SKILL", "s1");
        SkillDO s2 = insertSkill("SKILL", "s2");
        SkillDO s3 = insertSkill("SKILL", "s3");
        refDao.upsert(TENANT, "SKILL", s1.getId(), cat.getId(), USER);
        refDao.upsert(TENANT, "SKILL", s3.getId(), cat.getId(), USER);

        List<SkillCategoryRefDO> refs = refDao.listByAssets(TENANT, "SKILL",
                List.of(s1.getId(), s2.getId(), s3.getId()));

        assertEquals(2, refs.size());
        assertTrue(refs.stream().allMatch(ref -> cat.getId().equals(ref.getCategoryId())));
        // An empty list must return an empty result, not the whole table
        assertTrue(refDao.listByAssets(TENANT, "SKILL", List.of()).isEmpty());
    }

    @Test
    void deleteByAssetRemovesTagAndRetagReinserts() {
        SkillDO skill = insertSkill("SKILL", "s");
        CategoryDO cat = insertCategory(null, "One");
        refDao.upsert(TENANT, "SKILL", skill.getId(), cat.getId(), USER);

        // Cross-tenant deletes do not affect each other
        assertEquals(0, refDao.deleteByAsset(999L, "SKILL", skill.getId()));
        assertNotNull(refDao.findByAsset(TENANT, "SKILL", skill.getId()));

        assertEquals(1, refDao.deleteByAsset(TENANT, "SKILL", skill.getId()));
        assertNull(refDao.findByAsset(TENANT, "SKILL", skill.getId()));
        assertTrue(refDao.listIdsByCategoryForUpdate(TENANT, cat.getId()).isEmpty());

        // Untagging is a physical delete; retagging inserts again
        refDao.upsert(TENANT, "SKILL", skill.getId(), cat.getId(), USER);
        assertEquals(cat.getId(), refDao.findByAsset(TENANT, "SKILL", skill.getId()).getCategoryId());
    }

    @Test
    void countByCategoryScopesToTenant() {
        CategoryDO cat = insertCategory(null, "One");
        SkillDO mine = insertSkill("SKILL", "mine");
        SkillDO otherTenant = insertSkill("SKILL", "other");
        refDao.upsert(TENANT, "SKILL", mine.getId(), cat.getId(), USER);
        refDao.upsert(999L, "SKILL", otherTenant.getId(), cat.getId(), USER);

        assertEquals(1, refDao.listIdsByCategoryForUpdate(TENANT, cat.getId()).size());
    }

    @Test
    void skillListFiltersByCategoryIdsThroughRealSql() {
        CategoryDO cat = insertCategory(null, "Coding");
        SkillDO tagged1 = insertSkill("SKILL", "t1");
        SkillDO tagged2 = insertSkill("MCP", "t2");
        SkillDO untagged = insertSkill("SKILL", "u");
        refDao.upsert(TENANT, "SKILL", tagged1.getId(), cat.getId(), USER);
        refDao.upsert(TENANT, "SKILL", tagged2.getId(), cat.getId(), USER);

        List<SkillDO> rows = skillDao.list(TENANT, null, List.of(cat.getId()), false, 0, 20);
        assertEquals(2, rows.size());
        assertTrue(rows.stream().noneMatch(s -> s.getId().equals(untagged.getId())));

        // Category filter stacked with type filter: tagged MCP skills are not counted under the SKILL type
        assertEquals(1L, skillDao.count(TENANT, "SKILL", List.of(cat.getId()), false));
        assertEquals(1, skillDao.list(TENANT, "SKILL", List.of(cat.getId()), false, 0, 20).size());

        // Category-set filtering (multiple ids after expanding child categories) works as well
        CategoryDO cat2 = insertCategory(null, "Testing");
        List<SkillDO> both = skillDao.list(TENANT, null, List.of(cat.getId(), cat2.getId()), false, 0, 20);
        assertEquals(2, both.size());
    }

    @Test
    void skillListUncategorizedReturnsOnlyUntaggedRows() {
        CategoryDO cat = insertCategory(null, "Coding");
        SkillDO tagged = insertSkill("SKILL", "t1");
        SkillDO untagged = insertSkill("SKILL", "u");
        refDao.upsert(TENANT, "SKILL", tagged.getId(), cat.getId(), USER);

        List<SkillDO> rows = skillDao.list(TENANT, null, null, true, 0, 20);

        assertEquals(1, rows.size());
        assertEquals(untagged.getId(), rows.get(0).getId());
        assertEquals(1L, skillDao.count(TENANT, null, null, true));
    }

    @Test
    void skillListWithoutCategoryFiltersKeepsLegacyBehavior() {
        CategoryDO cat = insertCategory(null, "Coding");
        SkillDO tagged = insertSkill("SKILL", "t1");
        SkillDO untagged = insertSkill("SKILL", "u");
        refDao.upsert(TENANT, "SKILL", tagged.getId(), cat.getId(), USER);

        assertEquals(2, skillDao.list(TENANT, null, null, false, 0, 20).size());
        assertEquals(2L, skillDao.count(TENANT, null, null, false));
    }

    @Test
    void softDeletedRefsAreIgnoredByCategoryFilters() throws Exception {
        CategoryDO cat = insertCategory(null, "Coding");
        SkillDO tagged = insertSkill("SKILL", "t1");
        refDao.upsert(TENANT, "SKILL", tagged.getId(), cat.getId(), USER);
        exec("UPDATE asset_category_ref SET is_deleted = 1 WHERE asset_id = " + tagged.getId());

        // Tombstone associations do not match the category filter
        assertTrue(skillDao.list(TENANT, null, List.of(cat.getId()), false, 0, 20).isEmpty());
        assertEquals(0L, skillDao.count(TENANT, null, List.of(cat.getId()), false));
        assertTrue(refDao.listIdsByCategoryForUpdate(TENANT, cat.getId()).isEmpty());
        // Nor is the skill counted as "categorized": the uncategorized filter must find it again
        assertEquals(1, skillDao.list(TENANT, null, null, true, 0, 20).size());
    }
}
