package com.aliyun.autowonder.category;

import com.aliyun.autowonder.audit.AuditLogRecord;
import com.aliyun.autowonder.audit.AuditLogService;
import com.aliyun.autowonder.category.dto.BatchSkillCategoryResultVO;
import com.aliyun.autowonder.category.dto.CategoryVO;
import com.aliyun.autowonder.category.dto.CreateCategoryRequest;
import com.aliyun.autowonder.category.dto.UpdateCategoryRequest;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.skill.SkillDao;
import com.aliyun.autowonder.skill.SkillDO;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Service
public class CategoryService {

    /** The prototype suggested at most 5 levels; the production implementation keeps that limit. */
    static final int MAX_CATEGORY_DEPTH = 5;
    static final String ASSET_TYPE_SKILL = "SKILL";
    private static final String PATH_SEPARATOR = " → ";

    private final CategoryDao categoryDao;
    private final SkillCategoryRefDao skillCategoryRefDao;
    private final SkillDao skillDao;
    private final AuditLogService auditLogService;

    public CategoryService(CategoryDao categoryDao, SkillCategoryRefDao skillCategoryRefDao,
                           SkillDao skillDao) {
        this(categoryDao, skillCategoryRefDao, skillDao, null);
    }

    @Autowired
    public CategoryService(CategoryDao categoryDao, SkillCategoryRefDao skillCategoryRefDao,
                           SkillDao skillDao, AuditLogService auditLogService) {
        this.categoryDao = categoryDao;
        this.skillCategoryRefDao = skillCategoryRefDao;
        this.skillDao = skillDao;
        this.auditLogService = auditLogService;
    }

    public List<CategoryVO> list(long tenantId) {
        return toVOs(loadTree(tenantId));
    }

    public CategoryVO get(long id, long tenantId) {
        Map<Long, CategoryDO> tree = loadTree(tenantId);
        CategoryDO node = tree.get(id);
        if (node == null) {
            throw new BizException(ErrorCode.CATEGORY_NOT_FOUND);
        }
        return toVO(node, tree);
    }

    @Transactional
    public CategoryVO create(CreateCategoryRequest req, long tenantId, long userId) {
        String name = requireName(req == null ? null : req.getName());
        Long parentId = requireParent(req == null ? null : req.getParentId());
        if (parentId != null) {
            int parentDepth = lockAncestorChain(-1L, parentId, tenantId);
            if (parentDepth + 1 > MAX_CATEGORY_DEPTH) {
                throw BizException.keyed(ErrorCode.CATEGORY_DEPTH_EXCEEDED, "category.depth_exceeded", new Object[]{MAX_CATEGORY_DEPTH}, "Category depth cannot exceed " + MAX_CATEGORY_DEPTH + " levels");
            }
        }
        requireSiblingNameAvailable(tenantId, parentId, name, null);
        CategoryDO node = new CategoryDO();
        node.setTenantId(tenantId);
        node.setParentId(parentId);
        node.setName(name);
        node.setDescription(trimToNull(req == null ? null : req.getDescription()));
        node.setCreatorId(userId);
        categoryDao.insert(node);
        return get(node.getId(), tenantId);
    }

