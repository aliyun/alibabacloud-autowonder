package com.aliyun.autowonder.category;

import com.aliyun.autowonder.category.dto.BatchSkillCategoryResultVO;
import com.aliyun.autowonder.category.dto.CategoryVO;
import com.aliyun.autowonder.category.dto.CreateCategoryRequest;
import com.aliyun.autowonder.category.dto.UpdateCategoryRequest;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.skill.SkillDao;
import com.aliyun.autowonder.skill.SkillDO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Drives every CategoryService branch with in-memory DAO stubs:
 * depth limit, same-level duplicate names, cyclic moves, non-empty delete refusal, cross-tenant tagging refusal, per-item batch results, etc.
 * are all pure Java decision logic, so behavior can be pinned down without a real database.
 */
class CategoryServiceTest {

    private static final long TENANT = 10002L;
    private static final long OTHER_TENANT = 10003L;
    private static final long USER = 7L;

    private final List<CategoryDO> categoryStore = new ArrayList<>();
    private final Map<Long, SkillCategoryRefDO> refByAsset = new HashMap<>();
    private final Map<Long, SkillDO> skillById = new HashMap<>();
    private long nextId = 100L;

    private CategoryDao categoryDao;
    private SkillCategoryRefDao skillCategoryRefDao;
    private SkillDao skillDao;
    private CategoryService service;

    @BeforeEach
    void setUp() {
        categoryDao = mock(CategoryDao.class);
        skillCategoryRefDao = mock(SkillCategoryRefDao.class);
        skillDao = mock(SkillDao.class);
        service = new CategoryService(categoryDao, skillCategoryRefDao, skillDao);

        when(categoryDao.listByTenant(anyLong())).thenAnswer(inv -> {
            Long tenantId = inv.getArgument(0);
            return categoryStore.stream()
                    .filter(node -> Objects.equals(node.getTenantId(), tenantId))
                    .collect(Collectors.toList());
        });
        when(categoryDao.findByIdAndTenantForUpdate(anyLong(), anyLong())).thenAnswer(inv -> {
            Long id = inv.getArgument(0);
            Long tenantId = inv.getArgument(1);
            return categoryStore.stream()
                    .filter(node -> Objects.equals(node.getId(), id) && Objects.equals(node.getTenantId(), tenantId))
                    .findFirst().orElse(null);
        });
        when(categoryDao.findSiblingByNameForUpdate(anyLong(), any(), anyString())).thenAnswer(inv -> {
            Long tenantId = inv.getArgument(0);
            Long parentId = inv.getArgument(1);
            String name = inv.getArgument(2);
            return categoryStore.stream()
                    .filter(node -> Objects.equals(node.getTenantId(), tenantId)
                            && Objects.equals(node.getParentId(), parentId)
                            && name.equals(node.getName()))
                    .findFirst().orElse(null);
        });
        when(categoryDao.listChildIdsForUpdate(anyLong(), anyLong())).thenAnswer(inv -> {
            Long tenantId = inv.getArgument(0);
            Long parentId = inv.getArgument(1);
            return categoryStore.stream()
                    .filter(node -> Objects.equals(node.getTenantId(), tenantId)
                            && parentId != null && parentId.equals(node.getParentId()))
                    .map(CategoryDO::getId)
                    .collect(Collectors.toList());
        });
        doAnswer(inv -> {
            CategoryDO node = inv.getArgument(0);
            node.setId(nextId++);
            node.setVersion(0);
            categoryStore.add(node);
            return null;
        }).when(categoryDao).insert(any(CategoryDO.class));
        when(categoryDao.update(anyLong(), anyLong(), any(), any(), any(), any(), anyLong()))
                .thenAnswer(inv -> {
                    Long id = inv.getArgument(0);
                    Long tenantId = inv.getArgument(1);
                    for (CategoryDO node : categoryStore) {
                        if (Objects.equals(node.getId(), id) && Objects.equals(node.getTenantId(), tenantId)) {
                            node.setParentId(inv.getArgument(2));
                            node.setName(inv.getArgument(3));
                            node.setDescription(inv.getArgument(4));
                            node.setModifierId(inv.getArgument(6));
                            node.setVersion(node.getVersion() + 1);
                            return 1;
                        }
                    }
                    return 0;
                });
        when(categoryDao.delete(anyLong(), anyLong())).thenAnswer(inv -> {
            Long id = inv.getArgument(0);
            Long tenantId = inv.getArgument(1);
            boolean removed = categoryStore.removeIf(
                    node -> Objects.equals(node.getId(), id) && Objects.equals(node.getTenantId(), tenantId));
            return removed ? 1 : 0;
        });

        when(skillCategoryRefDao.findByAsset(anyLong(), anyString(), anyLong()))
                .thenAnswer(inv -> refByAsset.get(inv.getArgument(2)));
        when(skillCategoryRefDao.listByAssets(anyLong(), anyString(), any())).thenAnswer(inv -> {
            List<Long> assetIds = inv.getArgument(2);
            return assetIds.stream()
                    .map(refByAsset::get)
                    .filter(Objects::nonNull)
                    .collect(Collectors.toList());
        });
        when(skillCategoryRefDao.listIdsByCategoryForUpdate(anyLong(), anyLong())).thenAnswer(inv -> {
            Long categoryId = inv.getArgument(1);
            return refByAsset.values().stream()
                    .filter(ref -> Objects.equals(ref.getCategoryId(), categoryId))
                    .map(SkillCategoryRefDO::getId)
                    .collect(Collectors.toList());
        });
        doAnswer(inv -> {
            SkillCategoryRefDO ref = new SkillCategoryRefDO();
            ref.setTenantId(inv.getArgument(0));
            ref.setAssetType(inv.getArgument(1));
            ref.setAssetId(inv.getArgument(2));
            ref.setCategoryId(inv.getArgument(3));
            ref.setModifierId(inv.getArgument(4));
            refByAsset.put(inv.getArgument(2), ref);
            return 1;
        }).when(skillCategoryRefDao).upsert(anyLong(), anyString(), anyLong(), anyLong(), anyLong());
        doAnswer(inv -> {
            refByAsset.remove((Long) inv.getArgument(2));
            return 1;
        }).when(skillCategoryRefDao).deleteByAsset(anyLong(), anyString(), anyLong());

        when(skillDao.findByIdForUpdate(anyLong())).thenAnswer(inv -> skillById.get(inv.getArgument(0)));
    }

