-- SSO account provisioning mapping and existing-account binding (work item #59708):
--   username_claim            claim name of the AutoWonder username in the auth result; empty keeps the old behavior of creating accounts with random sso_ usernames.
--   bind_existing_by_username whether to allow matching and binding an existing local account by the mapped username (off by default; requires username_claim to be configured as well).
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code; migrate first, then release the server and frontend.
--
-- Compatibility: both column defaults keep the old behavior (no mapped provisioning, no claiming existing accounts); the upgrade never bulk-renames or accidentally binds.
-- Re-runs: columns are checked against information_schema before being added, safe to re-run.

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `federation_connection` ADD COLUMN `username_claim` VARCHAR(128) DEFAULT NULL COMMENT ''Claim name of the AutoWonder username in the auth result; empty keeps random usernames'' AFTER `email_claim`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'federation_connection' AND COLUMN_NAME = 'username_claim'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `federation_connection` ADD COLUMN `bind_existing_by_username` TINYINT NOT NULL DEFAULT 0 COMMENT ''0 off / 1 bind an existing local account by the mapped username'' AFTER `feishu_user_id_claim`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'federation_connection' AND COLUMN_NAME = 'bind_existing_by_username'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
