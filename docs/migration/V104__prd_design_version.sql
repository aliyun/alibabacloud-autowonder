-- =============================================================================
-- V104 — PRD design versions and confirmation
-- =============================================================================
-- Background: a work item needs a reviewable, iterable, confirmable HTML PRD; the confirmed version
--      serves as the frozen input for delivery. Design data is the single source of truth: the HTML is
--      rendered deterministically server-side from the structured design data, so the two can never diverge in content.
--
-- Change type: new tables (no data migration, no legacy data upgrade)
-- Affected objects: prd_design, prd_design_version (both new tables)
-- Compatibility: purely additive. No existing tables are modified and existing work item/delivery paths are unchanged;
--        work items not in PRD-driven mode continue to be delivered the original way. Without this migration, PrdDesignSchemaBootstrap self-heals by creating the tables.
--
-- Idempotency: uses CREATE TABLE IF NOT EXISTS, re-runnable.
-- =============================================================================

-- Design aggregate root of a work item: target project context and current confirmed version
CREATE TABLE IF NOT EXISTS `prd_design` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item carrying the requirement',
  `target_repo_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Repository of the target frontend app; may be empty during conceptual design',
  `target_profile_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Profile snapshot of the target frontend app',
  `target_app_root` VARCHAR(512) DEFAULT NULL COMMENT 'Target app root directory',
  `target_commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Probed commit of the target app',
  `confirmed_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Confirmed version; NULL means not yet confirmed',
  `delivery_mode` VARCHAR(24) NOT NULL DEFAULT 'LEGACY' COMMENT 'LEGACY=original delivery path, PRD_DRIVEN=mandatory validation of the confirmed version',
  `latest_version_no` INT NOT NULL DEFAULT 0 COMMENT 'Highest version number allocated, used for optimistic concurrent allocation',
  `content_language` VARCHAR(16) DEFAULT NULL COMMENT 'Language of generated content; NULL means not explicitly chosen',
  `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_design_workitem` (`workspace_id`, `workitem_id`),
  KEY `idx_prd_design_repo` (`workspace_id`, `target_repo_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item PRD design aggregate root';

-- Design version: structured data is the source of truth; HTML is its deterministic rendering
CREATE TABLE IF NOT EXISTS `prd_design_version` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `design_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning design',
  `version_no` INT NOT NULL COMMENT 'Version number, increasing from 1',
  `status` VARCHAR(24) NOT NULL COMMENT 'DRAFT/PENDING_REVIEW/CONFIRMED',
  `source_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Version this one derives from; empty for the first version',
  `design_json` LONGTEXT NOT NULL COMMENT 'Versioned structured design data (single source of truth)',
  `design_sha256` CHAR(64) NOT NULL COMMENT 'sha256 of design_json, used for confirmation and delivery validation',
  `html_oss_ref` VARCHAR(512) DEFAULT NULL COMMENT 'Object storage reference of the rendered HTML PRD',
  `html_sha256` CHAR(64) DEFAULT NULL COMMENT 'sha256 of the HTML content',
  `html_size` BIGINT DEFAULT NULL COMMENT 'HTML size in bytes',
  `renderer_version` VARCHAR(64) DEFAULT NULL COMMENT 'HTML renderer version',
  `summary` VARCHAR(1024) DEFAULT NULL COMMENT 'Content summary',
  `change_summary` VARCHAR(2048) DEFAULT NULL COMMENT 'Change summary relative to the source version',
  `requirement_count` INT DEFAULT NULL COMMENT 'Number of requirement items',
  `open_question_count` INT DEFAULT NULL COMMENT 'Number of unresolved pending-confirmation questions',
  `blocking_question_count` INT DEFAULT NULL COMMENT 'Number of unresolved blocking questions',
  `ai_session_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Generation task that produced this version',
  `confirmed_by` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Confirmer',
  `confirmed_at` DATETIME(3) DEFAULT NULL COMMENT 'Confirmation time',
  `confirmed_sha256` CHAR(64) DEFAULT NULL COMMENT 'Content digest bound at confirmation',
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  `deleted_at` DATETIME(3) DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_version` (`workspace_id`, `design_id`, `version_no`),
  KEY `idx_prd_version_design` (`workspace_id`, `design_id`, `status`),
  KEY `idx_prd_version_session` (`workspace_id`, `ai_session_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD design version';

-- Requirement acceptance results: implementation results and evidence written back per stable requirement key of the frozen PRD
CREATE TABLE IF NOT EXISTS `prd_requirement_acceptance` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning work item',
  `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Delivery that produced this result',
  `design_version_id` BIGINT UNSIGNED NOT NULL COMMENT 'Frozen design version',
  `requirement_key` VARCHAR(64) NOT NULL COMMENT 'Stable requirement key, unchanged across versions',
  `implementation` VARCHAR(24) NOT NULL COMMENT 'IMPLEMENTED/PARTIAL/NOT_IMPLEMENTED',
  `verdict` VARCHAR(24) NOT NULL COMMENT 'PASSED/FAILED/NOT_VERIFIED/NOT_APPLICABLE',
  `note` VARCHAR(2048) DEFAULT NULL COMMENT 'Deviations, blockers, leftover issues and their reasons',
  `not_applicable_reason` VARCHAR(1024) DEFAULT NULL COMMENT 'Reason that must be provided when not applicable',
  `evidence_json` JSON DEFAULT NULL COMMENT 'Evidence references: code/MR/screenshots/tests/preview links',
  `reported_at` DATETIME(3) DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_acceptance` (`workspace_id`, `dispatch_id`, `requirement_key`),
  KEY `idx_prd_acceptance_workitem` (`workspace_id`, `workitem_id`, `id`),
  KEY `idx_prd_acceptance_version` (`workspace_id`, `design_version_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD requirement acceptance results';

-- Delivery binding: pins the confirmed version used by the dispatch at first packaging; retries and recovery must reuse it
CREATE TABLE IF NOT EXISTS `prd_delivery_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item',
  `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated delivery',
  `design_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design aggregate root',
  `design_version_id` BIGINT UNSIGNED NOT NULL COMMENT 'Pinned design version',
  `version_no` INT NOT NULL COMMENT 'Pinned version number',
  `design_sha256` CHAR(64) NOT NULL COMMENT 'Pinned content digest',
  `html_sha256` CHAR(64) DEFAULT NULL COMMENT 'Pinned HTML digest',
  `target_repo_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target repository',
  `target_profile_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target app profile',
  `target_app_root` VARCHAR(512) DEFAULT NULL COMMENT 'Target app root directory',
  `target_commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Probed commit',
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_binding_dispatch` (`workspace_id`, `dispatch_id`),
  KEY `idx_prd_binding_workitem` (`workspace_id`, `workitem_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD delivery freeze binding';
