-- System copy source keys (Aone 88163854 / work item #57092).
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code; migrate first, then release the server.
--
-- Model:
--   status_template.system_label_key      display key for system-seeded template names; set to NULL after a user renames.
--   status_node.system_label_key          display key for system-seeded node names; set to NULL after a user changes name/code.
--   status_transition.system_label_key    display key for system-seeded transition names; set to NULL after a user renames.
--   environment_variable.description_label_key
--                                         display key for preset descriptions; set to NULL after a user edits the description or renames.
--   The original name/description columns keep their business values verbatim; the frontend localizes by display key; legacy records are never
--   guessed by name, Chinese source text, or code — they keep their original text and are classified via the manual review path.
--
-- Re-runs: columns are checked against information_schema before being added, safe to re-run.

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `status_template` ADD COLUMN `system_label_key` VARCHAR(64) DEFAULT NULL COMMENT ''System source display key; cleared after a user renames'' AFTER `name`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'status_template' AND COLUMN_NAME = 'system_label_key'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `status_node` ADD COLUMN `system_label_key` VARCHAR(64) DEFAULT NULL COMMENT ''System source display key; cleared after a user changes the name or code'' AFTER `name`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'status_node' AND COLUMN_NAME = 'system_label_key'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `status_transition` ADD COLUMN `system_label_key` VARCHAR(64) DEFAULT NULL COMMENT ''System source display key; cleared after a user renames'' AFTER `name`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'status_transition' AND COLUMN_NAME = 'system_label_key'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `environment_variable` ADD COLUMN `description_label_key` VARCHAR(64) DEFAULT NULL COMMENT ''Preset description display key; cleared after a user edits the description or renames'' AFTER `description`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'environment_variable' AND COLUMN_NAME = 'description_label_key'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
