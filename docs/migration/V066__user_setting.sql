-- User-level preference settings (global table, same domain as `user`, no workspace isolation).
-- Execute manually before releasing the code; the migration does not run automatically.
-- The first consumer is the send-mode preference of the requirement clarification panel (setting_key = 'clarification_send_mode');
-- the schema stays a generic key-value store so any future user-level preference reuses the same table without new columns.
CREATE TABLE IF NOT EXISTS `user_setting` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`      BIGINT UNSIGNED NOT NULL COMMENT 'Owning user (user.id)',
  `setting_key`  VARCHAR(128)    NOT NULL COMMENT 'Setting key, e.g. clarification_send_mode',
  `value_json`   JSON            DEFAULT NULL COMMENT 'Setting value (JSON; supports simple values and complex structures)',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_setting` (`user_id`, `setting_key`),
  KEY `idx_user_setting_user` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='User-level preference settings (global)';
