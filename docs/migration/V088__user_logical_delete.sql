-- Platform admin "User management" — logical deletion and restore:
--   1) four new nullable columns on user: on deletion, snapshot the original username/email into deleted_username/deleted_email,
--      rewrite username to #deleted-{id} and set email to NULL to release the unique-key occupation (unique indexes allow multiple NULLs),
--      so the username/email can be re-registered by others; deleted_at/deleted_by record the deletion time and operator (self-deactivation means the user themselves).
--   2) legacy cooling-off users (applied but not revoked, status = 0) are migrated to logical deletion in one pass, with the same field matrix as runtime deletion;
--      already-anonymized users (status = 1, password_hash = 'DEACTIVATED') stay as they are: read-only display, not recoverable, not migrated.
--   3) runtime deletion also soft-deletes org_member / user_im_identity (so deleted users are no longer counted as workspace members/admins);
--      the migration script performs the same cleanup for legacy cooling-off users.
-- Idempotency: the ALTER is one-time DDL; the three UPDATEs are re-runnable — ①'s condition only looks at cooling-off fields and is_deleted,
--   so on re-run the affected rows already have is_deleted = 1 and no longer match; ②③ use is_deleted = 1 / m.is_deleted = 0 as idempotency guards.
-- Execution order: ALTER → ① → ② → ③.

ALTER TABLE `user`
  ADD COLUMN `deleted_username` VARCHAR(64)     DEFAULT NULL COMMENT 'Original username preserved on logical deletion (for display/restore; the username unique-key occupation has been released)' AFTER `is_deleted`,
  ADD COLUMN `deleted_email`    VARCHAR(128)    DEFAULT NULL COMMENT 'Original email preserved on logical deletion (restored on recovery)' AFTER `deleted_username`,
  ADD COLUMN `deleted_at`       DATETIME(3)     DEFAULT NULL COMMENT 'Logical deletion time (detail display only)' AFTER `deleted_email`,
  ADD COLUMN `deleted_by`       BIGINT UNSIGNED DEFAULT NULL COMMENT 'user_id of the logical-deletion operator (the admin for admin deletion, the user themselves for self-deactivation)' AFTER `deleted_at`;

-- ① Convert cooling-off users to logical deletion (operator = the user themselves; same matrix as runtime deletion)
UPDATE `user`
SET deleted_username = username,
    username = CONCAT('#deleted-', id),
    deleted_email = email,
    email = NULL,
    deleted_at = NOW(3),
    deleted_by = id,
    deactivated_at = NULL,
    cooling_off_expires_at = NULL,
    deactivation_revoked_at = NULL,
    is_deleted = 1,
    gmt_modified = NOW(3)
WHERE is_deleted = 0
  AND status = 0
  AND deactivated_at IS NOT NULL
  AND cooling_off_expires_at IS NOT NULL
  AND deactivation_revoked_at IS NULL;

-- ② Clean up their workspace memberships (consistent with runtime deletion, avoiding ghost members/admins)
UPDATE org_member m
JOIN `user` u ON u.id = m.user_id
SET m.is_deleted = 1,
    m.modifier_id = m.user_id,
    m.gmt_modified = NOW(3)
WHERE u.is_deleted = 1
  AND m.is_deleted = 0;

-- ③ Clean up their IM employee identities
UPDATE user_im_identity i
JOIN `user` u ON u.id = i.user_id
SET i.is_deleted = 1,
    i.modifier_id = i.user_id,
    i.version = i.version + 1
WHERE u.is_deleted = 1
  AND i.is_deleted = 0;
