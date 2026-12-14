-- Automatic collection of squad-level debug logs.
--
-- 1) squad.debug_log_enabled: squad-level switch, toggled on the squad management page;
-- 2) dispatch.debug_log_enabled: frozen at dispatch packaging time (1 if the agent belongs to any enabled squad);
--    the debug-log-upload issuing endpoint validates against it without re-querying the squad
--    (a mid-flight switch change does not affect already-created dispatches, i.e. "takes effect next round" semantics);
-- 3) debug_log: one row per dispatch round; the uk_dispatch unique key makes repeated requests/uploads idempotent.
--
-- Deployment order: this migration MUST be applied before releasing the new code (hard gate).
-- squad.debug_log_enabled is referenced by both dialects (legacy and source-aware);
-- dispatch.debug_log_enabled is read/written only by the source-aware dialect (automatically off under legacy).
-- Releasing code before migrating breaks the entire dispatch chain, not just squad editing:
--   the source-aware dialect's dispatch column list (the cols fragment in DispatchDao.xml) already references debug_log_enabled,
--   and that cols is shared by statements without databaseId such as findById/findByIdempotencyKey/listStuck/listByTenant/listOldestPendingByAgent
--   → under production (source-aware) every dispatch SELECT fails with Unknown column,
--   taking down dispatch, the dispatch list on work item details, and the recovery chain; squad editing fails too.
--   V037SchemaCapabilityDetector only probes the V037 column contract and does not know debug_log_enabled,
--   so without this migration it still reports SOURCE_AWARE and never falls back to legacy automatically.
-- Re-run risk: the two ALTER ADD COLUMN statements below have no information_schema guard; re-running raises 1060 Duplicate column;
--   the debug_log CREATE TABLE has IF NOT EXISTS and is re-entrant. Customer environments often lack schema migration history, so probe first:
--   SELECT COUNT(*) FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='squad' AND COLUMN_NAME='debug_log_enabled';
--   Run the ALTER only if the count is 0; if it is already 1, skip that ALTER and only create the missing debug_log table.

ALTER TABLE `squad`
  ADD COLUMN `debug_log_enabled` TINYINT NOT NULL DEFAULT 0 COMMENT 'Squad-level debug log collection switch' AFTER `status`;

ALTER TABLE `dispatch`
  ADD COLUMN `debug_log_enabled` TINYINT NOT NULL DEFAULT 0 COMMENT 'Frozen at packaging: whether this round collects full debug logs' AFTER `resume_mode`;

CREATE TABLE IF NOT EXISTS `debug_log` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `source_type`      VARCHAR(32)     NOT NULL COMMENT 'WORKITEM / SCHEDULED_TASK_RUN',
  `source_id`        BIGINT UNSIGNED NOT NULL COMMENT 'workitemId or scheduledTaskRunId',
  `dispatch_id`      BIGINT UNSIGNED NOT NULL,
  `agent_id`         BIGINT UNSIGNED NOT NULL,
  `agent_version_id` BIGINT UNSIGNED DEFAULT NULL,
  `run_no`           INT             NOT NULL COMMENT 'The n-th round of this agent under this source',
  `dispatch_status`  VARCHAR(32)     NOT NULL COMMENT 'SUCCEEDED / FAILED / TIMEOUT / CANCELED',
  `object_key`       VARCHAR(512)    NOT NULL COMMENT 'debug/{workitemId}/{roleCode}-run-{n}.log.gz or debug/scheduled-{scheduledTaskId}-run-{runId}/{roleCode}-run-{n}.log.gz',
  `size_bytes`       BIGINT          DEFAULT NULL COMMENT 'Actual size after gzip',
  `sha256`           VARCHAR(80)     DEFAULT NULL COMMENT 'Bare 64-char hex; may absorb the sha256: prefix form',
  `truncated`        TINYINT         NOT NULL DEFAULT 0,
  `upload_channel`   VARCHAR(16)     DEFAULT NULL COMMENT 'DIRECT / RELAY',
  `status`           VARCHAR(16)     NOT NULL COMMENT 'PENDING / UPLOADED / FAILED',
  `error_message`    VARCHAR(1024)   DEFAULT NULL,
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dispatch` (`dispatch_id`),
  UNIQUE KEY `uk_source_agent_run` (`source_type`, `source_id`, `agent_id`, `run_no`),
  KEY `idx_source` (`tenant_id`, `source_type`, `source_id`),
  KEY `idx_agent` (`tenant_id`, `agent_id`, `gmt_create`),
  KEY `idx_pending_reconcile` (`status`, `gmt_modified`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Squad debug log registry';
