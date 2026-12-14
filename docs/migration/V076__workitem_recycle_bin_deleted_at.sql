-- Community V076: Work item recycle bin (trash) capability — record soft-deletion time
-- Work item deletion is purely soft deletion (is_deleted=1); previously there was no deletion-time column, so sorting/filtering by deletion time was impossible.
-- Adds deleted_at: set to the current time on softDelete, reset to NULL on restore.
-- For legacy deleted work items deleted_at is NULL; display falls back to the DELETE event time.
ALTER TABLE `workitem`
    ADD COLUMN `deleted_at` DATETIME(3) DEFAULT NULL COMMENT 'Soft-deletion time (recycle bin sorting/filtering; NULL means not deleted)' AFTER `is_deleted`;

-- The recycle bin list queries is_deleted=1 per tenant and sorts by deleted_at descending
ALTER TABLE `workitem`
    ADD KEY `idx_recycled` (`tenant_id`, `is_deleted`, `deleted_at`);
