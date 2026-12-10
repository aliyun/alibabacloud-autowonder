-- Unify AW work item status management and dashboard categorization basis — one-time legacy data migration (work item #55395, spec 3.5 / 3.6).
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code, following the order below.
--
-- Background:
--   Aone import used to create a dedicated "AONE <project> <work item type> status" template per binding
--   based on source statuses (node code prefix aone_, node category inferred from keywords/order,
--   details stored in external_status_mapping).
--   New basis: first import always lands on the default template's initial node; Aone statuses are read-only display;
--   dashboard categorization relies solely on status_node.category; categories are henceforth configured explicitly by admins only.
--
-- Execution order (satisfies "full backup + category correction + dry-run + migration report + observation-period rollback"):
--   Step 1  Section A full backup (just run this script).
--   Step 2  Section B category correction (idempotent, only changes status_node.category; correct first so the dry-run reflects the real migration targets).
--   Step 3  Section C dry-run queries; manually review the migration report and review checklist, then run section D after confirmation.
--   Step 4  Section D actual migration (work item migration → audit → disable Aone dedicated templates).
--   Step 5  If problems are found during the observation period, roll back per section E.
-- This script is re-runnable: backup tables use IF NOT EXISTS to keep the first snapshot; all UPDATE/INSERT statements have idempotency conditions.

-- =============================================================================
-- A. 全量备份 (basis for observation-period rollback; snapshot created only on first run)
-- =============================================================================
CREATE TABLE IF NOT EXISTS `bak_v057_status_template` AS SELECT * FROM `status_template`;
CREATE TABLE IF NOT EXISTS `bak_v057_status_node` AS SELECT * FROM `status_node`;
CREATE TABLE IF NOT EXISTS `bak_v057_workitem_status` AS
SELECT w.`id`, w.`tenant_id`, w.`work_type`, w.`template_id`, w.`status_node_id`, w.`version`, w.`gmt_modified`
FROM `workitem` w
WHERE w.`template_id` IN (
    SELECT t.`id` FROM `status_template` t
    WHERE EXISTS (SELECT 1 FROM `status_node` n WHERE n.`template_id` = t.`id` AND n.`code` LIKE 'aone\_%')
);

-- =============================================================================
-- B. Template category correction (spec 3.6, one-time; idempotent, only changes status_node.category)
-- =============================================================================
-- Exact matching against an explicit semantic dictionary; unmatched nodes keep their current values and are listed in the C4 review checklist.
-- The dictionary only does exact (case-normalized) matching; no keyword-containment or node-order inference.
-- Must run before the section C dry-run: both the migration report and the actual migration select target nodes by the corrected categories.
UPDATE `status_node` SET `category` = 'CANCELED'
WHERE LOWER(`name`) IN ('已取消','已作废','取消','canceled','cancelled',
                       'won''tfix','won''t fix','invalid','duplicate','rejected');
UPDATE `status_node` SET `category` = 'DONE'
WHERE LOWER(`name`) IN ('已发布','已完成','已关闭','已解决','已修复','完成',
                        'fixed','done','closed','resolved','released');
UPDATE `status_node` SET `category` = 'INIT'
WHERE LOWER(`name`) IN ('新建','待办','待处理','待修复','open','new','todo','to do','backlog');
UPDATE `status_node` SET `category` = 'IN_PROGRESS'
WHERE LOWER(`name`) IN ('开发中','进行中','修复中','验证中','处理中','评审中','测试中',
                        'in progress','developing','fixing','verifying','doing','wip');

-- =============================================================================
-- C. dry-run: migration report and review checklist (read-only, re-runnable)
-- =============================================================================
-- C1. List of Aone dedicated templates to be migrated/disabled.
SELECT t.`id`, t.`tenant_id`, t.`work_type`, t.`name`
FROM `status_template` t
WHERE t.`is_deleted` = 0
  AND EXISTS (SELECT 1 FROM `status_node` n WHERE n.`template_id` = t.`id` AND n.`code` LIKE 'aone\_%');

-- C2. Migration report: which node of the default template each work item on an Aone template will land on.
--     Rule (spec 3.5): exact name match first (NAME_MATCH), otherwise category-equivalence mapping
--     (CATEGORY_MATCH: INIT→New group, IN_PROGRESS→In Development group, DONE→Released group, CANCELED→Canceled group,
--     taking the first node of that category in the default template); if both fail, the item goes to the review checklist (REVIEW, not migrated).
SELECT w.`id` AS workitem_id, w.`tenant_id`, w.`work_type`,
       w.`template_id` AS old_template_id, cur.`name` AS old_node_name, cur.`category` AS old_node_category,
       def.`id` AS new_template_id, COALESCE(nm.`id`, cm.`id`) AS new_node_id,
       COALESCE(nm.`name`, cm.`name`) AS new_node_name,
       CASE WHEN nm.`id` IS NOT NULL THEN 'NAME_MATCH'
            WHEN cm.`id` IS NOT NULL THEN 'CATEGORY_MATCH'
            ELSE 'REVIEW' END AS `rule`
FROM `workitem` w
JOIN `status_template` aone ON aone.`id` = w.`template_id`
    AND aone.`is_deleted` = 0
    AND EXISTS (SELECT 1 FROM `status_node` an WHERE an.`template_id` = aone.`id` AND an.`code` LIKE 'aone\_%')
JOIN `status_node` cur ON cur.`id` = w.`status_node_id` AND cur.`template_id` = w.`template_id`
JOIN `status_template` def ON def.`tenant_id` = w.`tenant_id` AND def.`work_type` = w.`work_type`
    AND def.`is_default` = 1 AND def.`is_deleted` = 0
LEFT JOIN `status_node` nm ON nm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = def.`id` AND n.`name` = cur.`name`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
LEFT JOIN `status_node` cm ON cm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = def.`id` AND n.`category` = cur.`category`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
WHERE w.`is_deleted` = 0;

-- C3. Review checklist (1): work items that cannot be mapped by name or category (e.g. TASK/BUG default templates have no CANCELED node).
--      These work items stay as they are; re-run this script after an admin explicitly handles them in template management.
SELECT w.`id` AS workitem_id, w.`tenant_id`, w.`work_type`, cur.`name` AS old_node_name, cur.`category` AS old_node_category
FROM `workitem` w
JOIN `status_template` aone ON aone.`id` = w.`template_id`
    AND aone.`is_deleted` = 0
    AND EXISTS (SELECT 1 FROM `status_node` an WHERE an.`template_id` = aone.`id` AND an.`code` LIKE 'aone\_%')
JOIN `status_node` cur ON cur.`id` = w.`status_node_id` AND cur.`template_id` = w.`template_id`
LEFT JOIN `status_template` def ON def.`tenant_id` = w.`tenant_id` AND def.`work_type` = w.`work_type`
    AND def.`is_default` = 1 AND def.`is_deleted` = 0
LEFT JOIN `status_node` nm ON nm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = def.`id` AND n.`name` = cur.`name`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
LEFT JOIN `status_node` cm ON cm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = def.`id` AND n.`category` = cur.`category`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
WHERE w.`is_deleted` = 0
  AND (def.`id` IS NULL OR (nm.`id` IS NULL AND cm.`id` IS NULL));

-- C4. Review checklist (2): nodes whose names are not in the semantic dictionary and whose categories keep their current values (spec 3.6).
--      Henceforth categories are configured explicitly by admins only; the section B dictionary correction will not overwrite them.
SELECT n.`id`, n.`tenant_id`, n.`template_id`, n.`name`, n.`category`
FROM `status_node` n
WHERE LOWER(n.`name`) NOT IN (
    '新建','待办','待处理','待修复','open','new','todo','to do','backlog',
    '开发中','进行中','修复中','验证中','处理中','评审中','测试中',
    'in progress','developing','fixing','verifying','doing','wip',
    '已发布','已完成','已关闭','已解决','已修复','完成','fixed','done','closed','resolved','released',
    '已取消','已作废','取消','canceled','cancelled','won''tfix','won''t fix','invalid','duplicate','rejected'
);

-- =============================================================================
-- D. 实际迁移
-- =============================================================================
-- D1. Aone work item migration (spec 3.5, one-time): migrate to the default template of the same work item type.
--     Exact name match first, otherwise category-equivalence mapping; work items where both fail are left untouched (see C3).
--     Only updates work items still on Aone dedicated templates, so re-runs are no-ops; version+1 invalidates concurrent optimistic-lock writes.
UPDATE `workitem` w
JOIN `status_template` aone ON aone.`id` = w.`template_id`
    AND aone.`is_deleted` = 0
    AND EXISTS (SELECT 1 FROM `status_node` an WHERE an.`template_id` = aone.`id` AND an.`code` LIKE 'aone\_%')
JOIN `status_node` cur ON cur.`id` = w.`status_node_id` AND cur.`template_id` = w.`template_id`
JOIN `status_template` def ON def.`tenant_id` = w.`tenant_id` AND def.`work_type` = w.`work_type`
    AND def.`is_default` = 1 AND def.`is_deleted` = 0
LEFT JOIN `status_node` nm ON nm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = def.`id` AND n.`name` = cur.`name`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
LEFT JOIN `status_node` cm ON cm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = def.`id` AND n.`category` = cur.`category`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
SET w.`template_id` = def.`id`,
    w.`status_node_id` = COALESCE(nm.`id`, cm.`id`),
    w.`version` = w.`version` + 1
WHERE w.`is_deleted` = 0
  AND COALESCE(nm.`id`, cm.`id`) IS NOT NULL;

-- D2. Migration audit: add STATUS_CHANGE events for work items actually migrated in this run (SYSTEM actor, migration reason in detail_json).
--     "Migrated" is determined from the section A backup snapshot, and event deduplication ensures re-runs produce no duplicate audit records.
INSERT INTO `workitem_event` (`tenant_id`, `workitem_id`, `event_type`, `from_val`, `to_val`,
                              `actor_type`, `actor_ref`, `detail_json`)
SELECT b.`tenant_id`, b.`id`, 'STATUS_CHANGE', oldn.`name`, newn.`name`, 'SYSTEM', NULL,
       JSON_OBJECT('source', 'MIGRATION', 'reason', 'Unified status basis legacy data migration (V057)',
                   'oldTemplateId', b.`template_id`, 'newTemplateId', w.`template_id`,
                   'rule', CASE WHEN nm.`id` IS NOT NULL THEN 'NAME_MATCH' ELSE 'CATEGORY_MATCH' END)
FROM `bak_v057_workitem_status` b
JOIN `workitem` w ON w.`id` = b.`id` AND w.`template_id` <> b.`template_id`
JOIN `status_node` oldn ON oldn.`id` = b.`status_node_id`
JOIN `status_node` newn ON newn.`id` = w.`status_node_id`
JOIN `status_node` cur ON cur.`id` = b.`status_node_id`
LEFT JOIN `status_node` nm ON nm.`id` = (
    SELECT n.`id` FROM `status_node` n
    WHERE n.`template_id` = w.`template_id` AND n.`name` = cur.`name`
    ORDER BY n.`sort`, n.`id` LIMIT 1)
WHERE NOT EXISTS (
    SELECT 1 FROM `workitem_event` e
    WHERE e.`tenant_id` = b.`tenant_id` AND e.`workitem_id` = b.`id`
      AND e.`event_type` = 'STATUS_CHANGE'
      AND JSON_UNQUOTE(JSON_EXTRACT(e.`detail_json`, '$.source')) = 'MIGRATION');

-- D3. Disable Aone dedicated templates (soft delete; nodes and migration edges are kept for rollback and read-only queries).
--     Only disables templates no longer referenced by any non-deleted work item: while work items remain on an Aone template because they cannot be mapped (see C3),
--     the template stays active; re-run this script to disable it after an admin handles those items.
UPDATE `status_template` t
SET t.`is_deleted` = 1
WHERE t.`is_deleted` = 0
  AND EXISTS (SELECT 1 FROM `status_node` n WHERE n.`template_id` = t.`id` AND n.`code` LIKE 'aone\_%')
  AND NOT EXISTS (SELECT 1 FROM `workitem` w
                  WHERE w.`template_id` = t.`id` AND w.`is_deleted` = 0);

-- D4. external_status_mapping has not been read or written by any code since V057 (its DAO was deleted
--     together with ExternalStatusBootstrapService). Keep the table and data during the observation period for rollback verification;
--     after the observation period a DBA may run: DROP TABLE external_status_mapping;
--     (This script does not DROP it proactively, preserving rollback capability.)

-- =============================================================================
-- E. Observation-period rollback (run only after a problem is found and confirmed; back up the current state before running)
-- =============================================================================
-- UPDATE `workitem` w
-- JOIN `bak_v057_workitem_status` b ON b.`id` = w.`id`
-- SET w.`template_id` = b.`template_id`, w.`status_node_id` = b.`status_node_id`,
--     w.`version` = w.`version` + 1;
-- UPDATE `status_node` n
-- JOIN `bak_v057_status_node` b ON b.`id` = n.`id`
-- SET n.`category` = b.`category`;
-- UPDATE `status_template` t
-- JOIN `bak_v057_status_template` b ON b.`id` = t.`id`
-- SET t.`is_deleted` = b.`is_deleted`;
-- After rollback, migration audit events may be deleted as needed:
-- DELETE e FROM `workitem_event` e
-- WHERE e.`event_type` = 'STATUS_CHANGE'
--   AND JSON_UNQUOTE(JSON_EXTRACT(e.`detail_json`, '$.source')) = 'MIGRATION';
