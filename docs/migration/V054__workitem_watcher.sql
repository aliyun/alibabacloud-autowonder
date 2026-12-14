-- V054__workitem_watcher.sql
-- Work item human watcher relations: non-owners can subscribe to work item progress. Independent of owner/creator/@/agent assignment.
CREATE TABLE IF NOT EXISTS `workitem_watcher` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item ID',
  `user_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Watcher user ID',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workitem_watcher` (`tenant_id`, `workitem_id`, `user_id`),
  KEY `idx_workitem_watcher_user` (`tenant_id`, `user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item human watcher relations';
