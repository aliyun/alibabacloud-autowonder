-- Executor one-click update / auto upgrade: upgrade task table
-- (The auto-upgrade switch is a global deployment setting that needs no runtime changes; it lives under autowonder.runtime in application.yml and is not persisted to the database)
-- (Executor-reported versions are Redis presence state (exec:version:{id}, TTL 90s, renewed by heartbeat) and are not persisted to the database)
CREATE TABLE IF NOT EXISTS `executor_update_task` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`       BIGINT UNSIGNED NOT NULL,
  `executor_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Target executor',
  `request_id`      VARCHAR(64)     NOT NULL COMMENT 'Upgrade command correlation ID; client idempotency key',
  `current_version` VARCHAR(64)     DEFAULT NULL COMMENT 'Last version reported by the executor when the task was created',
  `target_version`  VARCHAR(64)     NOT NULL COMMENT 'Target version (global recommended version)',
  `status`          VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/DRAINING/UPDATING/SUCCESS/FAILED',
  `attempt_count`   INT             NOT NULL DEFAULT 0 COMMENT 'Number of upgrade attempts already executed',
  `max_attempts`    INT             NOT NULL DEFAULT 3,
  `next_attempt_at` DATETIME(3)     DEFAULT NULL COMMENT 'Deadline for this attempt; if no client report arrives by then, it counts as one failure',
  `delivered_at`    DATETIME(3)     DEFAULT NULL COMMENT 'Time the upgrade command was last delivered; NULL means still waiting for delivery',
  `last_error`      VARCHAR(1024)   DEFAULT NULL COMMENT 'Reason for the most recent failure',
  `source`          VARCHAR(16)     NOT NULL DEFAULT 'MANUAL' COMMENT 'MANUAL/BATCH/AUTO',
  `requested_by`    BIGINT UNSIGNED DEFAULT NULL,
  `requested_at`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completed_at`    DATETIME(3)     DEFAULT NULL,
  `gmt_create`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`      BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`     BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`      TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_request` (`request_id`),
  KEY `idx_executor` (`tenant_id`, `executor_id`, `is_deleted`),
  KEY `idx_status_next_attempt` (`status`, `next_attempt_at`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Executor upgrade task';
