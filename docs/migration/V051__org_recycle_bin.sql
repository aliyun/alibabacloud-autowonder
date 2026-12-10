-- Workspace logical deletion + recycle bin + recreating the same name after deletion (F2/F3/F4).
--
-- 1) active_name_key (D2): name uniqueness narrows from "all rows" to "active rows".
--    MySQL unique keys allow multiple NULLs, so soft delete sets active_name_key to NULL to release the name,
--    while name is kept as-is for recycle bin display and restore.
--    Concurrent same-name creation is guarded by uk_active_name as a fallback: only one winner; the rest get a unique-key conflict.
-- 2) deleted_at / deleted_by: the recycle bin list sorts by deleted_at DESC and shows who deleted it and when.
ALTER TABLE `org`
    ADD COLUMN `active_name_key` VARCHAR(128) DEFAULT NULL COMMENT 'Active name key; set to NULL after soft delete to release the name placeholder' AFTER `name`,
    ADD COLUMN `deleted_at`      DATETIME(3)  DEFAULT NULL COMMENT 'Logical deletion time' AFTER `is_deleted`,
    ADD COLUMN `deleted_by`      BIGINT UNSIGNED DEFAULT NULL COMMENT 'user_id of whoever performed the logical deletion' AFTER `deleted_at`;

-- Legacy data backfill: active rows occupy the name; deleted rows release it.
UPDATE `org` SET `active_name_key` = `name` WHERE `is_deleted` = 0;
UPDATE `org` SET `active_name_key` = NULL  WHERE `is_deleted` = 1;

-- Unique key migration: uk_name(name) -> uk_active_name(active_name_key).
ALTER TABLE `org`
    DROP INDEX `uk_name`,
    ADD UNIQUE KEY `uk_active_name` (`active_name_key`);

-- Recycle bin pagination scans by (is_deleted, deleted_at DESC, id DESC) to avoid a full-table sort.
ALTER TABLE `org`
    ADD KEY `idx_org_recycle_bin` (`is_deleted`, `deleted_at`, `id`);
