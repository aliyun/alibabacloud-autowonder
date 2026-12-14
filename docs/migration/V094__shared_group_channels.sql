-- DingTalk/Feishu platform shared group-chat robots (work item #56685): extends six existing tables, no new business tables.
-- Run this migration once on existing databases; brand-new databases use docs/autowonder-schema.sql.
-- No destructive down SQL is provided: on failure keep the data, use information_schema to determine completed steps, then resume safely.
-- MySQL DDL is not transactionally atomic; before running, use the pre-checks below to confirm there are no duplicate identities or empty credentials; stop if problems are found, do not delete data to force success.
--
-- Pre-checks (any query returning rows requires manual handling first):
--   SELECT robot_code, COUNT(*) FROM dingtalk_robot_binding GROUP BY robot_code HAVING COUNT(*) > 1;
--   SELECT app_id, COUNT(*) FROM feishu_robot_binding GROUP BY app_id HAVING COUNT(*) > 1;
--   SELECT id FROM dingtalk_robot_binding WHERE credential_ref IS NULL OR credential_ref = '';
--   SELECT id FROM feishu_robot_binding WHERE credential_ref IS NULL OR credential_ref = '';
--
-- The duplicate pre-check for agent_conversation_turn.source_inbound_turn_id must run after section 6 adds the column; see that section.
-- Order: add new columns/new unique keys and regular indexes first, then drop old unique keys after verification succeeds, avoiding loss of uniqueness protection mid-migration.

-- =============================================================================
-- 1. platform_im_channel_config: purpose isolation, TEXT credentials, route version, composite unique key
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_channel_config' AND COLUMN_NAME = 'purpose') = 0,
  'ALTER TABLE `platform_im_channel_config` ADD COLUMN `purpose` VARCHAR(16) NOT NULL DEFAULT ''NOTIFY'' COMMENT ''NOTIFY notifications / GROUP_CHAT shared group chat'' AFTER `provider`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_channel_config' AND COLUMN_NAME = 'route_version') = 0,
  'ALTER TABLE `platform_im_channel_config` ADD COLUMN `route_version` BIGINT NOT NULL DEFAULT 0 COMMENT ''Route version: incremented when the routing target changes, e.g. enable/disable or unbind'' AFTER `base_url`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_channel_config'
      AND COLUMN_NAME = 'credential_ref' AND DATA_TYPE <> 'text') > 0,
  'ALTER TABLE `platform_im_channel_config` MODIFY COLUMN `credential_ref` TEXT DEFAULT NULL COMMENT ''Encrypted application secret reference''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_channel_config'
      AND INDEX_NAME = 'uk_platform_im_provider_purpose') = 0,
  'ALTER TABLE `platform_im_channel_config` ADD UNIQUE KEY `uk_platform_im_provider_purpose` (`provider`, `purpose`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_channel_config'
      AND INDEX_NAME = 'uk_platform_im_provider') > 0,
  'ALTER TABLE `platform_im_channel_config` DROP INDEX `uk_platform_im_provider`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- =============================================================================
-- 2. platform_im_selection: switch generation and database effective time (old selections unchanged, generation=0)
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_selection' AND COLUMN_NAME = 'generation') = 0,
  'ALTER TABLE `platform_im_selection` ADD COLUMN `generation` BIGINT NOT NULL DEFAULT 0 COMMENT ''Channel selection generation; 0 means the pre-upgrade compatibility generation''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'platform_im_selection' AND COLUMN_NAME = 'activated_at') = 0,
  'ALTER TABLE `platform_im_selection` ADD COLUMN `activated_at` DATETIME(3) DEFAULT NULL COMMENT ''Database time when the most recent switch took effect''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- =============================================================================
