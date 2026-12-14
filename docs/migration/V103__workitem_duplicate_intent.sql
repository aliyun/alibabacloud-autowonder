-- 56680 Duplicate work item detection: global feature switch and detection task table.
-- Both are additive changes; a missing setting is equivalent to off, and historical work items are not back-scanned.
CREATE TABLE IF NOT EXISTS `platform_feature_switch` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `switch_key`   VARCHAR(64)     NOT NULL COMMENT 'Fixed semantic key, e.g. duplicateWorkitemIntentEnabled',
  `enabled`      TINYINT         NOT NULL DEFAULT 0,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_feature_switch_key` (`switch_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Platform-level feature switch';

CREATE TABLE IF NOT EXISTS `workitem_duplicate_check` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `operator_id`        BIGINT UNSIGNED NOT NULL COMMENT 'Operator who initiated the check; also the notification recipient',
  `workitem_id`        BIGINT UNSIGNED DEFAULT NULL COMMENT 'NULL means a pre-check on an unsubmitted draft',
  `form_request_id`    VARCHAR(64)     DEFAULT NULL COMMENT 'Frontend form session identifier, used for request deduplication',
  `title`              VARCHAR(200)    NOT NULL,
  `title_fingerprint`  CHAR(64)        NOT NULL COMMENT 'SHA-256 of the normalized title',
  `exclude_workitem_id` BIGINT UNSIGNED DEFAULT NULL,
  `candidate_since`    DATETIME(3)     NOT NULL COMMENT 'Start of the candidate window, fixed at creation',
  `candidate_total`    INT             NOT NULL DEFAULT 0,
  `next_batch_index`   INT             NOT NULL DEFAULT 0,
  `request_id`         VARCHAR(64)     DEFAULT NULL COMMENT 'Chief invocation identifier for the current batch',
  `status`             VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/RUNNING/SUCCEEDED/FAILED/CANCELED/SKIPPED',
  `match_json`         TEXT            DEFAULT NULL COMMENT '[{"id":..,"reason":..}]',
  `error`              VARCHAR(128)    DEFAULT NULL,
  `deadline_at`        DATETIME(3)     DEFAULT NULL,
  `lease_until`        DATETIME(3)     DEFAULT NULL,
  `attempt`            INT             NOT NULL DEFAULT 0,
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_duplicate_check_scan` (`status`, `deadline_at`, `id`),
  KEY `idx_duplicate_check_owner` (`tenant_id`, `operator_id`, `form_request_id`, `title_fingerprint`),
  KEY `idx_duplicate_check_workitem` (`tenant_id`, `workitem_id`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Duplicate work item detection task';