    @Transactional
    public CategoryVO update(long id, UpdateCategoryRequest req, long tenantId, long userId) {
        CategoryDO current = categoryDao.findByIdAndTenantForUpdate(id, tenantId);
        if (current == null) {
            throw new BizException(ErrorCode.CATEGORY_NOT_FOUND);
        }
        String name = current.getName();
        if (req != null && req.isNamePresent()) {
            name = requireName(req.getName());
        }
        Long parentId = current.getParentId();
        if (req != null && req.isParentIdPresent()
                && !Objects.equals(req.getParentId(), current.getParentId())) {
            parentId = requireParent(req.getParentId());
            requireMoveAllowed(id, parentId, tenantId);
        }
        if (!Objects.equals(normalizeName(name), normalizeName(current.getName()))
                || !Objects.equals(parentId, current.getParentId())) {
            requireSiblingNameAvailable(tenantId, parentId, name, id);
        }
        String description = current.getDescription();
        if (req != null && req.isDescriptionPresent()) {
            description = trimToNull(req.getDescription());
        }
        int rows = categoryDao.update(id, tenantId, parentId, name, description,
                current.getVersion(), userId);
        if (rows == 0) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "category.changed", new Object[0], "The category has changed. Refresh and try again");
        }
        return get(id, tenantId);
    }

    @Transactional
    public void delete(long id, long tenantId, long userId) {
        CategoryDO node = categoryDao.findByIdAndTenantForUpdate(id, tenantId);
        if (node == null) {
            throw new BizException(ErrorCode.CATEGORY_NOT_FOUND);
        }
        // Reference/subcategory checks use locking reads: row/range locks exclude concurrent assignment upserts
        // and concurrent subcategory creation, so no concurrently committed reference is missed (as a snapshot
        // read could), and no stale parent_id / asset_category_ref remains after deletion
        if (!categoryDao.listChildIdsForUpdate(tenantId, id).isEmpty()) {
            throw BizException.keyed(ErrorCode.CATEGORY_DELETE_IN_USE, "category.children_in_use", new Object[0], "This category contains subcategories. Move them before deleting it");
        }
        if (!skillCategoryRefDao.listIdsByCategoryForUpdate(tenantId, id).isEmpty()) {
            throw BizException.keyed(ErrorCode.CATEGORY_DELETE_IN_USE, "category.skills_in_use", new Object[0], "This category is still referenced by Skills. Move or remove their category assignments first");
        }
        Map<Long, CategoryDO> tree = loadTree(tenantId);
        // Empty nodes are physically deleted without tombstones, so the name can be reused immediately
        categoryDao.delete(id, tenantId);
        audit(tenantId, userId, "category.delete", id, "path", pathOf(node, tree));
    }

    /**
     * Sets or replaces a skill's primary category; a null categoryId removes the assignment.
     * Omission and explicit removal must be distinguished, so whether categoryId was provided
     * is validated by the caller (REST/MCP parameter layer).
     */
    @Transactional
    public Long setSkillCategory(long skillId, Long categoryId, long tenantId, long userId) {
        return doSetSkillCategory(skillId, categoryId, tenantId, userId);
    }

    @Transactional
    public List<BatchSkillCategoryResultVO> batchSetSkillCategory(List<Long> skillIds, Long categoryId,
                                                                  long tenantId, long userId) {
        List<BatchSkillCategoryResultVO> results = new ArrayList<>();
        Set<Long> distinct = new LinkedHashSet<>(skillIds == null ? List.of() : skillIds);
        for (Long skillId : distinct) {
            BatchSkillCategoryResultVO item = new BatchSkillCategoryResultVO();
            item.setSkillId(skillId);
            try {
                doSetSkillCategory(skillId, categoryId, tenantId, userId);
                item.setSuccess(true);
                item.setMessage(categoryId == null
                        ? SystemMessages.render("category.assignment_removed", null, "Category assignment removed")
                        : SystemMessages.render("category.assignment_set", null, "Category assigned"));
            } catch (BizException e) {
                item.setSuccess(false);
                item.setMessage(SystemMessages.render(e.getMessageKey(), e.getMessageArgs(), e.getMessage()));
            }
            results.add(item);
        }
        return results;
    }

    /**
     * Assignment core: lock the category row before writing the reference, serializing concurrent delete vs. assign —
     * if delete gets the row lock first, assignment re-reads and reports the category as missing; if assignment gets
     * it first, delete's reference check sees the new reference and refuses to delete.
     */
    private Long doSetSkillCategory(long skillId, Long categoryId, long tenantId, long userId) {
        SkillDO skill = skillDao.findByIdForUpdate(skillId);
        if (skill == null || skill.getTenantId() == null || skill.getTenantId() != tenantId) {
            throw new BizException(ErrorCode.SKILL_NOT_FOUND);
        }
        SkillCategoryRefDO before = skillCategoryRefDao.findByAsset(tenantId, ASSET_TYPE_SKILL, skillId);
        if (categoryId == null) {
            skillCategoryRefDao.deleteByAsset(tenantId, ASSET_TYPE_SKILL, skillId);
        } else {
            if (categoryDao.findByIdAndTenantForUpdate(categoryId, tenantId) == null) {
                throw new BizException(ErrorCode.CATEGORY_NOT_FOUND);
            }
            // The upsert converges concurrent writes via uk_tenant_asset: setting the same category repeatedly is naturally idempotent
            skillCategoryRefDao.upsert(tenantId, ASSET_TYPE_SKILL, skillId, categoryId, userId);
        }
        auditSkillCategory(tenantId, userId, skillId,
                before == null ? null : before.getCategoryId(), categoryId);
        return categoryId;
    }

    /** The caller holds the skill row lock; clean up references inside the skill deletion transaction. */
    public void removeSkillCategory(long skillId, long tenantId) {
        skillCategoryRefDao.deleteByAsset(tenantId, ASSET_TYPE_SKILL, skillId);
    }

    /** Bulk asset → category ID mapping, used to echo categoryId in skill lists/details. */
    public Map<Long, Long> mapCategoryIdsByAssets(long tenantId, List<Long> assetIds) {
        Map<Long, Long> mapping = new HashMap<>();
        if (assetIds == null || assetIds.isEmpty()) {
            return mapping;
        }
        for (SkillCategoryRefDO ref : skillCategoryRefDao.listByAssets(tenantId, ASSET_TYPE_SKILL, assetIds)) {
            mapping.put(ref.getAssetId(), ref.getCategoryId());
        }
        return mapping;
    }

    /** Category ID → full path mapping, used to echo categoryPath in skill lists/details. */
    public Map<Long, String> mapCategoryPaths(long tenantId) {
        Map<Long, CategoryDO> tree = loadTree(tenantId);
        Map<Long, String> paths = new HashMap<>();
        for (CategoryDO node : tree.values()) {
            paths.put(node.getId(), pathOf(node, tree));
        }
        return paths;
    }

    /** The category itself plus all descendant ids, for expanding the "has subcategories" filter. */
    public List<Long> categoryAndDescendantIds(long tenantId, long categoryId) {
        Map<Long, CategoryDO> tree = loadTree(tenantId);
        if (tree.get(categoryId) == null) {
            throw new BizException(ErrorCode.CATEGORY_NOT_FOUND);
        }
        List<Long> ids = new ArrayList<>();
        ids.add(categoryId);
        collectDescendants(tree, categoryId, ids);
        return ids;
    }

    private void collectDescendants(Map<Long, CategoryDO> tree, long parentId, List<Long> ids) {
        for (CategoryDO node : tree.values()) {
            if (node.getParentId() != null && node.getParentId() == parentId && !ids.contains(node.getId())) {
                ids.add(node.getId());
                collectDescendants(tree, node.getId(), ids);
            }
        }
    }

    private Map<Long, CategoryDO> loadTree(long tenantId) {
        Map<Long, CategoryDO> tree = new LinkedHashMap<>();
        for (CategoryDO node : categoryDao.listByTenant(tenantId)) {
            tree.put(node.getId(), node);
        }
        return tree;
    }

    private List<CategoryVO> toVOs(Map<Long, CategoryDO> tree) {
        List<CategoryVO> result = new ArrayList<>();
        for (CategoryDO node : tree.values()) {
            result.add(toVO(node, tree));
        }
        return result;
    }

    private CategoryVO toVO(CategoryDO node, Map<Long, CategoryDO> tree) {
        CategoryVO vo = new CategoryVO();
        vo.setId(node.getId());
        vo.setParentId(node.getParentId());
        vo.setName(node.getName());
        vo.setDescription(node.getDescription());
        vo.setPath(pathOf(node, tree));
        vo.setVersion(node.getVersion());
        vo.setGmtCreate(node.getGmtCreate());
        vo.setGmtModified(node.getGmtModified());
        return vo;
    }

    private String pathOf(CategoryDO node, Map<Long, CategoryDO> tree) {
        List<String> segments = new ArrayList<>();
        CategoryDO current = node;
        while (current != null) {
            segments.add(0, current.getName());
            current = current.getParentId() == null ? null : tree.get(current.getParentId());
        }
        return String.join(PATH_SEPARATOR, segments);
    }

    private String requireName(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new BizException(ErrorCode.CATEGORY_NAME_REQUIRED);
        }
        String name = raw.trim();
        if (name.length() > 128) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "category.name_too_long", new Object[]{128}, "Category names cannot exceed 128 characters");
        }
        return name;
    }

    private String normalizeName(String raw) {
        return raw == null ? "" : raw.trim().toLowerCase();
    }

    private Long requireParent(Long parentId) {
        if (parentId == null) {
            return null;
        }
        if (parentId <= 0) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "category.parent_invalid", new Object[0], "The parent category is invalid");
        }
        return parentId;
    }

    private void requireSiblingNameAvailable(long tenantId, Long parentId, String name, Long excludeId) {
        CategoryDO sibling = categoryDao.findSiblingByNameForUpdate(tenantId, parentId, name);
        if (sibling != null && (excludeId == null || sibling.getId() == null || !Objects.equals(sibling.getId(), excludeId))) {
            throw new BizException(ErrorCode.CATEGORY_DUPLICATE_NAME);
        }
    }

    /**
     * Move validation: cycle detection and parent depth both walk up the ancestor chain with locking reads.
     * Concurrent opposite moves exclude each other on the shared rows (or are rolled back by deadlock detection),
     * so no cycle can form after commit; the moved node's own row lock keeps the subtree from deepening while its height is computed.
     */
    private void requireMoveAllowed(long id, Long newParentId, long tenantId) {
        if (newParentId == null) {
            return;
        }
        if (newParentId == id) {
            throw new BizException(ErrorCode.CATEGORY_CYCLE_MOVE);
        }
        int newParentDepth = lockAncestorChain(id, newParentId, tenantId);
        int subtreeHeight = subtreeHeight(id, loadTree(tenantId));
        if (newParentDepth + subtreeHeight > MAX_CATEGORY_DEPTH) {
            throw BizException.keyed(ErrorCode.CATEGORY_DEPTH_EXCEEDED, "category.move_depth_exceeded", new Object[]{MAX_CATEGORY_DEPTH}, "Category depth after moving cannot exceed " + MAX_CATEGORY_DEPTH + " levels");
        }
    }

    /** Walks up the ancestor chain with locking current reads to count its depth; hitting forbiddenId means a cyclic move. A missing start node is reported as "The parent category does not exist". */
    private int lockAncestorChain(long forbiddenId, long startId, long tenantId) {
        CategoryDO node = categoryDao.findByIdAndTenantForUpdate(startId, tenantId);
        if (node == null) {
            throw BizException.keyed(ErrorCode.CATEGORY_NOT_FOUND, "category.parent_missing", new Object[0], "The parent category does not exist");
        }
        int depth = 0;
        while (node != null) {
            depth++;
            if (node.getId() != null && node.getId() == forbiddenId) {
                throw new BizException(ErrorCode.CATEGORY_CYCLE_MOVE);
            }
            node = node.getParentId() == null ? null
                    : categoryDao.findByIdAndTenantForUpdate(node.getParentId(), tenantId);
        }
        return depth;
    }

    private int subtreeHeight(long id, Map<Long, CategoryDO> tree) {
        int maxChildHeight = 0;
        for (CategoryDO node : tree.values()) {
            if (node.getParentId() != null && node.getParentId() == id) {
                maxChildHeight = Math.max(maxChildHeight, subtreeHeight(node.getId(), tree));
            }
        }
        return maxChildHeight + 1;
    }

    private String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private void audit(long tenantId, long userId, String action, long targetId, String key, Object value) {
        if (auditLogService == null) {
            return;
        }
        AuditLogRecord record = new AuditLogRecord();
        record.setTenantId(tenantId);
        record.setActorId(userId);
        record.setActorType("HUMAN");
        record.setModule("category");
        record.setAction(action);
        record.setTargetType("asset_category");
        record.setTargetId(targetId);
        record.setTriggerType("API");
        record.setEventType(action);
        if (value != null) {
            record.detail(key, value);
        }
        auditLogService.record(record);
    }

    private void auditSkillCategory(long tenantId, long userId, long skillId, Long before, Long after) {
        if (auditLogService == null) {
            return;
        }
        AuditLogRecord record = new AuditLogRecord();
        record.setTenantId(tenantId);
        record.setActorId(userId);
        record.setActorType("HUMAN");
        record.setModule("category");
        record.setAction("skill.set_category");
        record.setTargetType("skill");
        record.setTargetId(skillId);
        record.setTriggerType("API");
        record.setEventType("skill.set_category");
        record.detail("categoryBefore", before)
                .detail("categoryAfter", after);
        auditLogService.record(record);
    }
}