    private CategoryDO category(long id, Long parentId, String name) {
        CategoryDO node = new CategoryDO();
        node.setId(id);
        node.setTenantId(TENANT);
        node.setParentId(parentId);
        node.setName(name);
        node.setVersion(0);
        categoryStore.add(node);
        return node;
    }

    private SkillDO skill(long id, long tenantId) {
        SkillDO skill = new SkillDO();
        skill.setId(id);
        skill.setTenantId(tenantId);
        skillById.put(id, skill);
        return skill;
    }

    private CreateCategoryRequest createRequest(String name, Long parentId, String description) {
        CreateCategoryRequest req = new CreateCategoryRequest();
        req.setName(name);
        req.setParentId(parentId);
        req.setDescription(description);
        return req;
    }

    private UpdateCategoryRequest updateRequest(String name, Long parentId, String description) {
        UpdateCategoryRequest req = new UpdateCategoryRequest();
        req.setName(name);
        req.setNamePresent(true);
        req.setParentId(parentId);
        req.setParentIdPresent(true);
        req.setDescription(description);
        req.setDescriptionPresent(true);
        return req;
    }

    @Test
    void listPreservesDaoOrderAndReturnsPaths() {
        category(20L, null, "Backend");
        category(1L, 20L, "Gateway");

        List<CategoryVO> vos = service.list(TENANT);

        assertEquals(2, vos.size());
        assertEquals("Backend", vos.get(0).getName());
        assertEquals("Backend → Gateway", vos.get(1).getPath());
        assertEquals(20L, vos.get(1).getParentId());
    }

    @Test
    void listScopesToTenant() {
        category(1L, null, "This tenant's category");
        CategoryDO other = new CategoryDO();
        other.setId(9L);
        other.setTenantId(OTHER_TENANT);
        other.setParentId(null);
        other.setName("Another tenant");
        other.setVersion(0);
        categoryStore.add(other);

        List<CategoryVO> vos = service.list(TENANT);

        assertEquals(1, vos.size());
        assertEquals("This tenant's category", vos.get(0).getName());
    }

    @Test
    void getReturnsFullPathAndNotFoundThrows() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");

        assertEquals("Coding → Frontend", service.get(2L, TENANT).getPath());

