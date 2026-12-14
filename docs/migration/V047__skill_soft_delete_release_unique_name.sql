-- Fix: after a skill is soft-deleted it still occupies the unique key uk_type_name(tenant_id, type, name),
-- so re-uploading/creating a skill with the same name after deletion hits a unique-key conflict.
--
-- New convention: on soft delete, set name to the tombstone value '#deleted-<id>' to release the name placeholder (see SkillDao.xml softDelete).
-- This migration clears the name placeholders of legacy soft-deleted rows and stays compatible with the production unique key (uk_type_name does not include is_deleted and remains unchanged).
UPDATE `skill` SET `name` = CONCAT('#deleted-', `id`) WHERE `is_deleted` = 1;
