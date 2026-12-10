-- New-workspace Chief initialization guide: creator eligibility and four-stage progress (global table, located by workspace_id + user_id).
-- Same domain as `user_setting`: the tenant interceptor does not append tenant_id; reads/writes always carry workspace_id and user_id.
-- On workspace creation only one PENDING record is written for the creator; old workspaces and invited members have no record, so no retroactive popup.
-- conversation_id / client_message_id support recovery after a successful send: retries never re-send an already-accepted message.
-- Execute manually before releasing the code; the migration does not run automatically.
CREATE TABLE IF NOT EXISTS `workspace_guide_progress` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id`       BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (workspace.id)',
  `user_id`            BIGINT UNSIGNED NOT NULL COMMENT 'User being guided; only the workspace creator is registered',
  `status`             VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/IN_PROGRESS/SKIPPED/COMPLETED',
  `stage`              TINYINT         NOT NULL DEFAULT 1 COMMENT 'Four stages 1-4',
  `substep`            TINYINT         NOT NULL DEFAULT 0 COMMENT 'Six substeps of stage 1, 0-5',
  `conversation_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'Chief conversation associated with this guide',
  `client_message_id`  VARCHAR(64)     DEFAULT NULL COMMENT 'Deduplication identifier of the initialization prompt, reused on retries',
  `version`            INT             NOT NULL DEFAULT 0 COMMENT 'Optimistic-lock version, preventing multiple tabs from overwriting each other',
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`         BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`        BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workspace_guide` (`workspace_id`, `user_id`),
  KEY `idx_workspace_guide_user` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='New-workspace Chief initialization guide eligibility and progress';
