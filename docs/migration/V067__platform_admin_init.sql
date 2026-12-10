-- One-time platform admin initialization migration (companion work item: unify platform admin permissions).
--
-- Background: the old implementation had two pieces of runtime logic granting admin by registration order —
--   1) the "first active user" fallback in SystemAdminService.isSystemAdmin;
--   2) the self-healing in SystemAdminBootstrap that "promotes the first active user if no admin exists" on every startup.
-- They let the first active user regain platform privileges after a restart/re-upgrade even if user.is_admin had been revoked.
--
-- This migration creates the platform_admin_init completion-marker table. The startup migration logic
-- (see SystemAdminService.ensurePlatformAdminInitialized) has the following semantics; this file is for ops verification
-- and manual execution reference:
--   * marker row already exists (initialized=1) → no grants at all (revocation is irreversible);
--   * no marker and some user already has is_admin=1 → keep the existing list, only write the marker;
--   * no marker and no user has is_admin=1 → make the first active user the platform admin and write the marker.
-- Migration failures are explicitly reported as ERROR logs and are not masked by runtime self-healing.
--
-- Fresh installs do not need this migration: the first registered user is initialized as platform admin via UserService.register.
CREATE TABLE IF NOT EXISTS `platform_admin_init` (
  `id`          TINYINT NOT NULL PRIMARY KEY,
  `initialized` TINYINT NOT NULL DEFAULT 0 COMMENT '0 not completed / 1 initialization migration completed'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Completion marker for the one-time platform admin initialization migration';

-- For manual execution by ops: confirm the platform admin list first, then write the completion marker.
-- UPDATE `user` SET `is_admin` = 1 WHERE `id` = <platform admin user ID>;
INSERT INTO `platform_admin_init` (`id`, `initialized`)
VALUES (1, 1)
ON DUPLICATE KEY UPDATE `initialized` = 1;
