-- Digital worker tags (system + custom). Apply before deploying the tag endpoints:
-- GET /api/agents and GET /api/agents/{id} read this table for every worker.
-- CREATE TABLE IF NOT EXISTS keeps the migration repeatable; removing a tag deletes its row.
CREATE TABLE IF NOT EXISTS `asset_tag` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `asset_type`  VARCHAR(32)     NOT NULL DEFAULT 'AGENT' COMMENT 'Asset type: AGENT; extensible to MEMORY etc. in the future',
  `asset_id`    BIGINT UNSIGNED NOT NULL COMMENT 'Asset id; AGENT maps to agent.id',
  `tag_type`    VARCHAR(16)     NOT NULL COMMENT 'SYSTEM / CUSTOM',
  `tag_code`    VARCHAR(64)     DEFAULT NULL COMMENT 'Stable code for system tags; NULL for custom tags',
  `tag_name`    VARCHAR(64) COLLATE utf8mb4_bin NOT NULL COMMENT 'System tags store the code; custom tags store user-entered text',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `creator_id`  BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant_asset_tag` (`tenant_id`, `asset_type`, `asset_id`, `tag_type`, `tag_name`),
  KEY `idx_tenant_asset` (`tenant_id`, `asset_type`, `asset_id`),
  KEY `idx_tenant_type_name` (`tenant_id`, `asset_type`, `tag_type`, `tag_name`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Asset tags (agent system tags and custom tags)';
