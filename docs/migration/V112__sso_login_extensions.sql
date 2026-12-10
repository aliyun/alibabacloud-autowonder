-- Enterprise SSO login capability extensions (work item #57613): default login, registration switch, auto-provisioning on first login, Feishu user ID mapping.
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code; migrate first, then release the server and frontend.
--
-- Model:
--   platform_auth_config   single-row platform-level auth config (id fixed at 1):
--                          registration_enabled controls public registration; default_provider_id is the platform-wide unique default connection.
--                          When the record is missing the app treats it as "registration open, no default connection"; the script pre-seeds one row with equivalent defaults.
--   federation_connection  adds auto_provision (auto-create an account on first login, off by default) and
--                          feishu_user_id_claim (attribute name of the Feishu user_id in the auth result; empty means no sync).
--
-- Re-runs: CREATE TABLE has IF NOT EXISTS; columns are checked against information_schema before being added, safe to re-run.

CREATE TABLE IF NOT EXISTS `platform_auth_config` (
  `id` TINYINT NOT NULL COMMENT 'Fixed at 1: single-row platform config',
  `registration_enabled` TINYINT NOT NULL DEFAULT 1 COMMENT '1 allows public registration / 0 closes the registration entry and API',
  `default_provider_id` BIGINT DEFAULT NULL COMMENT 'Platform-wide unique default SSO connection (federation_connection.id)',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Platform auth config (registration switch and default login connection)';

INSERT IGNORE INTO `platform_auth_config` (`id`, `registration_enabled`, `default_provider_id`)
VALUES (1, 1, NULL);

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `federation_connection` ADD COLUMN `auto_provision` TINYINT NOT NULL DEFAULT 0 COMMENT ''0 off / 1 auto-create an internal standard account on first login'' AFTER `email_claim`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'federation_connection' AND COLUMN_NAME = 'auto_provision'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `federation_connection` ADD COLUMN `feishu_user_id_claim` VARCHAR(128) DEFAULT NULL COMMENT ''Attribute name of the Feishu user_id in the auth result; empty means no sync'' AFTER `auto_provision`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'federation_connection' AND COLUMN_NAME = 'feishu_user_id_claim'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