-- 3. dingtalk_robot_binding: LEGACY/SHARED modes, group occupation, confirmation challenge, route version
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'binding_mode') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `binding_mode` VARCHAR(16) NOT NULL DEFAULT ''LEGACY'' COMMENT ''LEGACY / SHARED'' AFTER `tenant_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'platform_config_id') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `platform_config_id` BIGINT UNSIGNED DEFAULT NULL COMMENT ''platform_im_channel_config.id referenced by SHARED'' AFTER `binding_mode`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'group_id') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `group_id` VARCHAR(256) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT ''SHARED external group ID, exact match after whitespace trimming'' AFTER `platform_config_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'route_version') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `route_version` BIGINT NOT NULL DEFAULT 0 COMMENT ''群/数字人/群确认/启停等路由变化时递增'' AFTER `stream_env`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'confirmed_at') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `confirmed_at` DATETIME(3) DEFAULT NULL COMMENT ''SHARED group confirmation completion time'' AFTER `route_version`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'challenge_hash') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `challenge_hash` CHAR(64) DEFAULT NULL COMMENT ''SHA-256 hash of the confirmation code'' AFTER `confirmed_at`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'challenge_expires_at') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `challenge_expires_at` DATETIME(3) DEFAULT NULL COMMENT ''Confirmation code expiration time'' AFTER `challenge_hash`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding' AND COLUMN_NAME = 'legacy_identity') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD COLUMN `legacy_identity` VARCHAR(128) GENERATED ALWAYS AS (CASE WHEN `binding_mode` = ''LEGACY'' THEN `robot_code` ELSE NULL END) STORED',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND COLUMN_NAME = 'credential_ref' AND IS_NULLABLE = 'NO') > 0,
  'ALTER TABLE `dingtalk_robot_binding` MODIFY COLUMN `credential_ref` TEXT NULL COMMENT ''LEGACY appSecret ciphertext reference (SecretCrypto); must be NULL for SHARED''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND INDEX_NAME = 'uk_dingtalk_legacy_identity') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD UNIQUE KEY `uk_dingtalk_legacy_identity` (`legacy_identity`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND INDEX_NAME = 'uk_dingtalk_shared_group') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD UNIQUE KEY `uk_dingtalk_shared_group` (`platform_config_id`, `group_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND INDEX_NAME = 'idx_dingtalk_shared_agent') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD KEY `idx_dingtalk_shared_agent` (`tenant_id`, `agent_id`, `binding_mode`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND CONSTRAINT_NAME = 'chk_dingtalk_binding_mode') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD CONSTRAINT `chk_dingtalk_binding_mode` CHECK ((`binding_mode` = ''LEGACY'' AND `platform_config_id` IS NULL AND `group_id` IS NULL AND `credential_ref` IS NOT NULL AND `credential_ref` <> '''') OR (`binding_mode` = ''SHARED'' AND `platform_config_id` IS NOT NULL AND `group_id` IS NOT NULL AND `credential_ref` IS NULL))',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- The old unique key only constrains LEGACY; add a regular index before dropping it so old queries by robot_code still have an index.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND INDEX_NAME = 'idx_dingtalk_robot_code') = 0,
  'ALTER TABLE `dingtalk_robot_binding` ADD KEY `idx_dingtalk_robot_code` (`robot_code`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_robot_binding'
      AND INDEX_NAME = 'uk_robot') > 0,
  'ALTER TABLE `dingtalk_robot_binding` DROP INDEX `uk_robot`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- =============================================================================
-- 4. feishu_robot_binding: mode extension consistent with DingTalk; old binding IDs and inbox associations unchanged
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'binding_mode') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `binding_mode` VARCHAR(16) NOT NULL DEFAULT ''LEGACY'' COMMENT ''LEGACY / SHARED'' AFTER `tenant_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'platform_config_id') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `platform_config_id` BIGINT UNSIGNED DEFAULT NULL COMMENT ''platform_im_channel_config.id referenced by SHARED'' AFTER `binding_mode`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'group_id') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `group_id` VARCHAR(256) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT ''SHARED chat_id, exact match after whitespace trimming'' AFTER `platform_config_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'route_version') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `route_version` BIGINT NOT NULL DEFAULT 0 COMMENT ''群/数字人/群确认/启停等路由变化时递增'' AFTER `agent_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'confirmed_at') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `confirmed_at` DATETIME(3) DEFAULT NULL COMMENT ''SHARED group confirmation completion time'' AFTER `route_version`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'challenge_hash') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `challenge_hash` CHAR(64) DEFAULT NULL COMMENT ''SHA-256 hash of the confirmation code'' AFTER `confirmed_at`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'challenge_expires_at') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `challenge_expires_at` DATETIME(3) DEFAULT NULL COMMENT ''Confirmation code expiration time'' AFTER `challenge_hash`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding' AND COLUMN_NAME = 'legacy_identity') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD COLUMN `legacy_identity` VARCHAR(128) GENERATED ALWAYS AS (CASE WHEN `binding_mode` = ''LEGACY'' THEN `app_id` ELSE NULL END) STORED',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND COLUMN_NAME = 'credential_ref' AND IS_NULLABLE = 'NO') > 0,
  'ALTER TABLE `feishu_robot_binding` MODIFY COLUMN `credential_ref` TEXT NULL COMMENT ''SecretCrypto encrypted App Secret / Verification Token / Encrypt Key JSON; must be NULL for SHARED''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND INDEX_NAME = 'uk_feishu_legacy_identity') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD UNIQUE KEY `uk_feishu_legacy_identity` (`legacy_identity`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND INDEX_NAME = 'uk_feishu_shared_group') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD UNIQUE KEY `uk_feishu_shared_group` (`platform_config_id`, `group_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND INDEX_NAME = 'idx_feishu_shared_agent') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD KEY `idx_feishu_shared_agent` (`tenant_id`, `agent_id`, `binding_mode`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND CONSTRAINT_NAME = 'chk_feishu_binding_mode') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD CONSTRAINT `chk_feishu_binding_mode` CHECK ((`binding_mode` = ''LEGACY'' AND `platform_config_id` IS NULL AND `group_id` IS NULL AND `credential_ref` IS NOT NULL AND `credential_ref` <> '''') OR (`binding_mode` = ''SHARED'' AND `platform_config_id` IS NOT NULL AND `group_id` IS NOT NULL AND `credential_ref` IS NULL))',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- The old unique key only constrains LEGACY; add a regular index before dropping it so old queries by app_id still have an index.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND INDEX_NAME = 'idx_feishu_app_id') = 0,
  'ALTER TABLE `feishu_robot_binding` ADD KEY `idx_feishu_app_id` (`app_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_robot_binding'
      AND INDEX_NAME = 'uk_feishu_app') > 0,
  'ALTER TABLE `feishu_robot_binding` DROP INDEX `uk_feishu_app`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- =============================================================================
