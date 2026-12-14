-- V068: Project-level capability categories (work item 55376)
-- Category definitions are separated from asset associations: asset_category stores only tree nodes, asset_category_ref stores asset tagging;
-- the asset_type dimension is reserved so future asset types such as memory can reuse the same category tree; this release only onboards SKILL capability assets.
CREATE TABLE IF NOT EXISTS `asset_category` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL COMMENT 'Project/workspace ownership; reuses the existing platform isolation boundary',
  `parent_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'Parent category id; NULL means a top-level category',
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Category name; duplicates are not allowed among siblings (under the same parent)',
  `description`  VARCHAR(2048)   DEFAULT NULL COMMENT 'Category description (optional)',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant_parent_name` (`tenant_id`, `parent_id`, `name`),
  KEY `idx_tenant_parent` (`tenant_id`, `parent_id`, `is_deleted`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Project-level asset category tree node';

CREATE TABLE IF NOT EXISTS `asset_category_ref` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `asset_type`   VARCHAR(32)     NOT NULL DEFAULT 'SKILL' COMMENT 'Asset type: SKILL (capability); extensible to MEMORY etc. in the future',
  `asset_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Asset id; SKILL assets map to skill.id',
  `category_id`  BIGINT UNSIGNED NOT NULL COMMENT 'Primary category asset_category.id; at most one active association per asset',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant_asset` (`tenant_id`, `asset_type`, `asset_id`),
  KEY `idx_tenant_category` (`tenant_id`, `category_id`, `is_deleted`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Primary category association between assets and categories (one category per asset; physical deletion removes the tag)';