        BizException ex = assertThrows(BizException.class, () -> service.get(99L, TENANT));
        assertEquals(ErrorCode.CATEGORY_NOT_FOUND.getCode(), ex.getCode());
    }

    @Test
    void createSuccessTrimsNameAndBlankDescription() {
        CategoryVO vo = service.create(createRequest("  Database  ", null, "   "), TENANT, USER);

        assertEquals("Database", vo.getName());
        assertNull(vo.getDescription());
        assertNull(vo.getParentId());
        assertEquals("Database", vo.getPath());
        verify(categoryDao).insert(any(CategoryDO.class));
    }

    @Test
    void createSuccessUnderParent() {
        category(1L, null, "Coding");

        CategoryVO vo = service.create(createRequest("Frontend", 1L, "Page development"), TENANT, USER);

        assertEquals("Coding → Frontend", vo.getPath());
        assertEquals("Page development", vo.getDescription());
        assertEquals(1L, vo.getParentId());
    }

    @Test
    void createMissingOrBlankNameThrows() {
        BizException missing = assertThrows(BizException.class,
                () -> service.create(createRequest(null, null, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NAME_REQUIRED.getCode(), missing.getCode());

        BizException blank = assertThrows(BizException.class,
                () -> service.create(createRequest("   ", null, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NAME_REQUIRED.getCode(), blank.getCode());

        BizException nullReq = assertThrows(BizException.class,
                () -> service.create(null, TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NAME_REQUIRED.getCode(), nullReq.getCode());
        verify(categoryDao, never()).insert(any(CategoryDO.class));
    }

    @Test
    void createNameTooLongThrows() {
        String longName = "L".repeat(129);

        BizException ex = assertThrows(BizException.class,
                () -> service.create(createRequest(longName, null, null), TENANT, USER));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("128"));
    }

    @Test
    void createInvalidParentIdThrows() {
        BizException ex = assertThrows(BizException.class,
                () -> service.create(createRequest("Category", 0L, null), TENANT, USER));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("The parent category is invalid"));
    }

    @Test
    void createUnderMissingParentThrows() {
        BizException ex = assertThrows(BizException.class,
                () -> service.create(createRequest("Frontend", 99L, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NOT_FOUND.getCode(), ex.getCode());
        verify(categoryDao, never()).insert(any(CategoryDO.class));
    }

    @Test
    void createDuplicateSiblingNameThrowsButSameNameUnderOtherParentAllowed() {
        category(1L, null, "Coding");
        category(2L, null, "Testing");
        category(3L, 1L, "Frontend");

        BizException ex = assertThrows(BizException.class,
                () -> service.create(createRequest("Frontend", 1L, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_DUPLICATE_NAME.getCode(), ex.getCode());
        verify(categoryDao, never()).insert(any(CategoryDO.class));

        // Same names under different parents do not conflict
        assertNotNull(service.create(createRequest("Frontend", 2L, null), TENANT, USER));
    }

    @Test
    void createRejectsSixthLevelButAllowsFifth() {
        CategoryDO level1 = category(1L, null, "One");
        CategoryDO level2 = category(2L, level1.getId(), "Two");
        CategoryDO level3 = category(3L, level2.getId(), "Three");
        CategoryDO level4 = category(4L, level3.getId(), "Four");
        CategoryDO level5 = category(5L, level4.getId(), "Five");

        assertNotNull(service.create(createRequest("Level five OK", level4.getId(), null), TENANT, USER));

        BizException ex = assertThrows(BizException.class,
                () -> service.create(createRequest("Level six NO", level5.getId(), null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_DEPTH_EXCEEDED.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("5"));
    }

    @Test
    void updateRenamesAndReloadsPath() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");

        CategoryVO vo = service.update(2L, updateRequest("Frontend engineering", 1L, "With engineering"), TENANT, USER);

        assertEquals("Coding → Frontend engineering", vo.getPath());
        assertEquals("Frontend engineering", vo.getName());
        assertEquals("With engineering", vo.getDescription());
        verify(categoryDao).update(eq(2L), eq(TENANT), eq(1L), eq("Frontend engineering"), eq("With engineering"), eq(0), eq(USER));
    }

    @Test
    void renameToDatabaseEquivalentNameAllowsTheSameLargeId() {
        CategoryDO node = category(10000L, null, "Vue");
        // A case-insensitive database can return the same row with an equal, separately boxed id.
        CategoryDO matched = new CategoryDO();
        matched.setId(Long.valueOf("10000"));
        when(categoryDao.findSiblingByNameForUpdate(TENANT, null, "Vué")).thenReturn(matched);
        assertEquals("Vué", service.update(node.getId(), updateRequest("Vué", null, null), TENANT, USER).getName());
    }

    @Test
    void updateAbsentFieldsKeepCurrentValues() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");

        UpdateCategoryRequest req = new UpdateCategoryRequest();
        req.setDescription("Description only");
        req.setDescriptionPresent(true);

        CategoryVO vo = service.update(2L, req, TENANT, USER);

        assertEquals("Frontend", vo.getName());
        assertEquals(1L, vo.getParentId());
        assertEquals("Description only", vo.getDescription());
        verify(categoryDao).update(eq(2L), eq(TENANT), eq(1L), eq("Frontend"), eq("Description only"), eq(0), eq(USER));
    }

    @Test
    void updateNotFoundThrows() {
        BizException ex = assertThrows(BizException.class,
                () -> service.update(99L, updateRequest("x", null, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NOT_FOUND.getCode(), ex.getCode());
    }

    @Test
    void updateVersionConflictThrows() {
        category(1L, null, "Coding");
        when(categoryDao.update(anyLong(), anyLong(), any(), any(), any(), any(), anyLong()))
                .thenReturn(0);

        BizException ex = assertThrows(BizException.class,
                () -> service.update(1L, updateRequest("New name", null, null), TENANT, USER));
        assertEquals(ErrorCode.PARAM_INVALID.getCode(), ex.getCode());
        assertTrue(ex.getMessage().contains("Refresh"));
    }

    @Test
    void updateDuplicateSiblingNameThrows() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");
        category(3L, 1L, "Engineering");

        BizException ex = assertThrows(BizException.class,
                () -> service.update(3L, updateRequest("Frontend", 1L, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_DUPLICATE_NAME.getCode(), ex.getCode());
    }

    @Test
    void updateRejectsMoveToSelfOrOwnDescendant() {
        category(1L, null, "One");
        category(2L, 1L, "Two");
        category(3L, 2L, "Three");

        BizException self = assertThrows(BizException.class,
                () -> service.update(1L, updateRequest("One", 1L, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_CYCLE_MOVE.getCode(), self.getCode());

        BizException descendant = assertThrows(BizException.class,
                () -> service.update(1L, updateRequest("One", 3L, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_CYCLE_MOVE.getCode(), descendant.getCode());
        verify(categoryDao, never()).update(anyLong(), anyLong(), any(), any(), any(), any(), anyLong());
    }

    @Test
    void updateRejectsMoveThatWouldExceedDepth() {
        // Subtree A: One→Two→Three→Four→Five (height 5); subtree B: A→B→C
        category(1L, null, "One");
        category(2L, 1L, "Two");
        category(3L, 2L, "Three");
        category(4L, 3L, "Four");
        category(5L, 4L, "Five");
        category(10L, null, "A");
        category(11L, 10L, "B");
        category(12L, 11L, "C");

        BizException ex = assertThrows(BizException.class,
                () -> service.update(1L, updateRequest("One", 12L, null), TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_DEPTH_EXCEEDED.getCode(), ex.getCode());
    }

    @Test
    void updateMoveToRootAndToOtherSubtreeAllowed() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");
        category(3L, null, "Testing");

        CategoryVO toRoot = service.update(2L, updateRequest("Frontend", null, null), TENANT, USER);
        assertNull(toRoot.getParentId());
        assertEquals("Frontend", toRoot.getPath());

        CategoryVO toOther = service.update(2L, updateRequest("Frontend", 3L, null), TENANT, USER);
        assertEquals("Testing → Frontend", toOther.getPath());
    }

    @Test
    void deleteSuccessRemovesEmptyNode() {
        category(1L, null, "Coding");

        service.delete(1L, TENANT, USER);

        verify(categoryDao).delete(1L, TENANT);
        assertTrue(categoryStore.isEmpty());
    }

    @Test
    void deleteNotFoundThrows() {
        BizException ex = assertThrows(BizException.class, () -> service.delete(99L, TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NOT_FOUND.getCode(), ex.getCode());
    }

    @Test
    void deleteWithChildrenRejected() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");

        BizException ex = assertThrows(BizException.class, () -> service.delete(1L, TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_DELETE_IN_USE.getCode(), ex.getCode());
        verify(categoryDao, never()).delete(anyLong(), anyLong());
    }

    @Test
    void deleteWithSkillRefsRejected() {
        category(1L, null, "Coding");
        skill(7L, TENANT);
        service.setSkillCategory(7L, 1L, TENANT, USER);

        BizException ex = assertThrows(BizException.class, () -> service.delete(1L, TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_DELETE_IN_USE.getCode(), ex.getCode());
        verify(categoryDao, never()).delete(anyLong(), anyLong());
    }

    @Test
    void setSkillCategoryTagsAndReturnsCategoryId() {
        category(1L, null, "Coding");
        skill(7L, TENANT);

        Long result = service.setSkillCategory(7L, 1L, TENANT, USER);

        assertEquals(1L, result);
        assertEquals(1L, refByAsset.get(7L).getCategoryId());
        verify(skillCategoryRefDao).upsert(TENANT, "SKILL", 7L, 1L, USER);
    }

    @Test
    void setSkillCategoryNullClearsExistingRef() {
        category(1L, null, "Coding");
        skill(7L, TENANT);
        service.setSkillCategory(7L, 1L, TENANT, USER);

        Long result = service.setSkillCategory(7L, null, TENANT, USER);

        assertNull(result);
        assertNull(refByAsset.get(7L));
        verify(skillCategoryRefDao).deleteByAsset(TENANT, "SKILL", 7L);
    }

    @Test
    void setSkillCategoryMissingOrCrossTenantSkillThrows() {
        category(1L, null, "Coding");
        skill(8L, OTHER_TENANT);

        BizException missing = assertThrows(BizException.class,
                () -> service.setSkillCategory(99L, 1L, TENANT, USER));
        assertEquals(ErrorCode.SKILL_NOT_FOUND.getCode(), missing.getCode());

        BizException crossTenant = assertThrows(BizException.class,
                () -> service.setSkillCategory(8L, 1L, TENANT, USER));
        assertEquals(ErrorCode.SKILL_NOT_FOUND.getCode(), crossTenant.getCode());
        verify(skillCategoryRefDao, never()).upsert(anyLong(), anyString(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void setSkillCategoryMissingCategoryThrowsWithoutWrite() {
        skill(7L, TENANT);

        BizException ex = assertThrows(BizException.class,
                () -> service.setSkillCategory(7L, 99L, TENANT, USER));
        assertEquals(ErrorCode.CATEGORY_NOT_FOUND.getCode(), ex.getCode());
        verify(skillCategoryRefDao, never()).upsert(anyLong(), anyString(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void setSkillCategoryReTagSameCategoryIsIdempotentUpsert() {
        category(1L, null, "Coding");
        skill(7L, TENANT);
        service.setSkillCategory(7L, 1L, TENANT, USER);

        Long result = service.setSkillCategory(7L, 1L, TENANT, USER);

        assertEquals(1L, result);
        verify(skillCategoryRefDao, times(2)).upsert(TENANT, "SKILL", 7L, 1L, USER);
    }

    @Test
    void batchSetSkillCategoryReturnsPerItemResults() {
        category(1L, null, "Coding");
        skill(7L, TENANT);
        skill(9L, TENANT);

        List<BatchSkillCategoryResultVO> results =
                service.batchSetSkillCategory(List.of(7L, 8L, 9L), 1L, TENANT, USER);

        assertEquals(3, results.size());
        assertTrue(results.get(0).isSuccess());
        assertEquals("Category assigned", results.get(0).getMessage());
        assertFalse(results.get(1).isSuccess());
        assertNotNull(results.get(1).getMessage());
        assertTrue(results.get(2).isSuccess());
        verify(skillCategoryRefDao, times(2)).upsert(anyLong(), anyString(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void batchSetSkillCategoryDeduplicatesAndClears() {
        category(1L, null, "Coding");
        skill(7L, TENANT);
        skill(9L, TENANT);
        service.setSkillCategory(7L, 1L, TENANT, USER);
        service.setSkillCategory(9L, 1L, TENANT, USER);

        List<BatchSkillCategoryResultVO> results =
                service.batchSetSkillCategory(List.of(7L, 7L, 9L), null, TENANT, USER);

        assertEquals(2, results.size());
        assertTrue(results.get(0).isSuccess());
        assertEquals("Category assignment removed", results.get(0).getMessage());
        verify(skillCategoryRefDao).deleteByAsset(TENANT, "SKILL", 7L);
        verify(skillCategoryRefDao).deleteByAsset(TENANT, "SKILL", 9L);
    }

    @Test
    void batchSetSkillCategoryNullSkillIdsReturnsEmpty() {
        assertTrue(service.batchSetSkillCategory(null, 1L, TENANT, USER).isEmpty());
    }

    @Test
    void mapCategoryIdsByAssetsReturnsOnlyTaggedAssets() {
        category(1L, null, "Coding");
        skill(7L, TENANT);
        skill(9L, TENANT);
        skill(11L, TENANT);
        service.setSkillCategory(7L, 1L, TENANT, USER);
        service.setSkillCategory(11L, 1L, TENANT, USER);

        Map<Long, Long> mapping = service.mapCategoryIdsByAssets(TENANT, List.of(7L, 9L, 11L));

        assertEquals(2, mapping.size());
        assertEquals(1L, mapping.get(7L));
        assertEquals(1L, mapping.get(11L));
        assertNull(mapping.get(9L));

        assertTrue(service.mapCategoryIdsByAssets(TENANT, List.of()).isEmpty());
    }

    @Test
    void mapCategoryPathsCoversWholeTree() {
        category(1L, null, "Coding");
        category(2L, 1L, "Frontend");

        Map<Long, String> paths = service.mapCategoryPaths(TENANT);

        assertEquals("Coding", paths.get(1L));
        assertEquals("Coding → Frontend", paths.get(2L));
    }

    @Test
    void categoryAndDescendantIdsIncludesWholeSubtree() {
        category(1L, null, "One");
        category(2L, 1L, "Two");
        category(3L, 2L, "Three");
        category(4L, 1L, "Four");

        List<Long> ids = service.categoryAndDescendantIds(TENANT, 1L);

        assertEquals(List.of(1L, 2L, 3L, 4L), ids.stream().sorted().collect(Collectors.toList()));

        BizException ex = assertThrows(BizException.class,
                () -> service.categoryAndDescendantIds(TENANT, 99L));
        assertEquals(ErrorCode.CATEGORY_NOT_FOUND.getCode(), ex.getCode());
    }

    private static java.util.Set<String> fieldNames(com.fasterxml.jackson.databind.JsonNode node) {
        var fields = new java.util.HashSet<String>(); node.fieldNames().forEachRemaining(fields::add); return fields;
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({
        "name,Category names cannot exceed 128 characters,Category names cannot exceed 128 characters,10001,400",
        "parent,The parent category is invalid,The parent category is invalid,10001,400",
        "missing,The parent category does not exist,The parent category does not exist,34001,200",
        "depth,Category depth cannot exceed 5 levels,Category depth cannot exceed 5 levels,34006,200",
        "move,Category depth after moving cannot exceed 5 levels,Category depth after moving cannot exceed 5 levels,34006,200",
        "conflict,The category has changed. Refresh and try again,The category has changed. Refresh and try again,10001,400",
        "children,This category contains subcategories. Move them before deleting it,This category contains subcategories. Move them before deleting it,34004,200",
        "refs,This category is still referenced by Skills. Move or remove their category assignments first,This category is still referenced by Skills. Move or remove their category assignments first,34004,200"
    })
    void ownedCategoryReasonsKeepRawDiagnosticsAndRenderBothLanguages(String branch, String raw, String en,
            String code, int status) {
        category(1L, null, "<b>Category</b>");
        Runnable action;
        switch (branch) {
            case "name" -> action = () -> service.create(createRequest("L".repeat(129), null, null), TENANT, USER);
            case "parent" -> action = () -> service.create(createRequest("raw", 0L, null), TENANT, USER);
            case "missing" -> action = () -> service.create(createRequest("raw", 99L, null), TENANT, USER);
            case "depth" -> {
                for (long id=2; id<=5; id++) category(id, id-1, "raw");
                action = () -> service.create(createRequest("raw", 5L, null), TENANT, USER);
            }
            case "move" -> {
                for (long id=2; id<=5; id++) category(id, id-1, "raw");
                category(10L, null, "raw");
                action = () -> service.update(1L, updateRequest("raw", 10L, null), TENANT, USER);
            }
            case "conflict" -> {
                when(categoryDao.update(anyLong(), anyLong(), any(), any(), any(), any(), anyLong())).thenReturn(0);
                action = () -> service.update(1L, updateRequest("raw", null, null), TENANT, USER);
            }
            case "children" -> {
                category(2L, 1L, "raw"); action = () -> service.delete(1L, TENANT, USER);
            }
            case "refs" -> {
                skill(7L, TENANT); service.setSkillCategory(7L, 1L, TENANT, USER);
                action = () -> service.delete(1L, TENANT, USER);
            }
            default -> throw new AssertionError(branch);
        }
        var ex = assertThrows(BizException.class, action::run);
        assertEquals(raw, ex.getMessage()); assertEquals(raw, ex.getLocalizedMessage());
        assertEquals(code, ex.getCode()); assertEquals(BizException.class, ex.getClass()); assertNull(ex.getCause());
        try {
            for (var locale : List.of(java.util.Locale.CHINA, java.util.Locale.US)) {
                org.springframework.context.i18n.LocaleContextHolder.setLocale(locale);
                var response = new com.aliyun.autowonder.common.web.GlobalExceptionHandler().handleBiz(ex);
                assertEquals(status, response.getStatusCodeValue()); assertEquals(code, response.getBody().getCode());
                assertEquals(locale.equals(java.util.Locale.US) ? en : raw, response.getBody().getMessage());
            }
        } finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"zh", "en"})
    void batchCurrentRestResultsRenderOwnedMessagesAndPreserveRawCatchIntent(String language) throws Exception {
        var locale = language.equals("en") ? java.util.Locale.US : java.util.Locale.CHINA;
        var cause = new IllegalStateException("external cause <b>{0}</b>");
        var raw = new BizException(ErrorCode.SKILL_NOT_FOUND, "Skill not found");
        var unknown = BizException.keyed(ErrorCode.SKILL_NOT_FOUND,"unknown.task23c",new Object[]{"raw"},"<b>External</b>{0}",cause);
        var custom = BizException.keyed(ErrorCode.PARAM_INVALID,"skill.category_id_required",new Object[]{},"The categoryId parameter is required",cause);
        when(skillDao.findByIdForUpdate(8L)).thenThrow(raw);
        when(skillDao.findByIdForUpdate(9L)).thenThrow(unknown);
        when(skillDao.findByIdForUpdate(10L)).thenThrow(custom);
        skill(7L,TENANT); category(1L,null,"Category assigned");
        com.aliyun.autowonder.context.AutoWonderContext.get().setCurrentWorkspaceId(TENANT);
        com.aliyun.autowonder.context.AutoWonderContext.get().setUserId(USER);
        org.springframework.context.i18n.LocaleContextHolder.setLocale(locale);
        try {
            var controller = new com.aliyun.autowonder.skill.SkillController(null,null,null,service);
            var response = controller.batchSetCategory(new com.fasterxml.jackson.databind.ObjectMapper().readTree(
                    "{\"skillIds\":[7,8,9,10,11,7],\"categoryId\":1}"));
            assertTrue(response.isSuccess()); assertEquals("0",response.getCode());
            var items=response.getData(); assertEquals(List.of(7L,8L,9L,10L,11L),items.stream().map(BatchSkillCategoryResultVO::getSkillId).toList());
            assertEquals(List.of(true,false,false,false,false),items.stream().map(BatchSkillCategoryResultVO::isSuccess).toList());
            assertEquals("Skill not found",items.get(1).getMessage()); assertEquals("<b>External</b>{0}",items.get(2).getMessage());
            assertEquals(cause,unknown.getCause()); assertEquals(cause,custom.getCause()); assertEquals("The categoryId parameter is required",custom.getMessage());
            assertEquals("The categoryId parameter is required",items.get(3).getMessage());
            assertEquals("Skill not found",items.get(4).getMessage());
            assertEquals("Category assigned",items.get(0).getMessage());
            assertEquals("Category assignment removed",
                    service.batchSetSkillCategory(List.of(7L),null,TENANT,USER).get(0).getMessage());
            var json=new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(items.get(0));
            assertEquals(java.util.Set.of("skillId","success","message"),fieldNames(json));
        } finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); com.aliyun.autowonder.context.AutoWonderContext.destroy(); }
    }


    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans={true,false})
    void freshBatchSuccessLabelsUseEnglishWithoutChangingAssignments(boolean clear) {
        skill(7L,TENANT); category(1L,null,"Category assigned");
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.US);
        try {
            var item=service.batchSetSkillCategory(List.of(7L),clear?null:1L,TENANT,USER).get(0);
            assertEquals(7L,item.getSkillId());assertTrue(item.isSuccess());
            assertEquals(clear?"Category assignment removed":"Category assigned",item.getMessage());
        } finally {org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext();}
    }
}
