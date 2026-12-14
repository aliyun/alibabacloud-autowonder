-- Work item same-intent detection: single-pass full title analysis (optimization #56680).
-- Additive/compatible changes only; does not rewrite the V075 historical migration and does not delete historical terminal-state records.
-- MySQL does not support ADD COLUMN IF NOT EXISTS; check existence via information_schema before executing, safe to re-run.

-- 1. Fixed candidate snapshot: persisted after the first query, never replaceable afterwards.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workitem_duplicate_check'
      AND COLUMN_NAME = 'candidate_snapshot_json') = 0,
  'ALTER TABLE `workitem_duplicate_check` ADD COLUMN `candidate_snapshot_json` MEDIUMTEXT DEFAULT NULL COMMENT ''Fixed candidate snapshot [{"id":1,"title":".."}]'' AFTER `candidate_total`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. Marker for model conversations pending best-effort cancellation after timeout; cancellation does not wait for ACK.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workitem_duplicate_check'
      AND COLUMN_NAME = 'cancel_pending') = 0,
  'ALTER TABLE `workitem_duplicate_check` ADD COLUMN `cancel_pending` TINYINT NOT NULL DEFAULT 0 COMMENT ''1=model conversation pending best-effort cancellation'' AFTER `error`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. Result JSON aligned with the application-side 65,536-byte output cap, avoiding TEXT overflow.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workitem_duplicate_check'
      AND COLUMN_NAME = 'match_json' AND DATA_TYPE <> 'mediumtext') > 0,
  'ALTER TABLE `workitem_duplicate_check` MODIFY COLUMN `match_json` MEDIUMTEXT DEFAULT NULL COMMENT ''[{"id":..,"reason":..}]''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. Task title aligned with the work item title cap (work item title 256).
SET @sql := IF((SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workitem_duplicate_check'
      AND COLUMN_NAME = 'title' AND CHARACTER_MAXIMUM_LENGTH < 256) > 0,
  'ALTER TABLE `workitem_duplicate_check` MODIFY COLUMN `title` VARCHAR(256) NOT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. Associate conversations/results by stable requestId, and support reverse lookup to identify the detection conversation.
SET @sql := IF((SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'workitem_duplicate_check'
      AND INDEX_NAME = 'idx_duplicate_check_request') = 0,
  'ALTER TABLE `workitem_duplicate_check` ADD KEY `idx_duplicate_check_request` (`tenant_id`, `request_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
