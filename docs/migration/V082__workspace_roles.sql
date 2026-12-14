-- Upgrade Community V081 to workspace roles. Stop application writes and run once before starting the new build.
-- Back up org_member and workspace_access_request first. Keep legacy access_level/forbidden_domains
-- for recovery; authorization in the new build reads the joined role, never these legacy values.
-- READ_ONLY members stay read-only; READ_WRITE restrictions become read-only features.
-- ADMIN and workspace owners receive the unrestricted administrator role.
-- Rollback requires restoring the backup together with the old application; do not mix builds.

-- Workspace roles; permissions are maintained centrally by roles, members only store role bindings.
CREATE TABLE IF NOT EXISTS `workspace_role` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `code` VARCHAR(64) DEFAULT NULL COMMENT 'Preset role or migration identifier; empty for custom roles',
  `name` VARCHAR(80) DEFAULT NULL COMMENT 'Verbatim user input; system roles are localized by code',
  `active_name_key` VARCHAR(80) DEFAULT NULL,
  `access_level` VARCHAR(16) NOT NULL COMMENT 'Internal capability ceiling for validation; not a member configuration item',
  `read_only_domains` JSON DEFAULT NULL COMMENT 'Read-only functional domains; NULL means no extra write restrictions',
  `version` INT NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workspace_role_code` (`tenant_id`, `code`),
  UNIQUE KEY `uk_workspace_role_name` (`tenant_id`, `active_name_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace authorization role';

ALTER TABLE `org_member`
  ADD COLUMN `role_id` BIGINT UNSIGNED NULL AFTER `access_level`,
  ADD KEY `idx_member_role` (`tenant_id`, `role_id`, `is_deleted`);

START TRANSACTION;
-- Built-in roles do not persist a domain catalog: READ_ONLY is fully read-only by level semantics (WorkspaceDomainGuard rejects by level);
-- the catalog is derived from the current enum, so adding functional domains never requires changing historical migrations.
INSERT INTO workspace_role (tenant_id, code, access_level, read_only_domains, creator_id)
SELECT o.id, levels.code, levels.code, NULL, o.owner_id
FROM `org` o CROSS JOIN (
  SELECT 'READ_ONLY' AS code UNION ALL SELECT 'READ_WRITE' UNION ALL SELECT 'ADMIN'
) levels;

-- Preserve each existing member's write restrictions in an explicitly migrated role.
INSERT INTO workspace_role (tenant_id, code, access_level, read_only_domains, creator_id)
SELECT m.tenant_id, CONCAT('MIGRATED_', m.id), 'READ_WRITE', m.forbidden_domains, m.creator_id
FROM org_member m JOIN `org` o ON o.id = m.tenant_id
WHERE m.access_level = 'READ_WRITE' AND m.user_id <> o.owner_id
  AND m.forbidden_domains IS NOT NULL AND JSON_LENGTH(m.forbidden_domains) > 0;

-- gmt_modified is explicitly kept at its original value so the backfill does not trigger ON UPDATE to refresh gmt_modified and pollute member history.
UPDATE org_member m JOIN `org` o ON o.id = m.tenant_id
JOIN workspace_role r ON r.tenant_id = m.tenant_id AND r.code = CASE
    WHEN m.user_id = o.owner_id THEN 'ADMIN'
    WHEN m.access_level = 'READ_WRITE' AND m.forbidden_domains IS NOT NULL
         AND JSON_LENGTH(m.forbidden_domains) > 0 THEN CONCAT('MIGRATED_', m.id)
    ELSE m.access_level END
SET m.role_id = r.id, m.gmt_modified = m.gmt_modified;
COMMIT;

-- This deliberately fails on orphaned or invalid memberships instead of assigning broader access.
ALTER TABLE `org_member` MODIFY COLUMN `role_id` BIGINT UNSIGNED NOT NULL;
