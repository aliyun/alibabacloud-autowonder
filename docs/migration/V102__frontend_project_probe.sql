-- =============================================================================
-- V102 — Frontend project probing: probe tasks and profile snapshots
-- =============================================================================
-- Background: the PRD design capability must first identify the target frontend application
--      from the repositories configured in the current workspace (the repo + commit + app root triple),
--      and persist the probe conclusions together with their evidence.
--
-- Change type: new tables (no data migration, no legacy data upgrade)
-- Affected objects: frontend_project_probe, frontend_project_profile (both new tables)
-- Compatibility: purely additive. Existing tables and delivery paths are unaffected; without this migration,
--        FrontendProjectSchemaBootstrap self-heals by creating the tables at startup (see the class comment).
--
-- Idempotency: uses CREATE TABLE IF NOT EXISTS, re-runnable.
-- Ordering: Community assigns each migration a unique increasing version; execute per docs/migration/README.md.
-- =============================================================================

-- Probe task: persisted async task; state recoverable after refresh/reconnect
CREATE TABLE IF NOT EXISTS `frontend_project_probe` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `repo_id` BIGINT UNSIGNED NOT NULL COMMENT 'Repository being probed',
  `status` VARCHAR(24) NOT NULL COMMENT 'QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELED',
  `detector_version` VARCHAR(64) NOT NULL COMMENT 'Detector version; part of the profile cache key',
  `branch` VARCHAR(255) DEFAULT NULL COMMENT 'Branch actually probed',
  `commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Commit SHA actually detected; empty on failure',
  `candidate_count` INT DEFAULT NULL COMMENT 'Number of candidate frontend applications identified',
  `error` VARCHAR(1000) DEFAULT NULL COMMENT 'Failure reason (truncated)',
  `node_id` VARCHAR(64) DEFAULT NULL COMMENT 'Executing node, used for stuck-task compensation',
  `started_at` DATETIME(3) DEFAULT NULL,
  `finished_at` DATETIME(3) DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_probe_repo` (`workspace_id`, `repo_id`, `id`),
  KEY `idx_probe_status` (`workspace_id`, `status`, `gmt_modified`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Frontend project probe task';

-- Profile snapshot: cached by repo + commit + app root + detector version; historical snapshots are immutable
CREATE TABLE IF NOT EXISTS `frontend_project_profile` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `repo_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning repository',
  `probe_id` BIGINT UNSIGNED NOT NULL COMMENT 'Probe task that produced this profile',
  `branch` VARCHAR(255) DEFAULT NULL,
  `commit_sha` VARCHAR(64) NOT NULL COMMENT 'Commit the profile corresponds to',
  `app_root` VARCHAR(512) NOT NULL COMMENT 'App root directory (relative to the repo root); the repo root is .',
  `app_root_hash` CHAR(64) NOT NULL COMMENT 'sha256 of app_root, used for a fixed-length unique key',
  `package_name` VARCHAR(255) DEFAULT NULL COMMENT 'name from package.json',
  `detector_version` VARCHAR(64) NOT NULL COMMENT 'Detector version',
  `profile_json` JSON NOT NULL COMMENT 'Tech stack and engineering constraints; facts/inferences/unknowns',
  `evidence_json` JSON NOT NULL COMMENT 'Evidence: conclusion + source file paths',
  `looks_like_library` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Inferred to be a component library rather than a standalone app',
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_profile` (`workspace_id`, `repo_id`, `commit_sha`, `app_root_hash`, `detector_version`),
  KEY `idx_profile_repo` (`workspace_id`, `repo_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Frontend project profile snapshot';