-- 5. feishu_message_inbox: receipt routing snapshot and shared group-chat dedup key (NULL-compatible with old behavior)
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_message_inbox' AND COLUMN_NAME = 'receipt_context') = 0,
  'ALTER TABLE `feishu_message_inbox` ADD COLUMN `receipt_context` MEDIUMTEXT NULL COMMENT ''Routing snapshot JSON at receipt; NULL means a pre-upgrade record'' AFTER `payload`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_message_inbox' AND COLUMN_NAME = 'platform_config_id') = 0,
  'ALTER TABLE `feishu_message_inbox` ADD COLUMN `platform_config_id` BIGINT UNSIGNED DEFAULT NULL COMMENT ''Platform group-chat config at SHARED receipt; NULL means a standalone app'' AFTER `receipt_context`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_message_inbox' AND COLUMN_NAME = 'group_id') = 0,
  'ALTER TABLE `feishu_message_inbox` ADD COLUMN `group_id` VARCHAR(128) DEFAULT NULL COMMENT ''Group ID at SHARED receipt'' AFTER `platform_config_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_message_inbox'
      AND INDEX_NAME = 'uk_feishu_shared_receipt') = 0,
  'ALTER TABLE `feishu_message_inbox` ADD UNIQUE KEY `uk_feishu_shared_receipt` (`platform_config_id`, `group_id`, `message_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- =============================================================================
-- 6. agent_conversation_turn: persistent delivery status for IM replies
-- =============================================================================
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn' AND COLUMN_NAME = 'source_inbound_turn_id') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD COLUMN `source_inbound_turn_id` BIGINT UNSIGNED DEFAULT NULL COMMENT ''Inbound turn corresponding to the IM reply; NULL means non-IM or a pre-upgrade record'' AFTER `error`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn' AND COLUMN_NAME = 'delivery_status') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD COLUMN `delivery_status` VARCHAR(16) DEFAULT NULL COMMENT ''PENDING/SENDING/SENT/FAILED/CANCELED/UNKNOWN; IM OUT only'' AFTER `source_inbound_turn_id`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn' AND COLUMN_NAME = 'delivery_attempt') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD COLUMN `delivery_attempt` INT NOT NULL DEFAULT 0 COMMENT ''Number of reply delivery attempts'' AFTER `delivery_status`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn' AND COLUMN_NAME = 'delivery_available_at') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD COLUMN `delivery_available_at` DATETIME(3) DEFAULT NULL COMMENT ''Next claimable time'' AFTER `delivery_attempt`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn' AND COLUMN_NAME = 'delivery_error') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD COLUMN `delivery_error` TEXT DEFAULT NULL COMMENT ''Delivery diagnostics; does not overwrite the business error'' AFTER `delivery_available_at`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn'
      AND INDEX_NAME = 'idx_turn_delivery_claim') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD KEY `idx_turn_delivery_claim` (`delivery_status`, `delivery_available_at`, `id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Column added; before adding the unique key, confirm there are no duplicate reply bindings; handle any results manually first, do not delete data to pass the migration:
--   SELECT tenant_id, source_inbound_turn_id, COUNT(*) FROM agent_conversation_turn
--     WHERE source_inbound_turn_id IS NOT NULL GROUP BY tenant_id, source_inbound_turn_id HAVING COUNT(*) > 1;
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'agent_conversation_turn'
      AND INDEX_NAME = 'uk_turn_source_inbound') = 0,
  'ALTER TABLE `agent_conversation_turn` ADD UNIQUE KEY `uk_turn_source_inbound` (`tenant_id`, `source_inbound_turn_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
