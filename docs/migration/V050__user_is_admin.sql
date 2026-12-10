-- Platform admin flag (D3): no new RBAC tables; add is_admin directly on user.
-- Semantics: users with is_admin = 1 are platform admins and can view/restore recycle bin records of all workspaces.
--
-- Upgrade convention: promote "the first active user in the system" to platform admin, consistent with
-- SystemAdminService's existing isFirstActiveUser semantics, so someone can still manage the recycle bin after upgrade.
ALTER TABLE `user`
    ADD COLUMN `is_admin` TINYINT NOT NULL DEFAULT 0 COMMENT '0 regular user / 1 platform admin' AFTER `status`;

UPDATE `user`
SET `is_admin` = 1
WHERE `is_deleted` = 0 AND `status` = 0
ORDER BY `id` ASC
LIMIT 1;
