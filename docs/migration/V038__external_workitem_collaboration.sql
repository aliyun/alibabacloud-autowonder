-- AutoWonder external work item collaboration.
-- Migration version V038.
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.

CREATE TABLE IF NOT EXISTS `external_principal` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `provider` VARCHAR(32) NOT NULL COMMENT 'Source platform, e.g. AONE or JIRA',
  `subject_id` VARCHAR(128) NOT NULL COMMENT 'Stable subject ID on the source side',
  `display_name` VARCHAR(256) DEFAULT NULL COMMENT 'Display name on the source side',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_principal` (`provider`, `subject_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External platform identity principal';

ALTER TABLE `external_project_binding`
  ADD COLUMN `reconcile_cursor` VARCHAR(512) DEFAULT NULL COMMENT 'Batch reconciliation cursor for linked work items' AFTER `last_success_at`;

ALTER TABLE `external_workitem_link`
  ADD COLUMN `external_url` VARCHAR(1024) DEFAULT NULL COMMENT 'Original URL of the external work item' AFTER `workitem_id`,
  ADD COLUMN `source_status_id` VARCHAR(64) DEFAULT NULL COMMENT 'Source business status ID' AFTER `external_url`,
  ADD COLUMN `source_status_name` VARCHAR(128) DEFAULT NULL COMMENT 'Source business status name' AFTER `source_status_id`,
  ADD COLUMN `source_lifecycle` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Source lifecycle: ACTIVE, CLOSED, DELETED, or UNAVAILABLE' AFTER `source_status_name`,
  ADD COLUMN `reporter_principal_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Normalized identity principal of the requirement reporter' AFTER `source_lifecycle`,
  ADD COLUMN `business_owner_principal_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Normalized identity principal of the current business owner' AFTER `reporter_principal_id`,
  ADD COLUMN `principal_relations_json` JSON DEFAULT NULL COMMENT 'Identity participation relation groups defined by the source system' AFTER `business_owner_principal_id`,
  ADD COLUMN `last_sync_at` DATETIME(3) DEFAULT NULL COMMENT 'Last successful sync time of this work item' AFTER `last_sync_direction`,
  ADD COLUMN `sync_status` VARCHAR(32) NOT NULL DEFAULT 'HEALTHY' COMMENT 'Sync status: HEALTHY, DELAYED, or ACTION_REQUIRED' AFTER `last_sync_at`,
  ADD COLUMN `last_error_code` VARCHAR(64) DEFAULT NULL COMMENT 'Stable work-item-level error code' AFTER `sync_status`,
  ADD COLUMN `last_error` TEXT DEFAULT NULL COMMENT 'Sanitized work item sync error summary' AFTER `last_error_code`,
  ADD UNIQUE KEY `uk_external_workitem_scope` (`tenant_id`, `binding_id`, `external_workitem_id`),
  DROP INDEX `uk_external_workitem`,
  ADD KEY `idx_workitem_binding_reconcile` (`binding_id`, `id`);

ALTER TABLE `external_comment_link`
  ADD COLUMN `source_updated_at` DATETIME(3) DEFAULT NULL COMMENT 'Comment update time on the source side' AFTER `direction`,
  ADD COLUMN `source_status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Source comment status: ACTIVE or DELETED' AFTER `source_updated_at`,
  ADD COLUMN `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) AFTER `gmt_create`,
  ADD UNIQUE KEY `uk_external_comment_scope`
    (`tenant_id`, `binding_id`, `external_workitem_id`, `external_comment_id`),
  DROP INDEX `uk_external_comment`;
