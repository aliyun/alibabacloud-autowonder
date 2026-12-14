-- Chief Of Staff platform assistant conversations (V062). Purely additive:
-- 1) agent_conversation gains Owner / title / archive / recycle bin columns; all nullable for legacy channels, behavior unchanged;
-- 2) four new tables: shares, turn file references, action plans, action steps.
-- The action tables and the Owner column live in the same migration so deployment is one atomic upgrade,
-- avoiding an intermediate state with "an Owner but no confirmation boundary".
--
-- Upgrade note (not DDL; no data processing required):
-- After this upgrade, all conversation MCP tokens (awconversation_ prefix) issued before the upgrade will fail authentication.
-- Token parsing now mandates the agentId / agentVersionId claims (once a conversation switches to the online version, the old identity must be invalidated immediately),
-- while tokens issued via signScoped before the upgrade lack these two claims. Token TTL is 24 hours, so for up to 24 hours after the upgrade,
-- in-flight conversations still holding old tokens will receive UNAUTHORIZED; the next turn re-issues a token and recovers automatically, no manual intervention needed.
-- authenticate() is shared by all channels, so the existing WORKITEM_CLARIFICATION work item clarification channel is affected too;
-- in-flight clarification sessions within the upgrade window may need to resend a message to continue.

ALTER TABLE `agent_conversation`
  ADD COLUMN `owner_user_id` BIGINT NULL COMMENT 'PLATFORM_ASSISTANT immutable owner' AFTER `tenant_id`,
  ADD COLUMN `title` VARCHAR(255) NULL AFTER `channel_conversation_id`,
  ADD COLUMN `title_source` VARCHAR(16) NULL COMMENT 'AUTO/USER' AFTER `title`,
  ADD COLUMN `archived_at` DATETIME NULL AFTER `last_turn_at`,
  ADD COLUMN `deleted_at` DATETIME NULL AFTER `archived_at`,
  ADD KEY `idx_platform_owner_list` (`tenant_id`, `channel`, `owner_user_id`, `deleted_at`, `last_turn_at`, `id`);

CREATE TABLE IF NOT EXISTS `conversation_share` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `grantee_user_id` BIGINT NOT NULL,
  `permission` VARCHAR(16) NOT NULL DEFAULT 'READ' COMMENT 'Only READ in this release; shared users cannot continue the conversation',
  `created_by` BIGINT NOT NULL COMMENT 'Must be the conversation Owner',
  `revoked_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conversation_grantee` (`tenant_id`, `conversation_id`, `grantee_user_id`),
  KEY `idx_grantee_active` (`tenant_id`, `grantee_user_id`, `revoked_at`, `conversation_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Read-only sharing of platform conversations';

CREATE TABLE IF NOT EXISTS `conversation_turn_artifact` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NOT NULL,
  `artifact_id` BIGINT NOT NULL,
  `direction` VARCHAR(8) NOT NULL COMMENT 'INPUT / OUTPUT',
  `reference_mode` VARCHAR(16) NOT NULL COMMENT 'UPLOAD / SELECTED / MENTION / GENERATED',
  `display_order` INT NOT NULL DEFAULT 0,
  `manifest_json` MEDIUMTEXT NOT NULL COMMENT 'Attachment manifest frozen at turn creation; later updates to same-named files must not rewrite it retroactively',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_turn_artifact_direction` (`turn_id`, `artifact_id`, `direction`),
  KEY `idx_conversation_artifact` (`tenant_id`, `conversation_id`, `artifact_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Immutable references between turns and files';

CREATE TABLE IF NOT EXISTS `conversation_action_plan` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `workspace_id` BIGINT NOT NULL COMMENT 'Workspace used to re-check permissions at execution time',
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NOT NULL,
  `owner_user_id` BIGINT NOT NULL COMMENT 'Only this user can confirm; confirmation by a different Owner must fail',
  `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING_CONFIRMATION/APPROVED/EXECUTING/SUCCEEDED/PARTIAL_FAILED/REJECTED/EXPIRED/CANCELED',
  `canonical_payload_json` MEDIUMTEXT NOT NULL COMMENT 'Frozen parameters after deterministic JSON canonicalization',
  `payload_sha256` CHAR(64) NOT NULL COMMENT 'The same hash must be echoed back on confirmation, preventing tampering',
  `expires_at` DATETIME NOT NULL COMMENT 'EXPIRED once the TTL elapses; cannot be confirmed',
  `approved_by` BIGINT NULL,
  `approved_at` DATETIME NULL,
  `consumed_at` DATETIME NULL COMMENT 'Atomic consumption marker; non-null means it cannot be executed again',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_plan_hash` (`tenant_id`, `conversation_id`, `payload_sha256`),
  KEY `idx_plan_owner` (`tenant_id`, `owner_user_id`, `status`, `id`),
  KEY `idx_plan_expiry` (`status`, `expires_at`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='One-shot platform action plan with frozen parameters';

CREATE TABLE IF NOT EXISTS `conversation_action_step` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `plan_id` BIGINT NOT NULL,
  `step_no` INT NOT NULL,
  `tool_name` VARCHAR(128) NOT NULL COMMENT 'Frozen tool name; substitution is not accepted at execution time',
  `arguments_json` MEDIUMTEXT NOT NULL COMMENT 'Frozen arguments from the plan, not from the runtime response',
  `arguments_sha256` CHAR(64) NOT NULL,
  `idempotency_key` VARCHAR(128) NOT NULL COMMENT 'Deterministic idempotency key; only failed steps marked idempotent may be retried',
  `idempotent` TINYINT NOT NULL DEFAULT 0 COMMENT '1 means safe to retry after failure',
  `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/RUNNING/SUCCEEDED/FAILED/SKIPPED',
  `result_summary_json` MEDIUMTEXT NULL COMMENT 'Sanitized result summary, excluding body content and secrets',
  `error_category` VARCHAR(64) NULL,
  `started_at` DATETIME NULL,
  `finished_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_plan_step` (`plan_id`, `step_no`),
  KEY `idx_step_idempotency` (`tenant_id`, `idempotency_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Frozen steps of an action plan and their actual execution results';
