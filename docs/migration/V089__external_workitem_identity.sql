-- External work item identity uniqueness: within the same tenant and the same source, one external work item may map to only one local work item.
-- Aone deduplicates by unique work item number; the same work item can belong to multiple projects at once, so project bindings cannot serve as the local deduplication basis.
--
-- Safety policy: this migration deletes no legacy mappings.
-- 1) Back up the whole table first; if the backup table already exists the migration fails immediately, preventing re-runs from reusing a stale snapshot.
-- 2) Generate conflict and orphan lists; as long as unhandled items exist, the migration aborts explicitly before adding the unique key.
-- 3) After handling the lists manually (see the standalone cleanup plan in the MR description), move the old backup table away and re-run.
-- Do not use --force in the mysql CLI; it could bypass the conflict block and leave only unique-key errors.

-- 1. Pre-migration snapshot. Before re-running, rename/move away the previous backup table first.
CREATE TABLE external_workitem_link_backup_v089 AS
SELECT * FROM external_workitem_link;

-- 2. Conflict list: one row per duplicate mapping, with delivery/comment history, for manually deciding which copy to keep.
DROP TABLE IF EXISTS external_workitem_identity_conflicts_v089;
CREATE TABLE external_workitem_identity_conflicts_v089 (
  tenant_id BIGINT UNSIGNED NOT NULL,
  provider VARCHAR(32) NOT NULL,
  external_workitem_id VARCHAR(64) NOT NULL,
  link_id BIGINT UNSIGNED NOT NULL,
  binding_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  workitem_status_name VARCHAR(128) DEFAULT NULL,
  workitem_status_category VARCHAR(16) DEFAULT NULL,
  comment_count BIGINT NOT NULL,
  dispatch_count BIGINT NOT NULL,
  active_dispatch_count BIGINT NOT NULL,
  external_comment_link_count BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, provider, external_workitem_id, link_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='V089 duplicate external work item mappings pending manual handling';

INSERT INTO external_workitem_identity_conflicts_v089
(tenant_id, provider, external_workitem_id, link_id, binding_id, workitem_id,
 workitem_status_name, workitem_status_category, comment_count, dispatch_count,
 active_dispatch_count, external_comment_link_count)
SELECT l.tenant_id, l.provider, l.external_workitem_id, l.id, l.binding_id, l.workitem_id,
       sn.name, sn.category,
       (SELECT COUNT(*) FROM workitem_comment c
         WHERE c.tenant_id = w.tenant_id AND c.workitem_id = w.id),
       (SELECT COUNT(*) FROM dispatch d
         WHERE d.tenant_id = w.tenant_id AND d.workitem_id = w.id AND d.is_deleted = 0),
       (SELECT COUNT(*) FROM dispatch d
         WHERE d.tenant_id = w.tenant_id AND d.workitem_id = w.id AND d.is_deleted = 0
           AND d.status IN ('PACKAGING','DISPATCHED','ACKED','RUNNING')),
       (SELECT COUNT(*) FROM external_comment_link ecl
          JOIN workitem_comment c ON c.id = ecl.workitem_comment_id AND c.tenant_id = ecl.tenant_id
         WHERE c.tenant_id = w.tenant_id AND c.workitem_id = w.id)
FROM external_workitem_link l
JOIN workitem w ON w.id = l.workitem_id AND w.tenant_id = l.tenant_id AND w.is_deleted = 0
LEFT JOIN status_node sn ON sn.id = w.status_node_id AND sn.tenant_id = w.tenant_id
WHERE EXISTS (
  SELECT 1 FROM external_workitem_link l2
  JOIN workitem w2 ON w2.id = l2.workitem_id AND w2.tenant_id = l2.tenant_id AND w2.is_deleted = 0
  WHERE l2.tenant_id = l.tenant_id AND l2.provider = l.provider
    AND l2.external_workitem_id = l.external_workitem_id AND l2.id <> l.id
);

-- 3. Orphan list: the work item is deleted/missing but the mapping remains, which would occupy the new tenant-level unique identity.
DROP TABLE IF EXISTS external_workitem_identity_orphans_v089;
CREATE TABLE external_workitem_identity_orphans_v089 (
  tenant_id BIGINT UNSIGNED NOT NULL,
  provider VARCHAR(32) NOT NULL,
  external_workitem_id VARCHAR(64) NOT NULL,
  link_id BIGINT UNSIGNED NOT NULL,
  binding_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  workitem_missing TINYINT NOT NULL,
  PRIMARY KEY (tenant_id, provider, external_workitem_id, link_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='V089 orphan external work item mappings pending manual handling';

INSERT INTO external_workitem_identity_orphans_v089
(tenant_id, provider, external_workitem_id, link_id, binding_id, workitem_id, workitem_missing)
SELECT l.tenant_id, l.provider, l.external_workitem_id, l.id, l.binding_id, l.workitem_id,
       CASE WHEN w.id IS NULL THEN 1 ELSE 0 END
FROM external_workitem_link l
LEFT JOIN workitem w ON w.id = l.workitem_id AND w.tenant_id = l.tenant_id
WHERE w.id IS NULL OR w.is_deleted = 1;

-- 4. Unhandled-item block: inserting 1 again into the single-row guard table triggers a primary-key conflict and aborts the script.
--    The failing table name v089_blocked_* is the reason; the list tables are kept for manual inspection.
DROP TABLE IF EXISTS v089_blocked_by_duplicate_links;
CREATE TABLE v089_blocked_by_duplicate_links (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO v089_blocked_by_duplicate_links VALUES (1);
INSERT INTO v089_blocked_by_duplicate_links
SELECT 1 FROM external_workitem_identity_conflicts_v089 LIMIT 1;
DROP TABLE v089_blocked_by_duplicate_links;

DROP TABLE IF EXISTS v089_blocked_by_orphan_links;
CREATE TABLE v089_blocked_by_orphan_links (id INT NOT NULL PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO v089_blocked_by_orphan_links VALUES (1);
INSERT INTO v089_blocked_by_orphan_links
SELECT 1 FROM external_workitem_identity_orphans_v089 LIMIT 1;
DROP TABLE v089_blocked_by_orphan_links;

-- 5. Once legacy data has no conflicts, add the tenant-level unique key.
ALTER TABLE external_workitem_link
  ADD UNIQUE KEY uk_external_workitem_identity (tenant_id, provider, external_workitem_id);

-- Rollback (drop the unique key first, then restore the backup; confirm the backup table is the snapshot from before this run):
-- ALTER TABLE external_workitem_link DROP INDEX uk_external_workitem_identity;
-- DELETE FROM external_workitem_link;
-- INSERT INTO external_workitem_link SELECT * FROM external_workitem_link_backup_v089;
