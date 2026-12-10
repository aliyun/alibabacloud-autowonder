CREATE TABLE IF NOT EXISTS `task_data_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL,
  `namespace` VARCHAR(128) NOT NULL COMMENT 'Business namespace, defined by the script',
  `record_key` VARCHAR(256) NOT NULL COMMENT 'Business record key, defined by the script',
  `owner_workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'The work item that wrote this record',
  `value_json` JSON NOT NULL COMMENT 'Business data; structure maintained by the script',
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_task_data_record` (`workspace_id`, `namespace`, `record_key`),
  KEY `idx_task_data_list` (`workspace_id`, `namespace`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='General workspace task data records';
