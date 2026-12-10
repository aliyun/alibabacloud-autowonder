-- Startup self-healing may have already applied the same ALTER; the three definitions are always added in one statement.
SET @prd_review_slug_ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE prd_design
      ADD COLUMN review_slug VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin COMMENT ''English name for public sharing'',
      ADD COLUMN review_share_id BIGINT UNSIGNED DEFAULT NULL COMMENT ''Share record bound to the English name'',
      ADD UNIQUE KEY uk_prd_design_review_slug (review_slug)',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'prd_design' AND COLUMN_NAME = 'review_slug'
);
PREPARE stmt FROM @prd_review_slug_ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
