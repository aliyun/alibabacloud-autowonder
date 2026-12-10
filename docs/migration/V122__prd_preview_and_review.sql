-- PRD live preview and design review
-- Run this migration on existing databases. New databases use docs/autowonder-schema.sql.

CREATE TABLE IF NOT EXISTS `prd_design_runtime` (
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item ID',
  `conversation_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  `executor_id` BIGINT UNSIGNED NOT NULL COMMENT 'ID of the executor running the preview',
  `turn_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation turn ID this report belongs to',
  `dispatch_attempt` INT NOT NULL COMMENT 'Dispatch attempt number of the turn',
  `source_key` VARCHAR(128) NOT NULL COMMENT 'Identifier of the design source project and target configuration',
  `directory` VARCHAR(1024) NOT NULL COMMENT 'Design project directory on the executor',
  `status` VARCHAR(16) NOT NULL DEFAULT 'STARTING' COMMENT 'Running status of the design project',
  `port` INT DEFAULT NULL COMMENT 'Port Vite actually listens on',
  `route` VARCHAR(2048) NOT NULL DEFAULT '/' COMMENT 'Business route entered for the preview',
  `error` VARCHAR(2048) DEFAULT NULL COMMENT 'Reason the design project failed to run',
  `revision` BIGINT NOT NULL DEFAULT 0 COMMENT 'Design preview revision number',
  `report_sequence` INT NOT NULL DEFAULT 0 COMMENT 'Status report sequence within the same dispatch attempt',
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Record last modification time',
  PRIMARY KEY (`workspace_id`, `conversation_id`),
  KEY `idx_prd_runtime_workitem` (`workspace_id`, `workitem_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Product and interaction design project running status';

CREATE TABLE IF NOT EXISTS prd_review_share (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT 'Share record ID',
  workspace_id BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  workitem_id BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item ID',
  conversation_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  source_key VARCHAR(128) NOT NULL COMMENT 'Identifier of the design source project and target configuration',
  token VARCHAR(64) NOT NULL COMMENT 'Access identifier used by the share link',
  enabled TINYINT NOT NULL DEFAULT 1 COMMENT 'Share enabled flag; 1 means enabled',
  version INT NOT NULL DEFAULT 1 COMMENT 'Share authorization version, used to invalidate old grants',
  creator_id BIGINT UNSIGNED NOT NULL COMMENT 'Creator user ID',
  UNIQUE KEY uk_review_share_scope(workspace_id,conversation_id,source_key),
  UNIQUE KEY uk_review_share_token(token)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PRD design review share link';

CREATE TABLE IF NOT EXISTS prd_review_preview_grant (
  token_hash CHAR(64) NOT NULL PRIMARY KEY COMMENT 'SHA-256 hex digest of the preview grant token',
  kind VARCHAR(16) NOT NULL COMMENT 'Grant type, distinguishing one-time entry codes from preview sessions',
  share_id BIGINT UNSIGNED NOT NULL COMMENT 'Associated share record ID; 0 for member previews',
  share_version INT NOT NULL COMMENT 'Share record version at grant issuance',
  user_id BIGINT UNSIGNED NOT NULL COMMENT 'User ID associated with the grant',
  binding_id VARCHAR(100) NOT NULL COMMENT 'Platform preview entry binding identifier',
  expires_at DATETIME(3) NOT NULL COMMENT 'Grant expiration time',
  consumed TINYINT NOT NULL DEFAULT 0 COMMENT 'One-time entry code usage flag; 1 means used',
  KEY idx_preview_expiry(expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Short-lived grants for PRD live preview';

CREATE TABLE IF NOT EXISTS prd_review_tunnel (
  workspace_id BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  conversation_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  executor_id BIGINT UNSIGNED NOT NULL COMMENT 'ID of the executor running the preview',
  turn_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation turn ID this report belongs to',
  dispatch_attempt INT NOT NULL COMMENT 'Dispatch attempt number of the turn',
  report_sequence INT NOT NULL COMMENT 'Status report sequence within the same dispatch attempt',
  binding_id VARCHAR(100) NOT NULL COMMENT 'Platform preview entry binding identifier',
  status VARCHAR(16) NOT NULL COMMENT 'Connection status last reported by the preview entry',
  PRIMARY KEY(workspace_id,conversation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PRD preview entry registration and status reporting';

CREATE TABLE IF NOT EXISTS prd_review_comment (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT 'Review comment ID',
  workspace_id BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  workitem_id BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item ID',
  conversation_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  source_key VARCHAR(128) NOT NULL COMMENT 'Identifier of the design source project and target configuration',
  runtime_revision BIGINT NOT NULL COMMENT 'Design preview revision number when the comment was posted',
  route_path VARCHAR(2048) NOT NULL COMMENT 'Preview page route the comment is associated with',
  selector VARCHAR(1000) NOT NULL COMMENT 'Selector of the page element the comment is anchored to',
  element_json TEXT NOT NULL COMMENT 'JSON describing the anchored element and its location',
  comment_text TEXT NOT NULL COMMENT 'Review comment body',
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'Comment handling status',
  creator_id BIGINT UNSIGNED NOT NULL COMMENT 'Creator user ID',
  client_id VARCHAR(100) NOT NULL COMMENT 'Client request identifier, used for comment deduplication',
  version INT NOT NULL DEFAULT 0 COMMENT 'Comment record version, used for concurrent update validation',
  is_deleted TINYINT NOT NULL DEFAULT 0 COMMENT 'Logical deletion flag; 1 means deleted',
  last_sent_turn_id BIGINT UNSIGNED DEFAULT NULL COMMENT 'Conversation turn ID when the comment was last sent to the design assistant',
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Comment creation time',
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Record last modification time',
  UNIQUE KEY uk_review_comment_replay(workspace_id,conversation_id,source_key,creator_id,client_id),
  KEY idx_review_comments(workspace_id,workitem_id,conversation_id,is_deleted,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PRD design review comments';
