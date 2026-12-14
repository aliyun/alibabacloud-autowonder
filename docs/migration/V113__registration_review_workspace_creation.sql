-- Self-service registration review and workspace creation permission (work item #58158).
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code; migrate first, then release the server and frontend.
--
-- Model:
--   user.status           adds value 2 = pending review (0 normal, 1 disabled/deactivated); historical accounts are not backfilled.
--   user.workspace_creation_granted  platform-level personal workspace creation grant bit, default 0; applies to existing and new users alike.
--   notification.scope    WORKSPACE (existing behavior, default) or PLATFORM; platform-level notifications have tenant_id fixed at 0.
--   workspace_creation_request  workspace creation permission requests; the pending_marker unique key guarantees only one pending request per user,
--                         set to NULL after processing so a later revocation can be followed by a new request.
--
-- Re-runs: columns are checked against information_schema before being added; CREATE TABLE has IF NOT EXISTS, safe to re-run.

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `user` ADD COLUMN `workspace_creation_granted` TINYINT NOT NULL DEFAULT 0 COMMENT ''0 not individually granted / 1 platform admin has granted workspace creation'' AFTER `is_admin`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'workspace_creation_granted'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `notification` ADD COLUMN `scope` VARCHAR(16) NOT NULL DEFAULT ''WORKSPACE'' COMMENT ''WORKSPACE in-workspace notification / PLATFORM platform-level notification'' AFTER `tenant_id`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification' AND COLUMN_NAME = 'scope'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `notification` ADD KEY `idx_recipient_scope` (`recipient_id`, `scope`, `status`, `gmt_create`)',
    'SELECT 1')
  FROM information_schema.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notification' AND INDEX_NAME = 'idx_recipient_scope'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS `workspace_creation_request` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`        BIGINT UNSIGNED NOT NULL COMMENT 'Requester',
  `status`         VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING / FULFILLED',
  `pending_marker` TINYINT         DEFAULT 1 COMMENT '1 while pending, set to NULL after processing; the unique key limits each user to one pending request',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_pending` (`user_id`, `pending_marker`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace creation permission request';
