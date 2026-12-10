-- =============================================================================
-- AutoWonder full-database DDL (MySQL 8 / InnoDB / utf8mb4)
-- Purpose: complete database initialization baseline for new community-edition environments
-- Naming compatibility note: the product concept has been renamed from org (organization) to workspace.
-- The deployed legacy physical tables org / org_member and the tenant_id columns in reused tables remain unchanged;
-- New tables and their domain-ownership columns must use workspace naming (e.g. workspace_id).
-- Future readers and agents must not rename legacy physical tables or tenant_id columns merely because of the concept rename.
-- Notes:
--   1. Global conventions (detailed design 01 §1.1) — all business tables include the base columns:
--        gmt_create / gmt_modified / creator_id / modifier_id / is_deleted / version (concurrency-sensitive tables)
--   2. Legacy reused business tables keep tenant_id (physically referencing org.id); new business tables use workspace_id. Both denote workspace-level row isolation.
--   3. Primary keys are BIGINT UNSIGNED AUTO_INCREMENT (starting at 10000).
--   4. Foreign-key relationships are expressed as indexes; no physical FKs are created (easier sharding and soft delete).
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- =============================================================================
-- Detailed design 01 — Identity, workspace, and access levels
-- =============================================================================

-- User (global table, no tenant_id)
-- Deactivation semantics (since V067): deactivation = logical deletion (is_deleted=1); data is retained, read-only, and recoverable by platform admins;
-- deleted_username/deleted_email keep snapshots of the username/email from before deletion (for restore + display),
-- On deletion, username is rewritten to #deleted-{id} and email is set to NULL to release the unique-key occupation.
-- deactivated_at / cooling_off_expires_at / deactivation_revoked_at are legacy cooling-off fields:
-- no longer written; used only to identify legacy deactivated (anonymized) users, and cleared on restore.
CREATE TABLE IF NOT EXISTS `user` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username`      VARCHAR(64)     NOT NULL COMMENT 'Sign-in name, globally unique',
  `email`         VARCHAR(128)    DEFAULT NULL COMMENT 'Email, globally unique (nullable)',
  `password_hash` VARCHAR(100)    DEFAULT NULL COMMENT 'BCrypt hash (salted); empty for pure SSO accounts',
  `nickname`      VARCHAR(64)     DEFAULT NULL COMMENT 'Nickname',
  `avatar_url`    VARCHAR(512)    DEFAULT NULL COMMENT 'Avatar (OSS reference)',
  `phone`         VARCHAR(32)     DEFAULT NULL COMMENT 'Contact info',
  `status`        TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 disabled or deactivated / 2 self-service registration pending review',
  `is_admin`      TINYINT         NOT NULL DEFAULT 0 COMMENT '0 regular user / 1 platform admin',
  `workspace_creation_granted` TINYINT NOT NULL DEFAULT 0 COMMENT '0 not individually granted / 1 platform admin has granted workspace creation',
  `verified_email`  VARCHAR(128)   DEFAULT NULL COMMENT 'Snapshot of the last successfully verified email; a mismatch with email means unverified (V083)',
  `verified_at`     DATETIME(3)    DEFAULT NULL COMMENT 'Time of the last successful verification (V083)',
  `first_verified_at` DATETIME(3)  DEFAULT NULL COMMENT 'First successful verification time; distinguishes first verification of new accounts (V083)',
  `verification_invalidated` TINYINT NOT NULL DEFAULT 0 COMMENT '0 valid / 1 marked as requiring re-verification by the suffix policy, etc. (V083)',
  `deactivated_at`          DATETIME(3) DEFAULT NULL COMMENT 'Deactivation request time (legacy cooling-off field, no longer written)',
  `cooling_off_expires_at`  DATETIME(3) DEFAULT NULL COMMENT 'Cooling-off period deadline (legacy cooling-off field, no longer written)',
  `deactivation_revoked_at` DATETIME(3) DEFAULT NULL COMMENT 'Deactivation revocation time (legacy cooling-off field, no longer written)',
  `last_login_at` DATETIME(3)     DEFAULT NULL COMMENT 'Last sign-in',
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`    TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 logically deleted (recoverable)',
  `deleted_username` VARCHAR(64)  DEFAULT NULL COMMENT 'Original username preserved on logical deletion (for display/restore)',
  `deleted_email`    VARCHAR(128) DEFAULT NULL COMMENT 'Original email preserved on logical deletion (restored on recovery)',
  `deleted_at`       DATETIME(3)  DEFAULT NULL COMMENT 'Logical deletion time (detail display only)',
  `deleted_by`       BIGINT UNSIGNED DEFAULT NULL COMMENT 'user_id of the logical-deletion operator (the user themselves for self-deactivation)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`),
  UNIQUE KEY `uk_email` (`email`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='User/employee (global)';

-- User-level preference config (global table, no tenant_id / workspace_id; same domain as user, unique by user_id + setting_key)
-- Generic key-value; the first consumer is the clarification send mode (clarification_send_mode). Future user-level preferences reuse this table without adding columns
CREATE TABLE IF NOT EXISTS `user_setting` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`      BIGINT UNSIGNED NOT NULL COMMENT 'Owning user (user.id)',
  `setting_key`  VARCHAR(128)    NOT NULL COMMENT 'Setting key, e.g. clarification_send_mode',
  `value_json`   JSON            DEFAULT NULL COMMENT 'Setting value (JSON; supports simple values and complex structures)',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_setting` (`user_id`, `setting_key`),
  KEY `idx_user_setting_user` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='User-level preference settings (global)';

-- Platform admin initialization migration completion marker (global table): the id=1 row exists with initialized=1 meaning
-- the one-time initialization migration has completed; subsequent restarts/upgrades no longer grant platform admin to anyone by registration order.
CREATE TABLE IF NOT EXISTS `platform_admin_init` (
  `id`          TINYINT NOT NULL PRIMARY KEY,
  `initialized` TINYINT NOT NULL DEFAULT 0 COMMENT '0 not completed / 1 initialization migration completed'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Completion marker for the one-time platform admin initialization migration';

-- Platform branding config (global table, no tenant_id; used by private deployments)
CREATE TABLE IF NOT EXISTS `platform_branding_config` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `platform_name`     VARCHAR(128)    NOT NULL DEFAULT 'AutoWonder' COMMENT 'Platform display name',
  `logo_oss_ref`      VARCHAR(512)    DEFAULT NULL COMMENT 'Logo object storage reference',
  `logo_content_type` VARCHAR(128)    DEFAULT NULL COMMENT 'Logo MIME type',
  `theme_key`         VARCHAR(64)     NOT NULL DEFAULT 'aliyun-orange' COMMENT 'Theme color scheme key',
  `primary_color`     VARCHAR(16)     NOT NULL DEFAULT '#f97316' COMMENT 'Primary brand color',
  `domain`            VARCHAR(512)    DEFAULT NULL COMMENT 'Private deployment access domain',
  `creator_id`        BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`       BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`        TINYINT         NOT NULL DEFAULT 0,
  `version`           INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Platform branding and private deployment consistency config';

INSERT INTO `platform_branding_config`
    (`id`, `platform_name`, `theme_key`, `primary_color`, `domain`, `is_deleted`, `version`)
VALUES
    (1, 'AutoWonder', 'aliyun-orange', '#f97316', NULL, 0, 0)
ON DUPLICATE KEY UPDATE `id` = `id`;

-- Platform IM channel config (global table, no tenant_id): notifications and shared group chat are isolated by purpose, each with its own identity per provider.
CREATE TABLE IF NOT EXISTS `platform_im_selection` (
  `id` TINYINT NOT NULL PRIMARY KEY,
  `provider` VARCHAR(32) NOT NULL,
  `generation` BIGINT NOT NULL DEFAULT 0 COMMENT 'Channel selection generation; 0 means the pre-upgrade compatibility generation',
  `activated_at` DATETIME(3) DEFAULT NULL COMMENT 'Database time when the last switch took effect'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Selected platform collaboration notification provider';
INSERT IGNORE INTO `platform_im_selection` (`id`, `provider`) VALUES (1, 'DINGTALK');

CREATE TABLE IF NOT EXISTS `platform_im_channel_config` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `provider`       VARCHAR(32)     NOT NULL COMMENT 'IM provider canonical key',
  `purpose`        VARCHAR(16)     NOT NULL DEFAULT 'NOTIFY' COMMENT 'NOTIFY notifications / GROUP_CHAT shared group chat',
  `enabled`        TINYINT         NOT NULL DEFAULT 0 COMMENT 'Whether enabled',
  `app_key`        VARCHAR(128)    DEFAULT NULL COMMENT 'Provider application key',
  `credential_ref` TEXT            DEFAULT NULL COMMENT 'Encrypted application secret reference',
  `robot_code`     VARCHAR(128)    DEFAULT NULL COMMENT 'Robot code',
  `base_url`       VARCHAR(512)    DEFAULT NULL COMMENT 'Provider API base URL',
  `route_version`  BIGINT          NOT NULL DEFAULT 0 COMMENT 'Route version: incremented when the routing target changes, e.g. enable/disable or unbind',
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`     TINYINT         NOT NULL DEFAULT 0,
  `version`        INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_platform_im_provider_purpose` (`provider`, `purpose`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Platform-level IM channel config (notification/shared group chat)';

-- User IM identity (global table, no tenant_id)
CREATE TABLE IF NOT EXISTS `user_im_identity` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`          BIGINT UNSIGNED NOT NULL COMMENT 'Global user_id',
  `provider`         VARCHAR(32)     NOT NULL COMMENT 'IM provider canonical key',
  `external_user_id` VARCHAR(256)    NOT NULL COMMENT 'User identity in the IM provider',
  `creator_id`       BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`      BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`       TINYINT         NOT NULL DEFAULT 0,
  `version`          INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_im_provider` (`user_id`, `provider`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='User IM identity (global)';

-- Workspace (legacy physical table name org, compatible with deployed databases)
CREATE TABLE IF NOT EXISTS `org` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'Workspace ID; legacy reused tables reference it via tenant_id',
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Workspace name',
  `active_name_key` VARCHAR(128) DEFAULT NULL COMMENT 'Active name key; set to NULL after soft delete to release the name placeholder',
  `slug`         VARCHAR(64)     DEFAULT NULL COMMENT 'Unique short identifier (for invite links)',
  `description`  VARCHAR(512)    DEFAULT NULL COMMENT 'Description',
  `background`   TEXT            DEFAULT NULL COMMENT 'Workspace background',
  `owner_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Creator/owner user_id',
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 disabled',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `deleted_at`   DATETIME(3)     DEFAULT NULL COMMENT 'Logical deletion time',
  `deleted_by`   BIGINT UNSIGNED DEFAULT NULL COMMENT 'user_id of whoever performed the logical deletion',
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_active_name` (`active_name_key`),
  UNIQUE KEY `uk_slug` (`slug`),
  KEY `idx_org_recycle_bin` (`is_deleted`, `deleted_at`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace (legacy physical table org)';

-- Workspace roles; permissions are maintained centrally by roles, members only store role bindings.
CREATE TABLE IF NOT EXISTS `workspace_role` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `code` VARCHAR(64) DEFAULT NULL COMMENT 'Preset role or migration identifier; empty for custom roles',
  `name` VARCHAR(80) DEFAULT NULL COMMENT 'Verbatim user input; system roles are localized by code',
  `active_name_key` VARCHAR(80) DEFAULT NULL,
  `access_level` VARCHAR(16) NOT NULL COMMENT 'Internal capability ceiling for validation; not a member configuration item',
  `read_only_domains` JSON DEFAULT NULL COMMENT 'Read-only functional domains; NULL means no extra write restrictions',
  `version` INT NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workspace_role_code` (`tenant_id`, `code`),
  UNIQUE KEY `uk_workspace_role_name` (`tenant_id`, `active_name_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace authorization role';

-- Workspace member (legacy physical table name org_member)
CREATE TABLE IF NOT EXISTS `org_member` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID (legacy physical column tenant_id)',
  `user_id`      BIGINT UNSIGNED NOT NULL COMMENT 'Member',
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 pending approval / 2 removed',
  `access_level` VARCHAR(16)     NOT NULL DEFAULT 'READ_ONLY' COMMENT 'Migration-retained field; authorization reads the role',
  `role_id` BIGINT UNSIGNED NOT NULL COMMENT 'workspace_role.id; one role per member',
  `identity_tags` JSON           DEFAULT NULL COMMENT 'Member business identity tags; used only for collaboration context, not for authorization',
  `forbidden_domains` JSON       DEFAULT NULL COMMENT 'Disabled functional domains (array of WorkspaceDomain enum names); NULL means no restrictions',
  `joined_at`    DATETIME(3)     DEFAULT NULL,
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_org_user` (`tenant_id`, `user_id`),
  KEY `idx_member_role` (`tenant_id`, `role_id`, `is_deleted`),
  KEY `idx_member_active_joined` (`tenant_id`, `is_deleted`, `status`, `joined_at`, `id`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace member (legacy physical table org_member)';

-- Workspace invite (legacy physical table name org_invite)
CREATE TABLE IF NOT EXISTS `org_invite` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `code`         VARCHAR(64)     NOT NULL COMMENT 'Invite code, unique',
  `inviter_id`   BIGINT UNSIGNED NOT NULL,
  `target_email` VARCHAR(128)    DEFAULT NULL COMMENT 'Targeted invite email (nullable)',
  `expire_at`    DATETIME(3)     DEFAULT NULL,
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 valid / 1 used / 2 expired',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_tenant` (`tenant_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace invite (legacy physical table org_invite)';

-- Audit log (detailed design 01 §1.7; consumed by queries in detailed design 08 §2, read-only and immutable)
CREATE TABLE IF NOT EXISTS `audit_log` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `actor_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'Operator user_id',
  `module`      VARCHAR(64)     NOT NULL COMMENT 'Module',
  `action`      VARCHAR(64)     NOT NULL COMMENT 'Action',
  `target_type` VARCHAR(64)     DEFAULT NULL,
  `target_id`   BIGINT UNSIGNED DEFAULT NULL,
  `detail_json` JSON            DEFAULT NULL COMMENT 'Details (keys/credentials redacted)',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_tenant_time` (`tenant_id`, `gmt_create`),
  KEY `idx_module_action` (`tenant_id`, `module`, `action`),
  KEY `idx_actor` (`tenant_id`, `actor_id`),
  KEY `idx_target` (`tenant_id`, `target_type`, `target_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Audit/operation log';

-- =============================================================================
-- Detailed design 02 — Core execution loop (state machine + work item + clarification + executor + dispatch + artifact)
-- =============================================================================

-- Status template
CREATE TABLE IF NOT EXISTS `status_template` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `work_type`    VARCHAR(16)     NOT NULL COMMENT 'REQ/TASK/BUG',
  `name`         VARCHAR(128)    NOT NULL,
  `system_label_key` VARCHAR(64) DEFAULT NULL COMMENT 'System-origin display key; cleared after the user renames it',
  `is_default`   TINYINT         NOT NULL DEFAULT 0 COMMENT 'Default template for this type',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_tenant_type` (`tenant_id`, `work_type`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Status template';

-- Status node
CREATE TABLE IF NOT EXISTS `status_node` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `template_id` BIGINT UNSIGNED NOT NULL,
  `code`        VARCHAR(64)     NOT NULL COMMENT 'e.g. new/developing/verifying/released',
  `name`        VARCHAR(128)    NOT NULL,
  `system_label_key` VARCHAR(64) DEFAULT NULL COMMENT 'System-origin display key; cleared after the user changes the name or code',
  `category`    VARCHAR(16)     NOT NULL COMMENT 'INIT/IN_PROGRESS/DONE/CANCELED',
  `sort`        INT             NOT NULL DEFAULT 0,
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_template_code` (`template_id`, `code`),
  KEY `idx_tenant_template` (`tenant_id`, `template_id`),
  KEY `idx_status_node_participation` (`template_id`, `code`, `category`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Status node';

-- Status transition (allowed directed edges)
CREATE TABLE IF NOT EXISTS `status_transition` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `template_id`  BIGINT UNSIGNED NOT NULL,
  `from_node_id` BIGINT UNSIGNED NOT NULL,
  `to_node_id`   BIGINT UNSIGNED NOT NULL,
  `name`         VARCHAR(128)    DEFAULT NULL,
  `system_label_key` VARCHAR(64) DEFAULT NULL COMMENT 'System-origin display key; cleared after the user renames it',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_transition` (`template_id`, `from_node_id`, `to_node_id`),
  KEY `idx_tenant_template` (`tenant_id`, `template_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Status transition edge';

-- 7x24 scheduled task definition
CREATE TABLE IF NOT EXISTS `scheduled_task` (
  `id`                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id`                BIGINT UNSIGNED NOT NULL,
  `name`                     VARCHAR(256)    NOT NULL,
  `instruction_md`           MEDIUMTEXT      NOT NULL,
  `squad_id`                 BIGINT UNSIGNED NOT NULL,
  `initial_agent_id`         BIGINT UNSIGNED NOT NULL,
  `schedule_type`            VARCHAR(16)     NOT NULL COMMENT 'ONCE/CRON',
  `run_at`                   DATETIME(3)     DEFAULT NULL COMMENT 'ONCE UTC instant',
  `cron_expression`          VARCHAR(128)    DEFAULT NULL COMMENT 'Canonical six-field Cron',
  `timezone`                 VARCHAR(64)     NOT NULL COMMENT 'IANA timezone',
  `session_mode`             VARCHAR(16)     NOT NULL DEFAULT 'ISOLATED' COMMENT 'ISOLATED/CONTINUOUS',
  `overlap_policy`           VARCHAR(16)     NOT NULL DEFAULT 'SKIP' COMMENT 'SKIP/QUEUE/ALLOW',
  `misfire_policy`           VARCHAR(16)     NOT NULL DEFAULT 'FIRE_LATEST' COMMENT 'FIRE_LATEST/FIRE_ALL/SKIP_ALL',
  `start_deadline_seconds`   INT             NOT NULL DEFAULT 21600,
  `affinity_timeout_seconds` INT             NOT NULL DEFAULT 1800,
  `status`                   VARCHAR(16)     NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE/PAUSED/EXHAUSTED/ARCHIVED',
  `next_fire_at`             DATETIME(3)     DEFAULT NULL COMMENT 'UTC scheduling cursor',
  `last_fire_at`             DATETIME(3)     DEFAULT NULL COMMENT 'Last claimed scheduled instant in UTC',
  `gmt_create`               DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`             DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`               BIGINT UNSIGNED NOT NULL COMMENT 'Task owner',
  `modifier_id`              BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`               TINYINT         NOT NULL DEFAULT 0,
  `version`                  INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_scheduled_task_due` (`status`, `is_deleted`, `next_fire_at`, `id`),
  KEY `idx_scheduled_task_owner` (`workspace_id`, `creator_id`, `status`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='7x24 scheduled task definition';

-- 7x24 scheduled task execution occurrence
CREATE TABLE IF NOT EXISTS `scheduled_task_run` (
  `id`                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id`               BIGINT UNSIGNED NOT NULL,
  `scheduled_task_id`       BIGINT UNSIGNED NOT NULL,
  `trigger_key`             VARCHAR(256)    NOT NULL,
  `trigger_type`            VARCHAR(16)     NOT NULL COMMENT 'SCHEDULED/MANUAL/MISFIRE',
  `scheduled_at`            DATETIME(3)     NOT NULL COMMENT 'Planned UTC instant',
  `started_at`              DATETIME(3)     DEFAULT NULL,
  `finished_at`             DATETIME(3)     DEFAULT NULL,
  `status`                  VARCHAR(32)     NOT NULL COMMENT 'QUEUED/STARTING/WAITING_EXECUTOR/RUNNING/WAITING_HUMAN/PAUSED/SUCCEEDED/FAILED/TIMED_OUT/CANCELED/SKIPPED',
  `skip_reason`             VARCHAR(32)     DEFAULT NULL COMMENT 'OVERLAP/MISFIRE_POLICY/START_DEADLINE',
  `squad_id`                BIGINT UNSIGNED NOT NULL,
  `initial_agent_id`        BIGINT UNSIGNED NOT NULL,
  `current_agent_id`        BIGINT UNSIGNED DEFAULT NULL,
  `sdlc_id`                 BIGINT UNSIGNED DEFAULT NULL,
  `current_step_id`         BIGINT UNSIGNED DEFAULT NULL,
  `session_mode`            VARCHAR(16)     NOT NULL COMMENT 'ISOLATED/CONTINUOUS',
  `resume_from_run_id`      BIGINT UNSIGNED DEFAULT NULL,
  `degraded_resume`         TINYINT         NOT NULL DEFAULT 0,
  `degraded_reason`         VARCHAR(512)    DEFAULT NULL,
  `execution_snapshot_json` JSON            NOT NULL,
  `result_summary`          MEDIUMTEXT      DEFAULT NULL,
  `error`                   VARCHAR(1024)   DEFAULT NULL,
  `owner_id`                BIGINT UNSIGNED NOT NULL,
  `gmt_create`              DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`              BIGINT UNSIGNED NOT NULL,
  `modifier_id`             BIGINT UNSIGNED DEFAULT NULL,
  `version`                 INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_scheduled_task_trigger` (`workspace_id`, `trigger_key`),
  KEY `idx_scheduled_task_run_task` (`workspace_id`, `scheduled_task_id`, `id`),
  KEY `idx_scheduled_task_run_status` (`workspace_id`, `status`, `scheduled_at`, `id`),
  KEY `idx_scheduled_task_run_resume` (`workspace_id`, `resume_from_run_id`),
  KEY `idx_scheduled_task_run_recovery` (`status`, `gmt_modified`, `id`),
  KEY `idx_scheduled_task_run_queue` (`workspace_id`, `scheduled_task_id`, `status`, `scheduled_at`, `id`)
  ,KEY `idx_scheduled_task_run_health` (`workspace_id`, `scheduled_task_id`, `finished_at`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='7x24 scheduled task execution occurrence';

-- Workspace generic task data (business structure maintained by scripts)
CREATE TABLE IF NOT EXISTS `task_data_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL,
  `namespace` VARCHAR(128) NOT NULL COMMENT 'Business namespace, defined by the script',
  `record_key` VARCHAR(256) NOT NULL COMMENT 'Business record key, defined by the script',
  `owner_workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'The work item that wrote this record',
  `value_json` JSON NOT NULL COMMENT 'Business data; structure maintained by the script',
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_task_data_record` (`workspace_id`, `namespace`, `record_key`),
  KEY `idx_task_data_list` (`workspace_id`, `namespace`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='General workspace task data records';

-- Work item
CREATE TABLE IF NOT EXISTS `workitem` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`       BIGINT UNSIGNED NOT NULL,
  `origin_type`     VARCHAR(32)     DEFAULT NULL,
  `origin_id`       BIGINT UNSIGNED DEFAULT NULL,
  `work_type`       VARCHAR(16)     NOT NULL COMMENT 'REQ/TASK/BUG',
  `title`           VARCHAR(256)    NOT NULL,
  `content_md`      MEDIUMTEXT      DEFAULT NULL COMMENT 'Body (Markdown)',
  `template_id`     BIGINT UNSIGNED DEFAULT NULL COMMENT 'Referenced status template',
  `status_node_id`  BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current status',
  `sdlc_id`         BIGINT UNSIGNED DEFAULT NULL COMMENT 'Bound SDLC (required when assigning an agent)',
  `current_step_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current SDLC step',
  `assignee_type`   VARCHAR(16)     DEFAULT NULL COMMENT 'HUMAN/AGENT',
  `assignee_ref`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'user_id or agent_id',
  `assign_operator_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Assigning operator (user_id of the person who triggered the assignment; used as fallback routing when a handoff has no next hop, nullable)',
  `priority`        TINYINT         NOT NULL DEFAULT 0,
  `gmt_create`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`      BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`     BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`      TINYINT         NOT NULL DEFAULT 0,
  `deleted_at`      DATETIME(3)     DEFAULT NULL COMMENT 'Soft-deletion time (recycle bin sorting/filtering; NULL means not deleted)',
  `version`         INT             NOT NULL DEFAULT 0,
  `scheduled_start_at` DATETIME(3)  DEFAULT NULL COMMENT 'Planned execution time; NULL means execute immediately',
  `scheduled_start_triggered_at` DATETIME(3) DEFAULT NULL COMMENT 'Actual trigger time of the scheduled execution; NULL means not yet triggered',
  `tags`            JSON            DEFAULT NULL COMMENT 'Work item tag array',
  `external_share_token` VARCHAR(64) DEFAULT NULL COMMENT 'External read-only share token (globally unique, generated when an artifact is first exposed; invalidated after the work item is soft-deleted)',
  PRIMARY KEY (`id`),
  KEY `idx_status` (`tenant_id`, `status_node_id`),
  KEY `idx_assignee` (`tenant_id`, `assignee_type`, `assignee_ref`),
  KEY `idx_recycled` (`tenant_id`, `is_deleted`, `deleted_at`),
  KEY `idx_workitem_origin` (`tenant_id`, `origin_type`, `origin_id`),
  KEY `idx_workitem_scheduled` (`tenant_id`, `scheduled_start_at`, `assignee_type`, `sdlc_id`),
  UNIQUE KEY `uk_workitem_external_share_token` (`external_share_token`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item';

-- Work item comment
CREATE TABLE IF NOT EXISTS `workitem_comment` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `source_type` VARCHAR(32)     NOT NULL DEFAULT 'WORKITEM',
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `author_type` VARCHAR(16)     NOT NULL COMMENT 'HUMAN/AGENT',
  `author_ref`  BIGINT UNSIGNED NOT NULL,
  `content_md`  MEDIUMTEXT      DEFAULT NULL,
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`),
  KEY `idx_comment_source` (`tenant_id`, `source_type`, `workitem_id`, `id`),
  KEY `idx_comment_author_time` (`tenant_id`, `author_type`, `author_ref`, `workitem_id`, `gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item comment';

-- Work item comment mention detail
CREATE TABLE IF NOT EXISTS `workitem_comment_mention` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`             BIGINT UNSIGNED NOT NULL,
  `source_type`           VARCHAR(32)     NOT NULL DEFAULT 'WORKITEM',
  `workitem_id`           BIGINT UNSIGNED NOT NULL,
  `comment_id`            BIGINT UNSIGNED NOT NULL,
  `target_type`           VARCHAR(16)     NOT NULL COMMENT 'AGENT/HUMAN',
  `target_ref`            BIGINT UNSIGNED NOT NULL,
  `display_name_snapshot` VARCHAR(128)    DEFAULT NULL,
  `gmt_create`            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_comment_mention_target` (`tenant_id`, `comment_id`, `target_type`, `target_ref`),
  KEY `idx_workitem_mention_target` (`tenant_id`, `workitem_id`, `target_type`, `target_ref`),
  KEY `idx_mention_source` (`tenant_id`, `source_type`, `workitem_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item comment mention detail';

-- Work item event (timeline/audit)
CREATE TABLE IF NOT EXISTS `workitem_event` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `event_type`  VARCHAR(32)     NOT NULL COMMENT 'CREATE/EDIT/STATUS_CHANGE/ASSIGN/DISPATCH/RESULT/COMMENT',
  `from_val`    VARCHAR(256)    DEFAULT NULL,
  `to_val`      VARCHAR(256)    DEFAULT NULL,
  `actor_type`  VARCHAR(16)     DEFAULT NULL COMMENT 'HUMAN/AGENT/SYSTEM',
  `actor_ref`   BIGINT UNSIGNED DEFAULT NULL,
  `detail_json` JSON            DEFAULT NULL,
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_workitem_time` (`tenant_id`, `workitem_id`, `gmt_create`),
  KEY `idx_workitem_event_participation` (`tenant_id`, `workitem_id`, `event_type`, `gmt_create`, `id`),
  KEY `idx_delivery_insight_event` (`tenant_id`, `event_type`, `gmt_create`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item event timeline';

-- Work item human watcher relations (non-owners can subscribe to progress; independent of owner/creator/@/agent assignment)
CREATE TABLE IF NOT EXISTS `workitem_watcher` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item ID',
  `user_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Watcher user ID',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workitem_watcher` (`tenant_id`, `workitem_id`, `user_id`),
  KEY `idx_workitem_watcher_user` (`tenant_id`, `user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item human watcher relations';

-- Requirement clarification material (conversation history in ai_message, detailed design 04)
CREATE TABLE IF NOT EXISTS `clarification` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `workitem_id`  BIGINT UNSIGNED NOT NULL,
  `content_md`   MEDIUMTEXT      DEFAULT NULL COMMENT 'Clarification material (structured conclusions)',
  `version`      INT             NOT NULL DEFAULT 0,
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workitem` (`tenant_id`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Requirement clarification material';

-- Executor connection
CREATE TABLE IF NOT EXISTS `executor` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT UNSIGNED NOT NULL,
  `agent_id`       BIGINT UNSIGNED NOT NULL COMMENT 'Owning agent',
  `name`           VARCHAR(128)    NOT NULL,
  `token_ref`      VARCHAR(256)    NULL     COMMENT 'Resolvable WS auth token reference',
  `status`         VARCHAR(16)     NOT NULL DEFAULT 'OFFLINE' COMMENT 'OFFLINE/ONLINE/BUSY',
  `last_heartbeat` DATETIME(3)     DEFAULT NULL,
  `last_started_at` DATETIME(3) DEFAULT NULL COMMENT 'Client process start time',
  `last_connect_ip` VARCHAR(64)    DEFAULT NULL COMMENT 'IP of the last successful WebSocket connection',
  `last_connect_hostname` VARCHAR(128) DEFAULT NULL COMMENT 'Hostname self-reported by the client at the last successful WebSocket connection',
  `client_kind`    VARCHAR(64)     DEFAULT NULL COMMENT 'Client kind (claude-cli/qoder-cli)',
  `launch_config`  JSON            NULL     COMMENT 'Launch config JSON: {model, reasoningEffort, contextWindow, memoryMode}',
  `config_version` INT             NOT NULL DEFAULT 1 COMMENT 'Optimistic-lock version of the launch config',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`     TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_agent` (`tenant_id`, `agent_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Executor connection';

-- Dispatch
CREATE TABLE IF NOT EXISTS `dispatch` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `source_type`      VARCHAR(32)     NOT NULL DEFAULT 'WORKITEM',
  `workitem_id`      BIGINT UNSIGNED NOT NULL,
  `sdlc_step_id`     BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current SDLC step',
  `agent_id`         BIGINT UNSIGNED NOT NULL COMMENT 'Target agent',
  `agent_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Online version used by this dispatch (frozen assembly basis)',
  `executor_id`      BIGINT UNSIGNED DEFAULT NULL COMMENT 'Selected executor (filled after dispatch)',
  `package_oss_ref`  VARCHAR(512)    DEFAULT NULL COMMENT 'OSS reference of the task package zip',
  `status`           VARCHAR(32)     NOT NULL DEFAULT 'PENDING'
                     COMMENT 'PENDING/PACKAGING/DISPATCHED/ACKED/RUNNING/PAUSING/PAUSED/PAUSE_FAILED/WAITING_FOR_PAUSE/SUCCEEDED/FAILED/TIMEOUT/CANCELED',
  `attempt`          INT             NOT NULL DEFAULT 0 COMMENT 'Retry count',
  `idempotency_key`  VARCHAR(128)    NOT NULL COMMENT 'Idempotency key = workitemId+stepId+attempt',
  `normalized_idempotency_key` VARCHAR(137) GENERATED ALWAYS AS (
    CASE
      WHEN source_type = 'WORKITEM'
        AND idempotency_key REGEXP '^[0-9]+:[0-9]+:[0-9]+$'
        THEN CONCAT('WORKITEM:', idempotency_key)
      ELSE idempotency_key
    END
  ) STORED,
  `result_summary`   MEDIUMTEXT      DEFAULT NULL COMMENT 'Execution conclusion/summary (serves as the teammate conclusion when there is no CONCLUSION artifact)',
  `error`            VARCHAR(512)    DEFAULT NULL COMMENT 'Failure reason',
  `resume_from_dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Source dispatch reused for resume or rework',
  `delivery_source_dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Preceding authoritative delivery dispatch, used only to inherit conclusions, artifacts and source versions',
  `resume_mode`      VARCHAR(32)     DEFAULT NULL COMMENT 'RECOVERY/RETURNING_WORKER',
  `debug_log_enabled` TINYINT         NOT NULL DEFAULT 0 COMMENT 'Frozen at packaging: whether this round collects full debug logs',
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`       BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`      BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`       TINYINT         NOT NULL DEFAULT 0,
  `version`          INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_idempotency` (`tenant_id`, `idempotency_key`),
  UNIQUE KEY `uk_dispatch_normalized_idempotency` (`tenant_id`, `normalized_idempotency_key`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`),
  KEY `idx_status` (`tenant_id`, `status`),
  KEY `idx_resume_from` (`tenant_id`, `resume_from_dispatch_id`),
  KEY `idx_delivery_source` (`tenant_id`, `delivery_source_dispatch_id`),
  KEY `idx_dispatch_source` (`tenant_id`, `source_type`, `workitem_id`, `id`),
  KEY `idx_dispatch_executor_status` (`executor_id`, `status`, `is_deleted`),
  KEY `idx_dispatch_formal_created` (`tenant_id`, `source_type`, `gmt_create`, `status`),
  KEY `idx_delivery_insight_modified` (`tenant_id`, `source_type`, `gmt_modified`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Dispatch';

-- Squad debug log registry (V058)
CREATE TABLE IF NOT EXISTS `debug_log` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `source_type`      VARCHAR(32)     NOT NULL COMMENT 'WORKITEM / SCHEDULED_TASK_RUN',
  `source_id`        BIGINT UNSIGNED NOT NULL COMMENT 'workitemId or scheduledTaskRunId',
  `dispatch_id`      BIGINT UNSIGNED NOT NULL,
  `agent_id`         BIGINT UNSIGNED NOT NULL,
  `agent_version_id` BIGINT UNSIGNED DEFAULT NULL,
  `run_no`           INT             NOT NULL COMMENT 'The n-th round of this agent under this source',
  `dispatch_status`  VARCHAR(32)     NOT NULL COMMENT 'SUCCEEDED / FAILED / TIMEOUT / CANCELED',
  `object_key`       VARCHAR(512)    NOT NULL COMMENT 'debug/{workitemId}/{roleCode}-run-{n}.log.gz or debug/scheduled-{scheduledTaskId}-run-{runId}/{roleCode}-run-{n}.log.gz',
  `size_bytes`       BIGINT          DEFAULT NULL COMMENT 'Actual size after gzip',
  `sha256`           VARCHAR(80)     DEFAULT NULL COMMENT 'Bare 64-char hex; may absorb the sha256: prefix form',
  `truncated`        TINYINT         NOT NULL DEFAULT 0,
  `upload_channel`   VARCHAR(16)     DEFAULT NULL COMMENT 'DIRECT / RELAY',
  `status`           VARCHAR(16)     NOT NULL COMMENT 'PENDING / UPLOADED / FAILED',
  `error_message`    VARCHAR(1024)   DEFAULT NULL,
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dispatch` (`dispatch_id`),
  UNIQUE KEY `uk_source_agent_run` (`source_type`, `source_id`, `agent_id`, `run_no`),
  KEY `idx_source` (`tenant_id`, `source_type`, `source_id`),
  KEY `idx_agent` (`tenant_id`, `agent_id`, `gmt_create`),
  KEY `idx_pending_reconcile` (`status`, `gmt_modified`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Squad debug log registry';

CREATE TABLE IF NOT EXISTS `dispatch_recovery_checkpoint` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`           BIGINT UNSIGNED NOT NULL,
  `workitem_id`         BIGINT UNSIGNED NOT NULL,
  `dispatch_id`         BIGINT UNSIGNED NOT NULL,
  `agent_id`            BIGINT UNSIGNED NOT NULL,
  `checkpoint_seq`      BIGINT NOT NULL,
  `provider`            VARCHAR(32) DEFAULT NULL,
  `provider_session_id` VARCHAR(256) DEFAULT NULL,
  `runtime_id`          VARCHAR(128) DEFAULT NULL,
  `executor_id`         BIGINT UNSIGNED DEFAULT NULL,
  `active_step_id`      VARCHAR(128) DEFAULT NULL,
  `oss_ref`             VARCHAR(512) NOT NULL,
  `sha256`              VARCHAR(80) NOT NULL,
  `size_bytes`          BIGINT NOT NULL,
  `gmt_create`          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completion_result_id` VARCHAR(36) DEFAULT NULL,
  `gc_pending` TINYINT NOT NULL DEFAULT 0,
  KEY `idx_checkpoint_gc` (`gc_pending`, `id`),
  UNIQUE KEY `uk_checkpoint_completion` (`tenant_id`, `dispatch_id`, `completion_result_id`),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dispatch_seq` (`tenant_id`, `dispatch_id`, `checkpoint_seq`),
  KEY `idx_dispatch_latest` (`tenant_id`, `dispatch_id`, `id`),
  KEY `idx_worker_latest` (`tenant_id`, `workitem_id`, `agent_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Runtime recoverable checkpoint';

-- Dispatch runtime events (whitelisted events such as step.* / agent.progress in client TASK_PROGRESS)
CREATE TABLE IF NOT EXISTS `dispatch_runtime_event` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Source dispatch',
  `agent_id`    BIGINT UNSIGNED NOT NULL COMMENT 'Source agent',
	`event_id`    VARCHAR(128)    DEFAULT NULL COMMENT 'Runtime idempotent event ID',
	`seq`         BIGINT          DEFAULT NULL COMMENT 'Monotonic sequence number within the Runtime dispatch',
  `event_type`  VARCHAR(64)     NOT NULL COMMENT 'step.started/step.completed/agent.progress/dispatch.* etc.',
  `step_id`     BIGINT UNSIGNED DEFAULT NULL COMMENT 'Step ID reported by the client (nullable)',
  `step_key`    VARCHAR(128)    DEFAULT NULL COMMENT 'Step code/key reported by the client (nullable)',
  `step_order`  INT             DEFAULT NULL COMMENT 'Step order reported by the client (nullable)',
  `step_name`   VARCHAR(128)    DEFAULT NULL COMMENT 'Step name reported by the client (nullable)',
  `message`     VARCHAR(1024)   DEFAULT NULL COMMENT 'Progress summary/details',
  `error`       VARCHAR(1024)   DEFAULT NULL COMMENT 'Error summary',
  `detail_json` JSON            DEFAULT NULL COMMENT 'Full raw runtime event JSON',
  `event_time`  DATETIME(3)     DEFAULT NULL COMMENT 'Client event time (nullable)',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`, `id`),
  KEY `idx_dispatch` (`tenant_id`, `dispatch_id`, `id`),
	KEY `idx_dispatch_event_type` (`tenant_id`, `dispatch_id`, `event_type`),
	UNIQUE KEY `uk_dispatch_event` (`tenant_id`, `dispatch_id`, `event_id`),
  KEY `idx_agent_step` (`tenant_id`, `agent_id`, `step_order`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Dispatch runtime event';

-- Artifact center
CREATE TABLE IF NOT EXISTS `artifact` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `source_type` VARCHAR(32)     NOT NULL DEFAULT 'WORKITEM',
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Source dispatch',
  `name`        VARCHAR(256)    NOT NULL,
  `type`        VARCHAR(32)     NOT NULL COMMENT 'FILE/LOG/PATCH/REPORT/CONCLUSION...',
  `oss_ref`     VARCHAR(512)    NOT NULL,
  `size`        BIGINT UNSIGNED DEFAULT NULL,
  `meta_json`   JSON            DEFAULT NULL,
  `external_exposed` TINYINT    NOT NULL DEFAULT 0 COMMENT 'Whether externally exposed (decided by SDLC/agents via the MCP expose tool; conclusion-type artifacts only)',
  `external_share_ref` VARCHAR(512) DEFAULT NULL COMMENT 'External share snapshot ref (content version frozen at first exposure; re-uploads under the same key only update the live oss_ref and do not affect this snapshot)',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`),
  KEY `idx_dispatch` (`tenant_id`, `dispatch_id`),
  UNIQUE KEY `uk_artifact_dispatch_name` (`tenant_id`, `dispatch_id`, `name`),
  KEY `idx_artifact_source` (`tenant_id`, `source_type`, `workitem_id`, `id`),
  KEY `idx_artifact_exposed` (`tenant_id`, `workitem_id`, `external_exposed`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Artifact';

-- =============================================================================
-- Detailed design 03 — Agent system (agent versioning + squads)
-- =============================================================================

-- Agent (stable identity)
CREATE TABLE IF NOT EXISTS `agent` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `name`               VARCHAR(128)    NOT NULL COMMENT 'Display name',
  `avatar_url`         VARCHAR(512)    DEFAULT NULL,
  `status`             VARCHAR(20)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING_REVIEW/ONLINE/OFFLINE',
  `kind`               VARCHAR(20)     NOT NULL DEFAULT 'STANDARD' COMMENT 'STANDARD=standard agent / PLATFORM=platform agent',
  `online_version_id`  BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current online version (dispatch reads only this version)',
  `editing_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current draft version',
  `latest_version_no`  INT             NOT NULL DEFAULT 0 COMMENT 'Latest version number (for issuing numbers)',
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`         BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`        BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`         TINYINT         NOT NULL DEFAULT 0,
  `version`            INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`tenant_id`, `status`),
  KEY `idx_tenant_kind` (`tenant_id`, `kind`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Agent (identity)';

-- Agent version (configuration snapshot header)
CREATE TABLE IF NOT EXISTS `agent_version` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`           BIGINT UNSIGNED NOT NULL,
  `agent_id`            BIGINT UNSIGNED NOT NULL,
  `version_no`          INT             NOT NULL COMMENT 'Monotonically increasing within the agent',
  `status`              VARCHAR(20)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING_REVIEW/APPROVED/REJECTED',
  `role_name`           VARCHAR(128)    DEFAULT NULL COMMENT 'Role name/responsibility label (teammate directory organization)',
  `role_code`           VARCHAR(64)     DEFAULT NULL COMMENT 'Role machine code (routing by role)',
  `business_background` MEDIUMTEXT      DEFAULT NULL COMMENT 'SOUL.md content (Markdown; REST field businessBackground)',
  `responsibilities`    MEDIUMTEXT      DEFAULT NULL COMMENT 'AGENT.md content (Markdown; REST field responsibilities)',
  `sdlc_id`             BIGINT UNSIGNED DEFAULT NULL COMMENT 'Bound SDLC',
  `identity_json`       JSON            DEFAULT NULL COMMENT 'Frozen identity snapshot (for identity.json)',
  `submit_note`         VARCHAR(512)    DEFAULT NULL COMMENT 'Change note written by the submitter (optional)',
  `reviewer_id`         BIGINT UNSIGNED DEFAULT NULL,
  `review_comment`      VARCHAR(512)    DEFAULT NULL,
  `reviewed_at`         DATETIME(3)     DEFAULT NULL,
  `gmt_create`          DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`          BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`         BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`          TINYINT         NOT NULL DEFAULT 0,
  `version`             INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_agent_ver` (`agent_id`, `version_no`),
  KEY `idx_agent_status` (`tenant_id`, `agent_id`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Agent version';

-- Workspace environment variable library (values are always SecretCrypto ciphertext)
CREATE TABLE IF NOT EXISTS `environment_variable` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT UNSIGNED NOT NULL,
  `name`           VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `credential_ref` TEXT            NOT NULL COMMENT 'SecretCrypto ciphertext reference; must never be returned to clients or written to logs',
  `description`    VARCHAR(512)    DEFAULT NULL,
  `description_label_key` VARCHAR(64) DEFAULT NULL COMMENT 'Preset description display key; cleared after the user edits the description or renames it',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `version`        INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_environment_variable_name` (`tenant_id`, `name`, `is_deleted`),
  KEY `idx_environment_variable_tenant` (`tenant_id`, `is_deleted`, `name`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace environment-variable library';

-- Agent version dimension: environment variable mounts
CREATE TABLE IF NOT EXISTS `agent_environment_variable_ref` (
  `id`                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`               BIGINT UNSIGNED NOT NULL,
  `agent_version_id`        BIGINT UNSIGNED NOT NULL,
  `environment_variable_id` BIGINT UNSIGNED NOT NULL,
  `gmt_create`              DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_agent_environment_variable` (`tenant_id`, `agent_version_id`, `environment_variable_id`),
  KEY `idx_environment_variable_ref` (`tenant_id`, `environment_variable_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Agent version to environment-variable reference';

-- Version dimension: repository permissions
CREATE TABLE IF NOT EXISTS `agent_repo_perm` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `agent_version_id` BIGINT UNSIGNED NOT NULL,
  `repo_id`          BIGINT UNSIGNED NOT NULL,
  `perm_level`       VARCHAR(16)     NOT NULL DEFAULT 'READ' COMMENT 'READ/WRITE',
  `allowed_branch_patterns` TEXT     DEFAULT NULL COMMENT 'JSON branch allowlist; NULL means unrestricted',
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ver_repo` (`agent_version_id`, `repo_id`),
  KEY `idx_repo` (`tenant_id`, `repo_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Version-repository permission';

-- Version dimension: skill list
CREATE TABLE IF NOT EXISTS `agent_skill` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `agent_version_id` BIGINT UNSIGNED NOT NULL,
  `skill_id`         BIGINT UNSIGNED NOT NULL,
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ver_skill` (`agent_version_id`, `skill_id`),
  KEY `idx_skill` (`tenant_id`, `skill_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Version-skill';

-- Version dimension: memory references
CREATE TABLE IF NOT EXISTS `agent_memory_ref` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `agent_version_id` BIGINT UNSIGNED NOT NULL,
  `memory_id`        BIGINT UNSIGNED NOT NULL,
  `source`           VARCHAR(20)     NOT NULL DEFAULT 'DIRECT' COMMENT 'DIRECT/ORG_IMPORT/SQUAD_IMPORT/AGENT_IMPORT',
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ver_memory` (`agent_version_id`, `memory_id`),
  KEY `idx_memory` (`tenant_id`, `memory_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Version-memory reference';

-- Squad
CREATE TABLE IF NOT EXISTS `squad` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `name`         VARCHAR(128)    NOT NULL,
  `description`  VARCHAR(512)    DEFAULT NULL,
  `owner_id`     BIGINT UNSIGNED DEFAULT NULL COMMENT 'Owner (nullable)',
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 disbanded',
  `debug_log_enabled` TINYINT NOT NULL DEFAULT 0 COMMENT 'Squad-level debug log collection switch',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_tenant` (`tenant_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Squad';

-- Squad member (agent ↔ squad many-to-many)
CREATE TABLE IF NOT EXISTS `squad_member` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`  BIGINT UNSIGNED NOT NULL,
  `squad_id`   BIGINT UNSIGNED NOT NULL,
  `agent_id`   BIGINT UNSIGNED NOT NULL,
  `gmt_create` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_squad_agent` (`tenant_id`, `squad_id`, `agent_id`),
  KEY `idx_agent` (`tenant_id`, `agent_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Squad member';

-- =============================================================================
-- Detailed design 04 — AI collaboration engine (conversation + message)
-- =============================================================================

-- AI conversation
CREATE TABLE IF NOT EXISTS `ai_session` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`       BIGINT UNSIGNED NOT NULL,
  `scene`           VARCHAR(20)     NOT NULL COMMENT 'REPO_SCAN/MEMORY_IMPORT/SDLC_GEN/CLARIFICATION',
  `biz_ref_type`    VARCHAR(16)     DEFAULT NULL COMMENT 'REPO/MEMORY/SDLC/WORKITEM/NONE',
  `biz_ref_id`      BIGINT UNSIGNED DEFAULT NULL,
  `status`          VARCHAR(16)     NOT NULL DEFAULT 'QUEUED'
                    COMMENT 'QUEUED/RUNNING/WAIT_USER/COMPLETED/FAILED/CANCELED',
  `cli_session_ref` VARCHAR(128)    DEFAULT NULL COMMENT 'CLI-side session identifier (--resume)',
  `node_id`         VARCHAR(64)     DEFAULT NULL COMMENT 'Execution node',
  `result_json`     JSON            DEFAULT NULL COMMENT 'Latest structured result (pending confirmation)',
  `error`           VARCHAR(512)    DEFAULT NULL,
  `gmt_create`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`      BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`     BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`      TINYINT         NOT NULL DEFAULT 0,
  `version`         INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_scene_ref` (`tenant_id`, `scene`, `biz_ref_id`),
  KEY `idx_status` (`tenant_id`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='AI conversation';

-- AI message (conversation history shared by the four scenarios)
CREATE TABLE IF NOT EXISTS `ai_message` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`  BIGINT UNSIGNED NOT NULL,
  `session_id` BIGINT UNSIGNED NOT NULL,
  `seq`        INT             NOT NULL COMMENT 'Sequence number within the conversation',
  `role`       VARCHAR(16)     NOT NULL COMMENT 'USER/AI/SYSTEM',
  `content`    MEDIUMTEXT      DEFAULT NULL,
  `meta_json`  JSON            DEFAULT NULL COMMENT 'References/attachments/structured fragments',
  `gmt_create` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_session_seq` (`session_id`, `seq`),
  KEY `idx_tenant` (`tenant_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='AI message';

-- =============================================================================
-- Detailed design 05 — Assets and knowledge (repository + memory + skill)
-- =============================================================================

-- Code repository
CREATE TABLE IF NOT EXISTS `repo` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT UNSIGNED NOT NULL,
  `name`           VARCHAR(128)    NOT NULL,
  `url`            VARCHAR(512)    NOT NULL COMMENT 'Repository URL (https/ssh)',
  `default_branch` VARCHAR(128)    DEFAULT NULL COMMENT 'Default branch',
  `design_base_branch` VARCHAR(128) DEFAULT NULL COMMENT 'Interaction design baseline branch',
  `description`    VARCHAR(512)    DEFAULT NULL,
  `scan_status`    VARCHAR(16)     NOT NULL DEFAULT 'UNSCANNED' COMMENT 'UNSCANNED/SCANNING/CONCLUDED',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`     TINYINT         NOT NULL DEFAULT 0,
  `version`        INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_name` (`tenant_id`, `name`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Code repository';

-- Repository conclusion (AI scan + human-confirmed finalization)
CREATE TABLE IF NOT EXISTS `repo_conclusion` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT UNSIGNED NOT NULL,
  `repo_id`       BIGINT UNSIGNED NOT NULL,
  `purpose`       TEXT            DEFAULT NULL COMMENT 'Repository purpose',
  `key_business`  JSON            DEFAULT NULL COMMENT 'Key business information (array)',
  `upstreams`     JSON            DEFAULT NULL COMMENT 'Business upstreams',
  `downstreams`   JSON            DEFAULT NULL COMMENT 'Business downstreams',
  `summary_md`    MEDIUMTEXT      DEFAULT NULL COMMENT 'Conclusion body (Markdown)',
  `ai_session_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Source AI conversation (nullable: manual)',
  `version`       INT             NOT NULL DEFAULT 0 COMMENT 'Conclusion version',
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`    BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`   BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`    TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_repo` (`tenant_id`, `repo_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Repository conclusion';

-- Repository relations (repo-map)
CREATE TABLE IF NOT EXISTS `repo_relation` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT UNSIGNED NOT NULL,
  `from_repo_id`  BIGINT UNSIGNED NOT NULL,
  `to_repo_id`    BIGINT UNSIGNED NOT NULL,
  `relation_type` VARCHAR(32)     NOT NULL COMMENT 'FRONTEND_OF/BACKEND_OF/GATEWAY_OF/DEPENDS_ON/RELATED',
  `description`   VARCHAR(512)    DEFAULT NULL,
  `ai_session_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`    BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`   BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`    TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_relation` (`tenant_id`, `from_repo_id`, `to_repo_id`, `relation_type`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Repository relations (repo-map)';

-- Memory
CREATE TABLE IF NOT EXISTS `memory` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `scope`        VARCHAR(16)     NOT NULL COMMENT 'AGENT/SQUAD/ORG',
  `owner_ref`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'agent_id for AGENT, squad_id for SQUAD, empty for ORG',
  `type`         VARCHAR(32)     DEFAULT NULL COMMENT 'Project knowledge/engineering rules/experience/preferences/pitfall avoidance/organizational knowledge...',
  `title`        VARCHAR(256)    NOT NULL,
  `content_md`   MEDIUMTEXT      DEFAULT NULL COMMENT 'Memory body (Markdown)',
  `status`       VARCHAR(16)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING/ADOPTED/REJECTED',
  `source`       VARCHAR(20)     NOT NULL DEFAULT 'MANUAL' COMMENT 'MANUAL/AI_IMPORT/EXECUTOR_LEARNED/ARTIFACT',
  `source_ref`   JSON            DEFAULT NULL COMMENT 'Source reference (ai_session_id/dispatch_id/artifact_id/link)',
  `source_dedupe_key` VARCHAR(256) DEFAULT NULL COMMENT 'Idempotency key for auto-import sources',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_scope_owner` (`tenant_id`, `scope`, `owner_ref`, `status`),
  KEY `idx_type` (`tenant_id`, `type`),
  UNIQUE KEY `uk_memory_source_dedupe` (`tenant_id`, `source`, `source_dedupe_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Memory';

-- Memory review record
CREATE TABLE IF NOT EXISTS `memory_review` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`         BIGINT UNSIGNED NOT NULL,
  `memory_id`         BIGINT UNSIGNED NOT NULL,
  `reviewer_id`       BIGINT UNSIGNED NOT NULL,
  `decision`          VARCHAR(16)     NOT NULL COMMENT 'ADOPT/REJECT',
  `edited_content_md` MEDIUMTEXT      DEFAULT NULL COMMENT 'Can be edited during review before adoption',
  `comment`           VARCHAR(512)    DEFAULT NULL,
  `gmt_create`        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_memory` (`tenant_id`, `memory_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Memory review record';

-- Skill
CREATE TABLE IF NOT EXISTS `skill` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `type`         VARCHAR(16)     NOT NULL COMMENT 'MCP/SKILLS/PLUGIN',
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Real name (the executor loads by it)',
  `install_spec` JSON            DEFAULT NULL COMMENT 'Install and download spec',
  `description`  VARCHAR(2048)   DEFAULT NULL,
  `source_type`  VARCHAR(32)     NOT NULL DEFAULT 'INSTALL_SPEC' COMMENT 'INSTALL_SPEC/OSS_ZIP',
  `package_oss_ref`   VARCHAR(512) DEFAULT NULL COMMENT 'OSS reference of the directory-uploaded skill zip',
  `package_file_name` VARCHAR(255) DEFAULT NULL COMMENT 'Uploaded zip file name',
  `package_size`      BIGINT       DEFAULT NULL COMMENT 'Uploaded zip size in bytes',
  `package_md5`       VARCHAR(64)  DEFAULT NULL COMMENT 'Uploaded zip md5',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_type_name` (`tenant_id`, `type`, `name`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Skill';

-- Self-evolution candidate control point (lean v1)
CREATE TABLE IF NOT EXISTS `evolution_proposal` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`            BIGINT UNSIGNED NOT NULL,
  `asset_type`           VARCHAR(32)     NOT NULL COMMENT 'MEMORY/REPO_RELATION/SKILL',
  `asset_id`             BIGINT UNSIGNED DEFAULT NULL COMMENT 'Asset ID when revising an existing asset',
  `trigger_type`         VARCHAR(64)     NOT NULL COMMENT 'USER_CORRECTION/SOURCE_INVALIDATED/MOTIF_FAILURE/MANUAL',
  `root_evidence_json`   JSON            NOT NULL COMMENT 'Traceable evidence refs, must not be empty',
  `policy_json`          JSON            DEFAULT NULL COMMENT 'Bayesian policy action and campaign context',
  `candidate_patch_json` JSON            NOT NULL COMMENT 'Asset-specific candidate patch, not in active state',
  `status`               VARCHAR(24)     NOT NULL DEFAULT 'PROPOSED'
      COMMENT 'PROPOSED/TRIAL/VALIDATED/REPLAY_PASSED/REPLAY_FAIL/REPLAY_INCONCLUSIVE/APPROVED/REJECTED/RELEASED/ROLLED_BACK',
  `lifecycle_json`       JSON            DEFAULT NULL COMMENT 'Trial/validation/replay/gates/release/rollback lifecycle payloads',
  `gmt_create`           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`           BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`          BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`           TINYINT         NOT NULL DEFAULT 0,
  `version`              INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_evolution_proposal_status` (`tenant_id`, `status`, `asset_type`),
  KEY `idx_evolution_proposal_asset` (`tenant_id`, `asset_type`, `asset_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Self-evolution candidate control point (lean v1)';

-- Self-evolution evidence and Bayesian Lite posterior snapshot
CREATE TABLE IF NOT EXISTS `evolution_evidence` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`             BIGINT UNSIGNED NOT NULL,
  `asset_type`            VARCHAR(32)     NOT NULL COMMENT 'MEMORY/REPO_RELATION/SKILL',
  `asset_id`              BIGINT UNSIGNED NOT NULL,
  `posterior_type`        VARCHAR(32)     NOT NULL COMMENT 'TRUTH/UTILITY/APPLICABILITY/UPLIFT',
  `context_key`           VARCHAR(256)    NOT NULL COMMENT 'Sparse V1 context bucket',
  `source_type`           VARCHAR(64)     NOT NULL COMMENT 'HUMAN_REVIEW/DETERMINISTIC_TEST/REPLAY_RESULT/...',
  `source_ref`            VARCHAR(512)    NOT NULL COMMENT 'Traceable source ref, e.g. comment:77 or artifact:test-log',
  `outcome`               VARCHAR(16)     NOT NULL COMMENT 'POSITIVE/NEGATIVE',
  `weight`                DOUBLE          NOT NULL,
  `evidence_json`         JSON            DEFAULT NULL,
  `dependency_group`      VARCHAR(256)    DEFAULT NULL COMMENT 'Same-source evidence group, used for deduplication/discounting',
  `idempotency_key`       VARCHAR(256)    DEFAULT NULL COMMENT 'Ledger idempotency key',
  `alpha`                 DOUBLE          NOT NULL,
  `beta`                  DOUBLE          NOT NULL,
  `posterior_mean`        DOUBLE          NOT NULL,
  `effective_sample_size` DOUBLE          NOT NULL,
  `gmt_create`            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `creator_id`            BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_evolution_evidence_latest`
      (`tenant_id`, `asset_type`, `asset_id`, `posterior_type`, `context_key`, `id`),
  KEY `idx_evolution_evidence_source` (`tenant_id`, `source_type`, `source_ref`),
  UNIQUE KEY `uk_evolution_evidence_idempotency` (`tenant_id`, `idempotency_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Self-evolution evidence and Bayesian Lite posterior snapshot';

-- =============================================================================
-- Detailed design 06 — SDLC orchestration (workflow + step)
-- =============================================================================

-- SDLC workflow definition header
CREATE TABLE IF NOT EXISTS `sdlc` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT UNSIGNED NOT NULL,
  `name`          VARCHAR(128)    NOT NULL,
  `description`   VARCHAR(512)    DEFAULT NULL,
  `work_type`     VARCHAR(16)     DEFAULT NULL COMMENT 'REQ/TASK/BUG (nullable = generic)',
  `status`        VARCHAR(16)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/ENABLED/DISABLED',
  `is_default`    TINYINT         NOT NULL DEFAULT 0,
  `entry_step_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Entry step (= the step with the smallest order)',
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`    BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`   BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`    TINYINT         NOT NULL DEFAULT 0,
  `version`       INT             NOT NULL DEFAULT 0,
  `stage_timing_enabled` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Record workflow stage durations and the analysis snapshot at dispatch time, 0 off, 1 on',
  PRIMARY KEY (`id`),
  KEY `idx_type_status` (`tenant_id`, `work_type`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='SDLC workflow definition';

-- SDLC step
CREATE TABLE IF NOT EXISTS `sdlc_step` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`            BIGINT UNSIGNED NOT NULL,
  `sdlc_id`              BIGINT UNSIGNED NOT NULL,
  `step_order`           INT             NOT NULL COMMENT 'Step order (unique and monotonic within the same sdlc; soft-deleted rows are set to -id to release the positive slot)',
  `name`                 VARCHAR(128)    NOT NULL,
  `kind`                 VARCHAR(32)     DEFAULT NULL COMMENT 'Internal step type: analysis/implementation/test/handoff etc.',
  `instruction_md`       MEDIUMTEXT      DEFAULT NULL COMMENT 'Detailed instructions for the agent executing this step',
  `checklist_json`       JSON            DEFAULT NULL COMMENT 'Execution checklist array',
  `gate_policy_json`     JSON            DEFAULT NULL COMMENT 'Step entry/exit gate policy',
  `required`             TINYINT         NOT NULL DEFAULT 1 COMMENT 'Whether the step is required',
  `timeout_seconds`      INT             DEFAULT NULL COMMENT 'Suggested step timeout',
  `retry_budget`         INT             DEFAULT NULL COMMENT 'Suggested step retry budget',
  `code`                 VARCHAR(64)     DEFAULT NULL COMMENT 'Deprecated: legacy step code',
  `handler_type`         VARCHAR(16)     DEFAULT NULL COMMENT 'Deprecated: legacy AGENT/HUMAN routing field',
  `handler_role_ref`     VARCHAR(64)     DEFAULT NULL COMMENT 'Deprecated: legacy target role code',
  `status_on_enter_code` VARCHAR(64)     DEFAULT NULL COMMENT 'Deprecated: legacy entry status',
  `on_success`           JSON            DEFAULT NULL COMMENT 'Deprecated: legacy success transition',
  `on_fail`              JSON            DEFAULT NULL COMMENT 'Deprecated: legacy failure transition',
  `gmt_create`           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`           BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`          BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`           TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sdlc_order` (`tenant_id`, `sdlc_id`, `step_order`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='SDLC step';

-- =============================================================================
-- Detailed design 08 — Cross-cutting (notification + AI usage quota + system setting)
-- =============================================================================

-- Notification
CREATE TABLE IF NOT EXISTS `notification` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT UNSIGNED NOT NULL,
  `scope`         VARCHAR(16)     NOT NULL DEFAULT 'WORKSPACE' COMMENT 'WORKSPACE in-workspace notification / PLATFORM platform-level notification (tenant_id = 0)',
  `recipient_id`  BIGINT UNSIGNED NOT NULL COMMENT 'Recipient user',
  `type`          VARCHAR(32)     NOT NULL COMMENT 'MEMORY_REVIEW/AGENT_REVIEW/HUMAN_HANDOFF/DISPATCH_ALERT/MENTION/AI_DONE',
  `title`         VARCHAR(256)    NOT NULL,
  `content`       VARCHAR(1024)   DEFAULT NULL COMMENT 'Summary text',
  `link`          VARCHAR(512)    DEFAULT NULL COMMENT 'Frontend navigation route',
  `ref_type`      VARCHAR(64)     DEFAULT NULL,
  `ref_id`        BIGINT UNSIGNED DEFAULT NULL,
  `status`        VARCHAR(16)     NOT NULL DEFAULT 'UNREAD' COMMENT 'UNREAD/READ',
  `channels_json` JSON            DEFAULT NULL COMMENT 'Delivered channels and results',
  `related_links_json` TEXT       DEFAULT NULL COMMENT 'Optional snapshot of old and new work item links',
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_recipient` (`tenant_id`, `recipient_id`, `status`, `gmt_create`),
  KEY `idx_recipient_scope` (`recipient_id`, `scope`, `status`, `gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Notification';

-- Workspace creation permission request: the pending_marker unique key guarantees only one pending request per user; set to NULL after processing.
CREATE TABLE IF NOT EXISTS `workspace_creation_request` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`        BIGINT UNSIGNED NOT NULL COMMENT 'Requester',
  `status`         VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING / FULFILLED',
  `pending_marker` TINYINT         DEFAULT 1 COMMENT '1 while pending, set to NULL after processing',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_pending` (`user_id`, `pending_marker`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace creation permission request';

-- Notification preference
CREATE TABLE IF NOT EXISTS `notify_pref` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`  BIGINT UNSIGNED NOT NULL,
  `user_id`    BIGINT UNSIGNED NOT NULL,
  `type`       VARCHAR(32)     NOT NULL COMMENT 'Notification type',
  `in_app`     TINYINT         NOT NULL DEFAULT 1 COMMENT 'In-app (0/1)',
  `dingtalk`   TINYINT         NOT NULL DEFAULT 1 COMMENT 'DingTalk (0/1)',
  `feishu`    TINYINT         NOT NULL DEFAULT 0 COMMENT 'Feishu (0/1)',
  `gmt_create` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_type` (`tenant_id`, `user_id`, `type`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Notification preference';

-- AI usage (aggregated by tenant + period + scene)
CREATE TABLE IF NOT EXISTS `ai_usage` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT UNSIGNED NOT NULL,
  `period`        VARCHAR(7)      NOT NULL COMMENT 'Metering period, e.g. 2026-07',
  `scene`         VARCHAR(20)     NOT NULL COMMENT 'AI scene or ALL aggregate',
  `call_count`    BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Call count',
  `input_tokens`  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `output_tokens` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_usage` (`tenant_id`, `period`, `scene`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='AI usage metering';

-- Dispatch-level AI token usage detail (reported by runtime usage.json / daemon usage)
CREATE TABLE IF NOT EXISTS `dispatch_ai_usage` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `workitem_id`        BIGINT UNSIGNED NOT NULL,
  `dispatch_id`        BIGINT UNSIGNED NOT NULL,
  `agent_id`           BIGINT UNSIGNED DEFAULT NULL,
  `executor_id`        BIGINT UNSIGNED DEFAULT NULL,
  `artifact_id`        BIGINT UNSIGNED DEFAULT NULL,
  `step_id`            VARCHAR(64)     NOT NULL DEFAULT '',
  `provider`           VARCHAR(64)     NOT NULL,
  `model`              VARCHAR(128)    NOT NULL,
  `input_tokens`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `output_tokens`      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_read_tokens`  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_write_tokens` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `reasoning_tokens`   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `credits`            DECIMAL(12,4)   DEFAULT NULL,
  `total_tokens`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `raw_json`           JSON            DEFAULT NULL,
  `usage_at`           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dispatch_step_provider_model` (`tenant_id`, `dispatch_id`, `step_id`, `provider`, `model`),
  KEY `idx_usage_at` (`tenant_id`, `usage_at`),
  KEY `idx_agent_usage_at` (`tenant_id`, `agent_id`, `usage_at`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Dispatch-level AI token usage detail';

-- Conversation-level AI token usage detail (all conversation channels; workitem_id is set only for work item-bound conversations)
CREATE TABLE IF NOT EXISTS `agent_conversation_usage` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `workitem_id`        BIGINT UNSIGNED DEFAULT NULL COMMENT 'Only set for conversations with biz_ref_type=WORKITEM',
  `conversation_id`    BIGINT UNSIGNED NOT NULL,
  `turn_id`            BIGINT UNSIGNED NOT NULL,
  `agent_id`           BIGINT UNSIGNED DEFAULT NULL,
  `executor_id`        BIGINT UNSIGNED DEFAULT NULL,
  `channel`            VARCHAR(64)     NOT NULL DEFAULT '' COMMENT 'PLATFORM_ASSISTANT / WORKITEM_CLARIFICATION / ...',
  `provider`           VARCHAR(64)     NOT NULL DEFAULT '',
  `model`              VARCHAR(128)    NOT NULL DEFAULT '',
  `input_tokens`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `output_tokens`      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_read_tokens`  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_write_tokens` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `reasoning_tokens`   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `credits`            DECIMAL(12,4)   DEFAULT NULL,
  `usage_at`           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conversation_turn` (`tenant_id`, `conversation_id`, `turn_id`),
  KEY `idx_usage_at` (`tenant_id`, `usage_at`),
  KEY `idx_agent_usage_at` (`tenant_id`, `agent_id`, `usage_at`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`, `channel`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Conversation-level AI token usage details (all conversation channels)';

-- AI quota
CREATE TABLE IF NOT EXISTS `ai_quota` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`         BIGINT UNSIGNED NOT NULL,
  `period_type`       VARCHAR(16)     NOT NULL DEFAULT 'MONTH' COMMENT 'Metering period type',
  `max_calls`         BIGINT UNSIGNED DEFAULT NULL COMMENT 'Max calls per period (null = system default)',
  `max_tokens`        BIGINT UNSIGNED DEFAULT NULL COMMENT 'Max tokens per period',
  `concurrency_limit` INT             DEFAULT NULL COMMENT 'Concurrency limit (drives the ai:concur semaphore)',
  `gmt_create`        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant` (`tenant_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='AI quota';

-- System setting (tenant-level key-value, grouped)
CREATE TABLE IF NOT EXISTS `system_setting` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT UNSIGNED NOT NULL,
  `setting_group`  VARCHAR(32)     NOT NULL COMMENT 'AI/STORAGE/NOTIFY/DEFAULTS',
  `setting_key`    VARCHAR(128)    NOT NULL,
  `value_json`     JSON            DEFAULT NULL COMMENT 'No plaintext persisted when is_secret=1',
  `is_secret`      TINYINT         NOT NULL DEFAULT 0,
  `credential_ref` TEXT            DEFAULT NULL COMMENT 'SecretCrypto ciphertext when is_secret is set',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`     TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_setting` (`tenant_id`, `setting_group`, `setting_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='System setting';

-- External platform identity (global table, no tenant_id)
CREATE TABLE IF NOT EXISTS `external_principal` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `provider` VARCHAR(32) NOT NULL COMMENT 'Source platform, e.g. AONE or JIRA',
  `subject_id` VARCHAR(128) NOT NULL COMMENT 'Stable subject ID on the source side',
  `display_name` VARCHAR(256) DEFAULT NULL COMMENT 'Display name on the source side',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_principal` (`provider`, `subject_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External platform identity principal';

-- External project binding
CREATE TABLE IF NOT EXISTS `external_project_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `external_project_id` VARCHAR(64) NOT NULL,
  `external_project_name` VARCHAR(256) DEFAULT NULL,
  `base_url` VARCHAR(512) NOT NULL,
  `client_key` VARCHAR(128) NOT NULL,
  `credential_ref` TEXT NOT NULL COMMENT 'SecretCrypto encrypted ciphertext',
  `region_id` VARCHAR(16) NOT NULL DEFAULT '1',
  `writeback_staff_id` VARCHAR(64) DEFAULT NULL,
  `poll_interval_seconds` INT NOT NULL DEFAULT 3,
  `enabled` TINYINT NOT NULL DEFAULT 1,
  `last_success_at` DATETIME(3) DEFAULT NULL,
  `reconcile_cursor` VARCHAR(512) DEFAULT NULL COMMENT 'Batch reconciliation cursor for linked work items',
  `comment_poll_watermark` DATETIME(3) DEFAULT NULL COMMENT 'Upper bound of modified time fully scanned by the independent comment pipeline',
  `last_error` TEXT DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_provider_project` (`tenant_id`, `provider`, `external_project_id`, `is_deleted`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External project binding';

-- External work item mapping
CREATE TABLE IF NOT EXISTS `external_workitem_link` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `binding_id` BIGINT UNSIGNED NOT NULL,
  `external_project_id` VARCHAR(64) NOT NULL,
  `external_workitem_id` VARCHAR(64) NOT NULL,
  `external_work_type` VARCHAR(32) DEFAULT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `external_url` VARCHAR(1024) DEFAULT NULL COMMENT 'Original URL of the external work item',
  `source_status_id` VARCHAR(64) DEFAULT NULL COMMENT 'Source business status ID',
  `source_status_name` VARCHAR(128) DEFAULT NULL COMMENT 'Source business status name',
  `source_lifecycle` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Source lifecycle: ACTIVE, CLOSED, DELETED, or UNAVAILABLE',
  `reporter_principal_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Normalized identity principal of the requirement reporter',
  `business_owner_principal_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Normalized identity principal of the current business owner',
  `principal_relations_json` JSON DEFAULT NULL COMMENT 'Identity participation relation groups defined by the source system',
  `remote_updated_at` DATETIME(3) DEFAULT NULL,
  `remote_version_hash` VARCHAR(64) DEFAULT NULL,
  `last_sync_direction` VARCHAR(16) DEFAULT NULL,
  `last_sync_at` DATETIME(3) DEFAULT NULL COMMENT 'Last successful sync time of this work item',
  `sync_status` VARCHAR(32) NOT NULL DEFAULT 'HEALTHY' COMMENT 'Sync status: HEALTHY, DELAYED, ACTION_REQUIRED, MAPPING_MISSING, MAPPING_INVALID, LOCAL_UPDATE_FAILED or DEFERRED_ACTIVE_EXECUTION',
  `last_error_code` VARCHAR(64) DEFAULT NULL COMMENT 'Stable work-item-level error code',
  `last_error` TEXT DEFAULT NULL COMMENT 'Sanitized work item sync error summary',
  `comment_sync_cursor` VARCHAR(128) NOT NULL DEFAULT '0' COMMENT 'Highest Aone commentId already synced',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_workitem_scope` (`tenant_id`, `binding_id`, `external_workitem_id`),
  UNIQUE KEY `uk_external_workitem_identity` (`tenant_id`, `provider`, `external_workitem_id`),
  UNIQUE KEY `uk_local_workitem` (`tenant_id`, `workitem_id`, `provider`),
  KEY `idx_workitem_binding_reconcile` (`binding_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External work item mapping';

-- External work item import record
CREATE TABLE IF NOT EXISTS `external_workitem_import_record` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `source_system` VARCHAR(32) NOT NULL,
  `external_workitem_id` VARCHAR(128) NOT NULL,
  `workitem_id` BIGINT UNSIGNED DEFAULT NULL,
  `request_id` VARCHAR(128) DEFAULT NULL,
  `status` VARCHAR(32) NOT NULL,
  `failure_reason` TEXT DEFAULT NULL,
  `source_url` VARCHAR(512) DEFAULT NULL,
  `raw_payload_json` JSON DEFAULT NULL,
  `extensions_json` JSON DEFAULT NULL,
  `field_mappings_json` JSON DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_external_import` (`tenant_id`, `source_system`, `external_workitem_id`, `gmt_create`),
  KEY `idx_import_request` (`tenant_id`, `request_id`),
  KEY `idx_import_status` (`tenant_id`, `status`, `gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External work item import record';

-- External comment mapping
CREATE TABLE IF NOT EXISTS `external_comment_link` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `binding_id` BIGINT UNSIGNED NOT NULL,
  `external_workitem_id` VARCHAR(64) NOT NULL,
  `external_comment_id` VARCHAR(64) NOT NULL,
  `workitem_comment_id` BIGINT UNSIGNED NOT NULL,
  `direction` VARCHAR(16) NOT NULL,
  `source_updated_at` DATETIME(3) DEFAULT NULL COMMENT 'Comment update time on the source side',
  `source_status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Source comment status: ACTIVE or DELETED',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_comment_scope`
    (`tenant_id`, `binding_id`, `external_workitem_id`, `external_comment_id`),
  KEY `idx_local_comment` (`tenant_id`, `workitem_comment_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External comment mapping';

-- External status mapping (deprecated: since V057 imports all land in the initial node of the default template; nodes are no longer selected/created by source status,
-- This table is no longer read or written by any code. Legacy databases are migrated via docs/migration/V075__unify_status_kanban.sql;
-- the table structure and data are kept for rollback during the observation period and can be dropped afterwards.)
CREATE TABLE IF NOT EXISTS `external_status_mapping` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `binding_id` BIGINT UNSIGNED NOT NULL,
  `external_issue_type_id` VARCHAR(64) DEFAULT NULL,
  `external_status_id` VARCHAR(64) DEFAULT NULL,
  `external_status_name` VARCHAR(128) NOT NULL,
  `work_type` VARCHAR(16) NOT NULL,
  `status_node_id` BIGINT UNSIGNED NOT NULL,
  `enabled` TINYINT NOT NULL DEFAULT 1,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_status` (`tenant_id`, `provider`, `binding_id`, `external_status_name`, `work_type`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External status mapping';

-- Explicit mapping from source business status to local status node (work item #55817: external work item status keeps syncing back into AutoWonder).
-- Unlike the deprecated external_status_mapping above: this table explicitly configures the target node by (binding + work item type + source status name),
-- maintained only by admins, with no name guessing; an unconfigured entry is treated as a mapping gap and reported as such.

-- External comment write-back receipts (compatible with the legacy write-back queue)
CREATE TABLE IF NOT EXISTS `integration_outbox` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `binding_id` BIGINT UNSIGNED NOT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `event_type` VARCHAR(32) NOT NULL,
  `payload_json` JSON NOT NULL,
  `operation_key` VARCHAR(191) NOT NULL COMMENT 'Comment semantic idempotency key; legacy tasks use legacy:<id>',
  `lock_version` BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Numeric fence for execution preemption and recovery takeover',
  `status` VARCHAR(32) NOT NULL,
  `retry_count` INT NOT NULL DEFAULT 0,
  `next_retry_at` DATETIME(3) DEFAULT NULL,
  `last_error` TEXT DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_operation` (`tenant_id`, `provider`, `binding_id`, `operation_key`),
  KEY `idx_pending` (`provider`, `status`, `next_retry_at`),
  KEY `idx_receipt_recovery` (`status`, `gmt_modified`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External comment write-back receipts and legacy write-back queue';

-- Aone OpenAPI global rate-limit bucket
CREATE TABLE IF NOT EXISTS `aone_rate_bucket` (
  `client_key` VARCHAR(128) NOT NULL COMMENT 'Rate-limit client identifier',
  `capacity` DECIMAL(10,3) NOT NULL COMMENT 'Bucket capacity',
  `tokens` DECIMAL(10,3) NOT NULL COMMENT 'Current token count',
  `refill_per_sec` DECIMAL(10,6) NOT NULL COMMENT 'Tokens refilled per second',
  `last_refill_ms` BIGINT NOT NULL COMMENT 'Last refill time, Unix milliseconds',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`client_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Aone OpenAPI global rate-limit bucket';

INSERT IGNORE INTO `aone_rate_bucket`
  (`client_key`, `capacity`, `tokens`, `refill_per_sec`, `last_refill_ms`)
VALUES
  ('auto-wonder', 100.000, 100.000, 1.666667, ROUND(UNIX_TIMESTAMP(NOW(3)) * 1000));

-- -----------------------------------------------------------------------------
-- Squad templates
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `squad_template` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'null = system built-in, non-null = tenant-created',
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Template name',
  `description`  VARCHAR(512)    DEFAULT NULL COMMENT 'Template description',
  `squad_size`   INT             NOT NULL DEFAULT 1 COMMENT 'Squad size',
  `icon`         VARCHAR(64)     DEFAULT NULL COMMENT 'Icon identifier (solo/pair/team)',
  `tags`         VARCHAR(256)    DEFAULT NULL COMMENT 'Tags, comma-separated',
  `content_json` MEDIUMTEXT      NOT NULL COMMENT 'Full squad configuration JSON (squad+agents+sdlc)',
  `status`       VARCHAR(16)     NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE/DISABLED',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_tenant_status` (`tenant_id`, `status`, `is_deleted`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Squad template';

-- MCP long-lived access token (a personal asset of the user, not owned by a workspace; permissions are resolved at call time from the passed workspaceId)
CREATE TABLE IF NOT EXISTS `mcp_access_token` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL COMMENT 'User owning the token',
  `name` VARCHAR(128) NOT NULL,
  `token_hash` CHAR(64) NOT NULL,
  `token_prefix` VARCHAR(32) NOT NULL,
  `last_used_at` DATETIME(3) DEFAULT NULL,
  `revoked_at` DATETIME(3) DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_mcp_token_hash` (`token_hash`),
  KEY `idx_mcp_token_user` (`user_id`, `is_deleted`),
  KEY `idx_mcp_token_prefix` (`token_prefix`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='MCP long-lived access token (personal asset)';

-- Work item comment targeted Worker delivery status
CREATE TABLE IF NOT EXISTS `workitem_comment_delivery` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'Delivery record ID',
  `tenant_id` BIGINT UNSIGNED NOT NULL COMMENT 'Tenant ID',
  `source_type` VARCHAR(32) NOT NULL DEFAULT 'WORKITEM',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item ID',
  `comment_id` BIGINT UNSIGNED NOT NULL COMMENT 'Source comment ID; the body of record is in workitem_comment',
  `target_agent_id` BIGINT UNSIGNED NOT NULL COMMENT 'Target agent ID being @-mentioned',
  `dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Dispatch ID actually carrying this interaction',
  `executor_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Executor ID actually receiving this interaction',
  `reply_comment_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Agent reply comment ID generated by this side-channel interaction',
  `status` VARCHAR(16) NOT NULL DEFAULT 'QUEUED' COMMENT 'Delivery status: QUEUED/DELIVERED/APPLIED/FAILED',
  `error` VARCHAR(1024) DEFAULT NULL COMMENT 'Delivery or execution failure reason',
  `delivered_at` DATETIME(3) DEFAULT NULL COMMENT 'Time sent to the Runtime',
  `applied_at` DATETIME(3) DEFAULT NULL COMMENT 'Time when the Runtime confirmed processing',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Creation time',
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT 'Last modification time',
  PRIMARY KEY (`id`),
  `retry_dispatch_id` BIGINT NOT NULL DEFAULT 0,
  UNIQUE KEY `uk_comment_delivery_agent` (`tenant_id`, `comment_id`, `target_agent_id`, `retry_dispatch_id`),
  KEY `idx_delivery_recovery` (`status`, `gmt_modified`, `id`),
  KEY `idx_comment_delivery_queue` (`tenant_id`, `workitem_id`, `target_agent_id`, `status`),
  KEY `idx_comment_delivery_dispatch` (`tenant_id`, `dispatch_id`, `status`),
  KEY `idx_comment_delivery_reply` (`tenant_id`, `reply_comment_id`),
  KEY `idx_delivery_source` (`tenant_id`, `source_type`, `workitem_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item comment targeted Worker delivery status';

-- DingTalk agent conversation capability: robot binding + work item-independent conversations + turns.
-- (Community docs/migration numbering starts at V036; this group of tables is already included in this baseline, with no corresponding migration files.)
-- binding_mode: LEGACY legacy standalone robot (credentials in this row) / SHARED workspace shared group chat binding (credentials in the platform GROUP_CHAT config).
-- The legacy_identity generated column keeps LEGACY robot identities unique while allowing any number of SHARED rows (value NULL).
CREATE TABLE IF NOT EXISTS `dingtalk_robot_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `binding_mode` VARCHAR(16) NOT NULL DEFAULT 'LEGACY' COMMENT 'LEGACY / SHARED',
  `platform_config_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'platform_im_channel_config.id referenced by SHARED',
  `group_id` VARCHAR(256) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'SHARED external group ID, exact match after whitespace stripping',
  `app_key` VARCHAR(128) NOT NULL,
  `credential_ref` TEXT NULL COMMENT 'LEGACY appSecret ciphertext reference (SecretCrypto); must be NULL for SHARED',
  `robot_code` VARCHAR(128) NOT NULL,
  `agent_id` BIGINT NOT NULL COMMENT 'Associated agent',
  `transport_mode` VARCHAR(32) NOT NULL DEFAULT 'HTTP_CALLBACK',
  `callback_token` VARCHAR(128) NULL,
  `base_url` VARCHAR(256) NULL,
  `region_id` VARCHAR(64) NULL,
  `stream_env` VARCHAR(32) NULL COMMENT 'DingTalk Stream environment: ONLINE/PRE/OVERSEA/OVERSEA_PRE',
  `route_version` BIGINT NOT NULL DEFAULT 0 COMMENT 'Incremented on routing changes such as group/agent/robot identity/enable-disable',
  `legacy_identity` VARCHAR(128) GENERATED ALWAYS AS (
    CASE WHEN `binding_mode` = 'LEGACY' THEN `robot_code` ELSE NULL END
  ) STORED,
  `last_success_at` DATETIME NULL,
  `last_error` VARCHAR(1024) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `creator_id` BIGINT NULL,
  `modifier_id` BIGINT NULL,
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dingtalk_legacy_identity` (`legacy_identity`),
  UNIQUE KEY `uk_dingtalk_shared_group` (`platform_config_id`, `group_id`),
  KEY `idx_tenant_agent` (`tenant_id`, `agent_id`),
  KEY `idx_dingtalk_robot_code` (`robot_code`),
  KEY `idx_dingtalk_shared_agent` (`tenant_id`, `agent_id`, `binding_mode`),
  CONSTRAINT `chk_dingtalk_binding_mode` CHECK (
    (`binding_mode` = 'LEGACY' AND `platform_config_id` IS NULL AND `group_id` IS NULL
      AND `credential_ref` IS NOT NULL AND `credential_ref` <> '')
    OR (`binding_mode` = 'SHARED' AND `platform_config_id` IS NOT NULL AND `group_id` IS NOT NULL
      AND `credential_ref` IS NULL)
  )
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='DingTalk robot binding (standalone/shared group chat)';

-- Execute before deploying Feishu channel support; existing conversation tables are reused.
CREATE TABLE IF NOT EXISTS `feishu_robot_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `binding_mode` VARCHAR(16) NOT NULL DEFAULT 'LEGACY' COMMENT 'LEGACY / SHARED',
  `platform_config_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'platform_im_channel_config.id referenced by SHARED',
  `group_id` VARCHAR(256) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL COMMENT 'SHARED chat_id, exact match after whitespace stripping',
  `app_id` VARCHAR(128) NOT NULL,
  `credential_ref` TEXT NULL COMMENT 'SecretCrypto encrypted App Secret / Verification Token / Encrypt Key JSON; must be NULL for SHARED',
  `agent_id` BIGINT NOT NULL,
  `route_version` BIGINT NOT NULL DEFAULT 0 COMMENT 'Incremented on routing changes such as group/agent/app identity/enable-disable',
  `legacy_identity` VARCHAR(128) GENERATED ALWAYS AS (
    CASE WHEN `binding_mode` = 'LEGACY' THEN `app_id` ELSE NULL END
  ) STORED,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
  `last_success_at` DATETIME NULL,
  `last_error` VARCHAR(1024) NULL,
  `creator_id` BIGINT NULL,
  `modifier_id` BIGINT NULL,
  `version` INT NOT NULL DEFAULT 0,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_feishu_legacy_identity` (`legacy_identity`),
  UNIQUE KEY `uk_feishu_shared_group` (`platform_config_id`, `group_id`),
  KEY `idx_feishu_tenant_agent` (`tenant_id`, `agent_id`),
  KEY `idx_feishu_app_id` (`app_id`),
  KEY `idx_feishu_shared_agent` (`tenant_id`, `agent_id`, `binding_mode`),
  CONSTRAINT `chk_feishu_binding_mode` CHECK (
    (`binding_mode` = 'LEGACY' AND `platform_config_id` IS NULL AND `group_id` IS NULL
      AND `credential_ref` IS NOT NULL AND `credential_ref` <> '')
    OR (`binding_mode` = 'SHARED' AND `platform_config_id` IS NOT NULL AND `group_id` IS NOT NULL
      AND `credential_ref` IS NULL)
  )
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Feishu enterprise self-built app binding (standalone/shared group chat)';

CREATE TABLE IF NOT EXISTS `feishu_message_inbox` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `binding_id` BIGINT NOT NULL,
  `tenant_id` BIGINT NOT NULL,
  `agent_id` BIGINT NOT NULL COMMENT 'Agent at receipt time; never reroute after a binding change',
  `message_id` VARCHAR(128) NOT NULL,
  `payload` MEDIUMTEXT NOT NULL,
  `receipt_context` MEDIUMTEXT NULL COMMENT 'Routing snapshot JSON at receive time; NULL means a pre-upgrade record',
  `platform_config_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Platform group chat config at receive time for SHARED; NULL means a standalone app',
  `group_id` VARCHAR(128) DEFAULT NULL COMMENT 'Group ID at receive time for SHARED',
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `attempts` INT NOT NULL DEFAULT 0,
  `available_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_error` VARCHAR(1024) NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_feishu_inbound` (`binding_id`, `message_id`),
  UNIQUE KEY `uk_feishu_shared_receipt` (`platform_config_id`, `group_id`, `message_id`),
  KEY `idx_feishu_inbox_poll` (`status`, `available_at`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Persistent inbox for Feishu callbacks';

CREATE TABLE IF NOT EXISTS `agent_conversation` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `owner_user_id` BIGINT NULL COMMENT 'PLATFORM_ASSISTANT immutable owner',
  `agent_id` BIGINT NOT NULL,
  `agent_version_id` BIGINT NULL COMMENT 'Online AgentVersion used by the latest turn',
  `channel` VARCHAR(32) NOT NULL COMMENT 'DINGTALK / WORKITEM_CLARIFICATION / PLATFORM_ASSISTANT etc.',
  `biz_ref_type` VARCHAR(32) NULL COMMENT 'WORKITEM etc.',
  `biz_ref_id` BIGINT NULL COMMENT 'workitem id etc.',
  `channel_conversation_id` VARCHAR(256) NOT NULL COMMENT 'DingTalk openConversationId or opaque UUID',
  `title` VARCHAR(255) NULL,
  `title_source` VARCHAR(16) NULL COMMENT 'AUTO/USER',
  `cli_session_ref` VARCHAR(256) NULL COMMENT 'CLI session id, used for --resume',
  `executor_id` BIGINT NULL COMMENT 'Sticky executor',
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `last_turn_at` DATETIME NULL,
  `archived_at` DATETIME NULL,
  `deleted_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conv` (`tenant_id`, `channel`, `channel_conversation_id`, `agent_id`),
  KEY `idx_conversation_agent_version` (`tenant_id`, `agent_version_id`),
  KEY `idx_biz_ref` (`tenant_id`, `channel`, `biz_ref_type`, `biz_ref_id`, `agent_id`, `gmt_create`),
  KEY `idx_platform_owner_list` (`tenant_id`, `channel`, `owner_user_id`, `deleted_at`, `last_turn_at`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Agent conversation thread';

CREATE TABLE IF NOT EXISTS `agent_conversation_turn` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `direction` VARCHAR(8) NOT NULL COMMENT 'IN / OUT',
  `content` MEDIUMTEXT NULL,
  `external_msg_id` VARCHAR(256) NULL COMMENT 'Inbound idempotency unique key',
  `request_id` VARCHAR(128) NULL COMMENT 'Inbound HTTP requestId, used to correlate async response logs',
  `source_context` MEDIUMTEXT NULL COMMENT 'JSON source context for inbound channel reply delivery',
  `submitted_user_id` BIGINT NULL COMMENT 'Authenticated web sender; NULL for legacy and non-web turns',
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `error` VARCHAR(1024) NULL,
  `source_inbound_turn_id` BIGINT UNSIGNED NULL COMMENT 'Inbound turn corresponding to the IM reply; NULL means non-IM or a pre-upgrade record',
  `delivery_status` VARCHAR(16) NULL COMMENT 'PENDING/SENDING/SENT/FAILED/CANCELED/UNKNOWN; IM OUT only',
  `delivery_attempt` INT NOT NULL DEFAULT 0 COMMENT 'Reply delivery attempt count',
  `delivery_available_at` DATETIME(3) NULL COMMENT 'Next claimable time',
  `delivery_error` TEXT NULL COMMENT 'Delivery diagnostics, does not override the business error',
  `last_dispatch_at` DATETIME DEFAULT NULL COMMENT 'Time of the last delivery of this turn to the runtime',
  `dispatch_attempt` INT NOT NULL DEFAULT 0 COMMENT 'Number of times this turn was delivered to the runtime',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_msg` (`tenant_id`, `external_msg_id`),
  UNIQUE KEY `uk_turn_source_inbound` (`tenant_id`, `source_inbound_turn_id`),
  KEY `idx_conversation` (`conversation_id`),
  KEY `idx_conv_status_direction` (`tenant_id`, `conversation_id`, `direction`, `status`, `id`),
  KEY `idx_turn_recovery_cursor` (`status`, `direction`, `id`),
  KEY `idx_turn_processing_dispatch` (`status`, `direction`, `last_dispatch_at`, `gmt_create`, `id`),
  KEY `idx_turn_delivery_claim` (`delivery_status`, `delivery_available_at`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Conversation turn (inbound/outbound)';

CREATE TABLE IF NOT EXISTS `agent_conversation_turn_event` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NOT NULL,
  `dispatch_attempt` INT NOT NULL,
  `event_seq` BIGINT NOT NULL,
  `chunk_index` INT NOT NULL DEFAULT 0,
  `chunk_count` INT NOT NULL DEFAULT 1,
  `event_type` VARCHAR(32) NOT NULL,
  `payload_fragment` MEDIUMTEXT NOT NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_turn_event_chunk` (`tenant_id`, `turn_id`, `dispatch_attempt`, `event_seq`, `chunk_index`),
  KEY `idx_replay` (`tenant_id`, `conversation_id`, `id`),
  KEY `idx_turn_event_page` (`tenant_id`, `conversation_id`, `turn_id`, `id`),
  KEY `idx_cleanup` (`gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Provider event chunks for conversation turns';

-- Pending requests for ACP elicitation (agent asks the user a question) (V049__conversation_elicitation).
--
-- Why a separate table instead of reusing agent_conversation_turn_event:
-- the card needs mutable state (PENDING → ANSWERED/DECLINED/EXPIRED/CANCELED) and
-- a unique constraint on requestId, while the event table is an append-only sharded log.
CREATE TABLE IF NOT EXISTS `agent_conversation_elicitation` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NOT NULL,
  `request_id` VARCHAR(64) NOT NULL COMMENT 'Pending request identifier generated by the executor',
  `mode` VARCHAR(16) NOT NULL DEFAULT 'form',
  `message` VARCHAR(1024) NULL,
  `schema_json` MEDIUMTEXT NULL COMMENT 'ACP requestedSchema stored verbatim',
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/ANSWERED/DECLINED/EXPIRED/CANCELED',
  `answer_json` MEDIUMTEXT NULL,
  `answer_protocol_version` INT NULL,
  `dispatch_attempt` INT NULL,
  `executor_id` BIGINT NULL,
  `answer_id` VARCHAR(64) NULL,
  `delivery_status` VARCHAR(16) NULL,
  `delivery_deadline` DATETIME NULL,
  `next_delivery_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conv_request` (`tenant_id`, `conversation_id`, `request_id`),
  KEY `idx_turn` (`tenant_id`, `turn_id`),
  KEY `idx_pending_expiry` (`status`, `gmt_create`),
  KEY `idx_answer_delivery_due` (`delivery_status`, `next_delivery_at`, `id`),
  KEY `idx_answer_conversation_recent` (`tenant_id`, `conversation_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='ACP elicitation card pending request';

-- Workspace access request (V048__workspace_access_request): any signed-in user can request to join a workspace; ADMIN approves.
-- pending_marker is a generated column (1 when PENDING, NULL otherwise); together with the unique key it guarantees at the database level
-- at most one PENDING request per (tenant_id, requester_id), while still allowing re-application after rejection.
CREATE TABLE IF NOT EXISTS `workspace_access_request` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`       BIGINT UNSIGNED NOT NULL COMMENT 'Target workspace ID',
  `requester_id`    BIGINT UNSIGNED NOT NULL COMMENT 'Requester user ID',
  `requested_level` VARCHAR(20)     NOT NULL COMMENT 'READ_ONLY / READ_WRITE / ADMIN',
  `status`          VARCHAR(20)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING / APPROVED / REJECTED',
  `pending_marker`  TINYINT GENERATED ALWAYS AS (CASE WHEN status = 'PENDING' THEN 1 ELSE NULL END) STORED,
  `reviewer_id`     BIGINT UNSIGNED NULL     COMMENT 'Reviewer user ID',
  `reject_reason`   VARCHAR(512)    NULL     COMMENT 'Rejection reason',
  `gmt_create`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_tenant_status` (`tenant_id`, `status`),
  KEY `idx_requester` (`requester_id`, `status`),
  UNIQUE KEY `uk_workspace_access_request_pending` (`tenant_id`, `requester_id`, `pending_marker`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace access request';

SET FOREIGN_KEY_CHECKS = 1;

-- =============================================================================
-- Table list (64 tables)
-- Design 01: user, platform_branding_config, org, org_member, org_invite, audit_log
-- Design 02: status_template, status_node, status_transition, scheduled_task,
--         scheduled_task_run, workitem,
--         workitem_comment, workitem_event, clarification, executor, dispatch, artifact,
--         workitem_comment_delivery, workitem_comment_mention
-- Design 03: agent, agent_version, agent_repo_perm, agent_skill, agent_memory_ref,
--         squad, squad_member
-- Design 04: ai_session, ai_message
-- Design 05: repo, repo_conclusion, repo_relation, memory, memory_review, skill
-- Design 06: sdlc, sdlc_step
-- Design 08: notification, notify_pref, ai_usage, ai_quota, system_setting
-- Templates: squad_template
-- Integration: external_principal, external_project_binding, external_workitem_link,
--       external_comment_link, external_status_mapping,
--       integration_outbox
-- MCP: mcp_access_token
-- Platform IM: platform_im_channel_config, user_im_identity
-- DingTalk: dingtalk_robot_binding, agent_conversation, agent_conversation_turn
-- Workspace: workspace_access_request
-- =============================================================================

-- Project config backup history. Execute manually before releasing the code; the migration does not run automatically.
CREATE TABLE IF NOT EXISTS `project_backup` (
  `id` CHAR(36) NOT NULL,
  `tenant_id` BIGINT NOT NULL,
  `creator_id` BIGINT NOT NULL,
  `format_version` INT NOT NULL,
  `status` VARCHAR(16) NOT NULL COMMENT 'RUNNING / SUCCEEDED / FAILED',
  `oss_ref` VARCHAR(1024) NULL,
  `size_bytes` BIGINT NULL,
  `sha256` CHAR(64) NULL,
  `error_message` VARCHAR(512) NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_finished` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_project_backup_tenant_created` (`tenant_id`, `gmt_create`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Project config backup history';
-- Apply before deploying lifecycle recovery. Additive; supports both execution-source schemas.
CREATE TABLE IF NOT EXISTS workitem_execution_control (
 tenant_id BIGINT NOT NULL, workitem_id BIGINT NOT NULL,
 closed TINYINT NOT NULL DEFAULT 0, modifier_id BIGINT NOT NULL DEFAULT 0,
 gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (tenant_id, workitem_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE IF NOT EXISTS dispatch_recovery (
 tenant_id BIGINT NOT NULL, dispatch_id BIGINT NOT NULL,
 cancel_requested TINYINT NOT NULL DEFAULT 0,
 stop_pending TINYINT NOT NULL DEFAULT 0,
 forced TINYINT NOT NULL DEFAULT 0,
 retry_count INT NOT NULL DEFAULT 0,
 next_retry_at DATETIME(3) NULL,
 phase VARCHAR(32) NULL, reason VARCHAR(512) NULL,
 requested_at DATETIME(3) NULL, last_sent_at DATETIME(3) NULL,
 modifier_id BIGINT NOT NULL DEFAULT 0,
 control_event_id BIGINT NOT NULL DEFAULT 0,
 gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (tenant_id, dispatch_id),
 KEY idx_recovery_stop (stop_pending, last_sent_at),
 KEY idx_recovery_retry (next_retry_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Work item delivery restart operation (V072__workitem_delivery_restart): reassignment is unified into explicit restarts;
-- The restart_round uniqueness guarantees that repeated submissions of the same request create only one round; a further manual reassignment allocates the next round.
CREATE TABLE IF NOT EXISTS workitem_delivery_restart (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  restart_round INT UNSIGNED NOT NULL,
  restart_token VARCHAR(64) NULL,
  requested_by BIGINT UNSIGNED NOT NULL DEFAULT 0,
  operator_type VARCHAR(16) NOT NULL DEFAULT 'SYSTEM',
  scheduled_start_at DATETIME(3) NULL,
  sdlc_step_id BIGINT UNSIGNED NULL COMMENT 'SDLC entry step to start for the restart round',
  agent_id BIGINT UNSIGNED NULL COMMENT 'Agent to dispatch for the restart round',
  status VARCHAR(32) NOT NULL DEFAULT 'STARTING' COMMENT 'STARTING/STOPPING_OLD/STARTED/FAILED/SUPERSEDED',
  stop_reason VARCHAR(512) NULL,
  dispatch_id BIGINT UNSIGNED NULL COMMENT 'Dispatch id of the new formal delivery',
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_workitem_restart_round (tenant_id, workitem_id, restart_round),
  UNIQUE KEY uk_workitem_restart_token (tenant_id, workitem_id, restart_token),
  KEY idx_workitem_restart_recent (tenant_id, workitem_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Work item delivery restart operation (unified reassignment semantics)';
-- Chief of Staff platform steward conversation (V062__platform_chief_conversation):
-- conversation_share read-only sharing, conversation_turn_artifact turn-level immutable file references,
-- conversation_action_plan / conversation_action_step: one-time action confirmations with frozen parameters.
CREATE TABLE IF NOT EXISTS `conversation_share` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `grantee_user_id` BIGINT NOT NULL,
  `permission` VARCHAR(16) NOT NULL DEFAULT 'READ' COMMENT 'Only READ in this release; shared users cannot continue the conversation',
  `created_by` BIGINT NOT NULL COMMENT 'Must be the conversation Owner',
  `revoked_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conversation_grantee` (`tenant_id`, `conversation_id`, `grantee_user_id`),
  KEY `idx_grantee_active` (`tenant_id`, `grantee_user_id`, `revoked_at`, `conversation_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Read-only sharing of platform conversations';

CREATE TABLE IF NOT EXISTS `conversation_turn_artifact` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NOT NULL,
  `artifact_id` BIGINT NOT NULL,
  `direction` VARCHAR(8) NOT NULL COMMENT 'INPUT / OUTPUT',
  `reference_mode` VARCHAR(16) NOT NULL COMMENT 'UPLOAD / SELECTED / MENTION / GENERATED',
  `display_order` INT NOT NULL DEFAULT 0,
  `manifest_json` MEDIUMTEXT NOT NULL COMMENT 'Attachment manifest frozen at turn creation; later updates to same-named files must not rewrite it retroactively',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_turn_artifact_direction` (`turn_id`, `artifact_id`, `direction`),
  KEY `idx_conversation_artifact` (`tenant_id`, `conversation_id`, `artifact_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Immutable references between turns and files';

-- Work item clarification conversation attachments (V067__clarification_attachment):
-- A NULL turn_id means uploaded but not sent; after sending it is bound and cannot be deleted; unbound attachments are cleaned up after 24 hours;
-- A non-NULL deleting_at means deletion is claimed; claimed rows cannot be bound, and failed deletions are retried by the cleanup task.
CREATE TABLE IF NOT EXISTS `clarification_attachment` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `workitem_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NULL COMMENT 'NULL means uploaded but not sent',
  `uploader_user_id` BIGINT NOT NULL,
  `name` VARCHAR(256) NOT NULL,
  `content_type` VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
  `size_bytes` BIGINT NOT NULL,
  `oss_ref` VARCHAR(512) NOT NULL,
  `previewable` TINYINT NOT NULL DEFAULT 0 COMMENT '1 = bitmap confirmed by server-side sniffing, eligible for inline preview',
  `deleting_at` DATETIME(3) NULL COMMENT 'Non-NULL means deletion claimed; binding is forbidden; failed deletions are retried by the cleanup task',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_clarification_attachment_oss_ref` (`oss_ref`),
  KEY `idx_clarification_attachment_turn` (`tenant_id`, `conversation_id`, `turn_id`),
  KEY `idx_clarification_attachment_orphan` (`turn_id`, `gmt_create`),
  KEY `idx_clarification_attachment_deleting` (`deleting_at`),
  KEY `idx_clarification_attachment_workitem` (`tenant_id`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item clarification conversation attachments';

CREATE TABLE IF NOT EXISTS `conversation_action_plan` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `workspace_id` BIGINT NOT NULL COMMENT 'Workspace used to re-check permissions at execution time',
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NOT NULL,
  `owner_user_id` BIGINT NOT NULL COMMENT 'Only this user can confirm; confirmation by a different Owner must fail',
  `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING_CONFIRMATION/APPROVED/EXECUTING/SUCCEEDED/PARTIAL_FAILED/REJECTED/EXPIRED/CANCELED',
  `canonical_payload_json` MEDIUMTEXT NOT NULL COMMENT 'Frozen parameters after deterministic JSON canonicalization',
  `payload_sha256` CHAR(64) NOT NULL COMMENT 'The same hash must be echoed back on confirmation, preventing tampering',
  `expires_at` DATETIME NOT NULL COMMENT 'EXPIRED once the TTL elapses; cannot be confirmed',
  `approved_by` BIGINT NULL,
  `approved_at` DATETIME NULL,
  `consumed_at` DATETIME NULL COMMENT 'Atomic consumption marker; non-null means it cannot be executed again',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_plan_hash` (`tenant_id`, `conversation_id`, `payload_sha256`),
  KEY `idx_plan_owner` (`tenant_id`, `owner_user_id`, `status`, `id`),
  KEY `idx_plan_expiry` (`status`, `expires_at`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='One-shot platform action plan with frozen parameters';

CREATE TABLE IF NOT EXISTS `conversation_action_step` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `plan_id` BIGINT NOT NULL,
  `step_no` INT NOT NULL,
  `tool_name` VARCHAR(128) NOT NULL COMMENT 'Frozen tool name; substitution is not accepted at execution time',
  `arguments_json` MEDIUMTEXT NOT NULL COMMENT 'Frozen arguments from the plan, not from the runtime response',
  `arguments_sha256` CHAR(64) NOT NULL,
  `idempotency_key` VARCHAR(128) NOT NULL COMMENT 'Deterministic idempotency key; only failed steps marked idempotent may be retried',
  `idempotent` TINYINT NOT NULL DEFAULT 0 COMMENT '1 means safe to retry after failure',
  `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/RUNNING/SUCCEEDED/FAILED/SKIPPED',
  `result_summary_json` MEDIUMTEXT NULL COMMENT 'Sanitized result summary, excluding body content and secrets',
  `error_category` VARCHAR(64) NULL,
  `started_at` DATETIME NULL,
  `finished_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_plan_step` (`plan_id`, `step_no`),
  KEY `idx_step_idempotency` (`tenant_id`, `idempotency_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Frozen steps of an action plan and their actual execution results';
-- Executor one-click update/auto upgrade (V064)
CREATE TABLE IF NOT EXISTS `executor_update_task` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`       BIGINT UNSIGNED NOT NULL,
  `executor_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Target executor',
  `request_id`      VARCHAR(64)     NOT NULL COMMENT 'Upgrade command correlation ID; client idempotency key',
  `current_version` VARCHAR(64)     DEFAULT NULL COMMENT 'Last version reported by the executor when the task was created',
  `target_version`  VARCHAR(64)     NOT NULL COMMENT 'Target version (global recommended version)',
  `status`          VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/DRAINING/UPDATING/SUCCESS/FAILED',
  `attempt_count`   INT             NOT NULL DEFAULT 0 COMMENT 'Number of upgrade attempts already executed',
  `max_attempts`    INT             NOT NULL DEFAULT 3,
  `next_attempt_at` DATETIME(3)     DEFAULT NULL COMMENT 'Deadline for this attempt; if no client report arrives by then, it counts as one failure',
  `delivered_at`    DATETIME(3)     DEFAULT NULL COMMENT 'Time the upgrade command was last delivered; NULL means still waiting for delivery',
  `last_error`      VARCHAR(1024)   DEFAULT NULL COMMENT 'Reason for the most recent failure',
  `source`          VARCHAR(16)     NOT NULL DEFAULT 'MANUAL' COMMENT 'MANUAL/BATCH/AUTO',
  `requested_by`    BIGINT UNSIGNED DEFAULT NULL,
  `requested_at`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completed_at`    DATETIME(3)     DEFAULT NULL,
  `gmt_create`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`      BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`     BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`      TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_request` (`request_id`),
  KEY `idx_executor` (`tenant_id`, `executor_id`, `is_deleted`),
  KEY `idx_status_next_attempt` (`status`, `next_attempt_at`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Executor upgrade task';

-- Project-level capability categories (V068): the category tree is separated from asset associations; the asset-type dimension is reserved for future extensions such as memory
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

-- Claude-compatible server-backed memory (V045/V046/V047).
CREATE TABLE IF NOT EXISTS `memory_store` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `scope` VARCHAR(16) NOT NULL COMMENT 'AGENT / SQUAD / ORG',
  `owner_ref` BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'ORG uses normalized owner 0',
  `name` VARCHAR(128) NOT NULL,
  `current_revision` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `maintenance_lease_owner` VARCHAR(128) NULL,
  `maintenance_lease_until` DATETIME(3) NULL,
  `maintenance_lease_dispatch_id` BIGINT NULL,
  `creator_id` BIGINT UNSIGNED NULL,
  `modifier_id` BIGINT UNSIGNED NULL,
  `version` INT UNSIGNED NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_store_owner` (`tenant_id`, `scope`, `owner_ref`),
  KEY `idx_memory_store_status` (`tenant_id`, `status`, `id`),
  KEY `idx_memory_store_maintenance_lease` (`tenant_id`, `maintenance_lease_until`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Authoritative memory stores';

CREATE TABLE IF NOT EXISTS `memory_document` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `store_id` BIGINT UNSIGNED NOT NULL,
  `path` VARCHAR(512) NOT NULL,
  `content_md` MEDIUMTEXT NOT NULL,
  `content_sha256` CHAR(64) NOT NULL,
  `byte_size` BIGINT UNSIGNED NOT NULL,
  `modified_at` DATETIME(3) NOT NULL,
  `deleted_at` DATETIME(3) NULL,
  `creator_type` VARCHAR(16) NOT NULL,
  `creator_ref` VARCHAR(128) NULL,
  `source_dispatch_id` BIGINT UNSIGNED NULL,
  `source_session_id` VARCHAR(128) NULL,
  `creator_id` BIGINT UNSIGNED NULL,
  `modifier_id` BIGINT UNSIGNED NULL,
  `version` INT UNSIGNED NOT NULL DEFAULT 1,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_document_path` (`store_id`, `path`),
  KEY `idx_memory_document_store_live` (`tenant_id`, `store_id`, `deleted_at`, `path`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Current memory document bodies';

CREATE TABLE IF NOT EXISTS `memory_change` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `store_id` BIGINT UNSIGNED NOT NULL,
  `document_id` BIGINT UNSIGNED NOT NULL,
  `store_revision` BIGINT UNSIGNED NOT NULL,
  `operation` VARCHAR(16) NOT NULL,
  `path` VARCHAR(512) NOT NULL,
  `document_version` INT UNSIGNED NOT NULL,
  `content_sha256` CHAR(64) NULL,
  `actor_type` VARCHAR(16) NOT NULL,
  `actor_ref` VARCHAR(128) NULL,
  `dispatch_id` BIGINT UNSIGNED NULL,
  `provider_session_id` VARCHAR(128) NULL,
  `idempotency_key` VARCHAR(128) NOT NULL,
  `request_fingerprint` CHAR(64) NULL COMMENT 'SHA-256 of the complete mutation request',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_change_idempotency` (`tenant_id`, `store_id`, `idempotency_key`),
  UNIQUE KEY `uk_memory_change_revision` (`store_id`, `store_revision`),
  KEY `idx_memory_change_feed` (`tenant_id`, `store_id`, `store_revision`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Body-free append-only memory change log';

CREATE TABLE IF NOT EXISTS `memory_store_acl` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `store_id` BIGINT UNSIGNED NOT NULL,
  `subject_type` VARCHAR(16) NOT NULL COMMENT 'USER / AGENT / SQUAD / ROLE',
  `subject_ref` VARCHAR(128) NOT NULL,
  `permission` VARCHAR(16) NOT NULL COMMENT 'READ / WRITE / ADMIN',
  `creator_id` BIGINT UNSIGNED NULL,
  `modifier_id` BIGINT UNSIGNED NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_store_acl` (`tenant_id`, `store_id`, `subject_type`, `subject_ref`),
  KEY `idx_memory_store_acl_subject` (`tenant_id`, `subject_type`, `subject_ref`, `permission`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Memory store access control';

CREATE TABLE IF NOT EXISTS `memory_import_source` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `agent_id` BIGINT UNSIGNED NOT NULL,
  `target_store_id` BIGINT UNSIGNED NOT NULL,
  `provider_family` VARCHAR(32) NOT NULL,
  `logical_path` VARCHAR(64) NOT NULL,
  `installation_fingerprint` CHAR(64) NOT NULL,
  `last_observed_sanitized_sha256` CHAR(64) NULL,
  `last_imported_sanitized_sha256` CHAR(64) NULL,
  `last_observed_executor_id` BIGINT UNSIGNED NULL,
  `last_seen_at` DATETIME(3) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `version` INT UNSIGNED NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_import_source` (`tenant_id`, `agent_id`, `provider_family`, `logical_path`, `installation_fingerprint`),
  KEY `idx_memory_import_source_agent` (`tenant_id`, `agent_id`, `status`, `last_seen_at`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Observed legacy Qoder memory sources';

CREATE TABLE IF NOT EXISTS `memory_import_snapshot` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `source_id` BIGINT UNSIGNED NOT NULL,
  `sanitized_content_sha256` CHAR(64) NOT NULL,
  `sanitized_content` MEDIUMTEXT NOT NULL,
  `byte_size` BIGINT UNSIGNED NOT NULL,
  `source_modified_at` DATETIME(3) NULL,
  `scan_summary_json` JSON NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
  `curation_lease_id` VARCHAR(64) NULL,
  `curation_lease_until` DATETIME(3) NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_import_snapshot_hash` (`tenant_id`, `source_id`, `sanitized_content_sha256`),
  KEY `idx_memory_import_snapshot_recent` (`tenant_id`, `source_id`, `id`),
  KEY `idx_memory_import_snapshot_lease` (`tenant_id`, `curation_lease_until`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Bounded sanitized legacy memory snapshots';

CREATE TABLE IF NOT EXISTS `memory_import_receipt` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `agent_id` BIGINT UNSIGNED NOT NULL,
  `source_id` BIGINT UNSIGNED NOT NULL,
  `snapshot_id` BIGINT UNSIGNED NOT NULL,
  `sanitized_content_sha256` CHAR(64) NOT NULL,
  `curation_dispatch_id` BIGINT UNSIGNED NULL,
  `outcome` VARCHAR(16) NOT NULL,
  `target_versions_json` JSON NULL,
  `redaction_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_memory_import_receipt_hash` (`tenant_id`, `agent_id`, `sanitized_content_sha256`),
  KEY `idx_memory_import_receipt_source` (`tenant_id`, `source_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Content-free legacy import outcomes';

-- V071__external_artifact_share.sql is required first. No Runtime upgrade is needed.
-- One immutable content declaration per dispatch/path. Replays retain the first digest.
CREATE TABLE IF NOT EXISTS `artifact_share_request` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `tenant_id` BIGINT UNSIGNED NOT NULL,
    `workitem_id` BIGINT UNSIGNED NOT NULL,
    `dispatch_id` BIGINT UNSIGNED NOT NULL,
    `name` VARCHAR(256) COLLATE utf8mb4_bin NOT NULL,
    `sha256` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `artifact_id` BIGINT UNSIGNED DEFAULT NULL,
    `comment_id` BIGINT UNSIGNED DEFAULT NULL,
    `error` VARCHAR(128) DEFAULT NULL,
    `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (`id`),
    UNIQUE KEY `uk_share_request` (`tenant_id`, `dispatch_id`, `name`),
    KEY `idx_share_request_due` (`status`, `next_attempt_at`),
    KEY `idx_share_request_dispatch` (`dispatch_id`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4;

-- Apply before the platform and Runtime dispatch interaction release.
CREATE TABLE IF NOT EXISTS dispatch_request (
 id BIGINT NOT NULL AUTO_INCREMENT,
 tenant_id BIGINT NOT NULL,
 dispatch_id BIGINT NOT NULL,
 kind VARCHAR(16) NOT NULL,
 request_key VARCHAR(191) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 body_json LONGTEXT NOT NULL,
 status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
 answer_json LONGTEXT NULL,
 actor_id BIGINT NULL,
 expires_at DATETIME(3) NULL,
 suspend_requested TINYINT NOT NULL DEFAULT 0,
 resume_dispatch_id BIGINT NULL,
 gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (id),
 UNIQUE KEY uk_dispatch_request (tenant_id, dispatch_id, request_key),
 KEY idx_request_sweep (status, expires_at),
 KEY idx_request_dispatch (tenant_id, dispatch_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dispatch_result_decision (
  tenant_id BIGINT UNSIGNED NOT NULL,
  dispatch_id BIGINT UNSIGNED NOT NULL,
  result_id VARCHAR(36) NOT NULL,
  executor_id BIGINT UNSIGNED NOT NULL,
  payload_sha256 CHAR(64) NOT NULL,
  checkpoint_seq BIGINT DEFAULT NULL,
  checkpoint_sha256 VARCHAR(80) DEFAULT NULL,
  failure_category VARCHAR(128) DEFAULT NULL,
  disposition VARCHAR(16) NOT NULL,
  reason_code VARCHAR(64) DEFAULT NULL,
  ack_json JSON NOT NULL,
  handoff_json JSON DEFAULT NULL,
  decided_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id, dispatch_id, result_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Durable runtime result decisions; retained independently of checkpoint objects';

-- Keep fresh installations aligned with V062__dispatch_model_selection.sql.
CREATE TABLE IF NOT EXISTS dispatch_model_selection (
    tenant_id BIGINT NOT NULL,
    dispatch_id BIGINT NOT NULL,
    selection_json JSON NOT NULL,
    gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (tenant_id, dispatch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- Enterprise SSO federated sign-in (migration V066__enterprise_sso_federation.sql)
-- =============================================================================

-- IdP instance: an actual AD FS deployment or Entra tenant, with multiple protocol connections underneath
CREATE TABLE IF NOT EXISTS `federation_idp` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(64) NOT NULL COMMENT 'IdP instance name (e.g. "AD FS production", "Entra tenant A")',
  `description` VARCHAR(255) DEFAULT NULL,
  `enabled` TINYINT NOT NULL DEFAULT 1 COMMENT '0 disabled / 1 enabled; once disabled, its connections do not appear on the login page',
  `created_by` BIGINT DEFAULT NULL COMMENT 'Creator user.id',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Enterprise SSO identity provider instance';

-- Protocol connection (providerId): the combination of an IdP instance and one protocol; the smallest configuration unit for the sign-in page entry, callback URL, and binding ownership
CREATE TABLE IF NOT EXISTS `federation_connection` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `idp_id` BIGINT NOT NULL COMMENT 'Owning IdP instance (federation_idp.id)',
  `name` VARCHAR(64) NOT NULL COMMENT 'Login method name (login page entry copy)',
  `protocol` VARCHAR(16) NOT NULL COMMENT 'SAML2 / OIDC',
  `enabled` TINYINT NOT NULL DEFAULT 1 COMMENT '0 disabled / 1 enabled',
  `issuer` VARCHAR(255) NOT NULL COMMENT 'Issuer of the idpId (OIDC supports the {tid} template)',
  `saml_sso_url` VARCHAR(512) DEFAULT NULL COMMENT 'SAML SSO URL (initiated via HTTP-Redirect)',
  `saml_cert` TEXT DEFAULT NULL COMMENT 'SAML signing certificate (PEM/Base64 DER)',
  `oidc_authorize_url` VARCHAR(512) DEFAULT NULL,
  `oidc_token_url` VARCHAR(512) DEFAULT NULL,
  `oidc_jwks_url` VARCHAR(512) DEFAULT NULL,
  `client_id` VARCHAR(255) DEFAULT NULL,
  `client_secret` VARCHAR(1024) DEFAULT NULL COMMENT 'Client secret ciphertext (encrypted by SecretCrypto before persistence)',
  `scopes` VARCHAR(255) DEFAULT NULL COMMENT 'OIDC scopes; defaults to openid profile email when empty',
  `subject_claim` VARCHAR(128) DEFAULT NULL COMMENT 'Stable subject claim mapping (e.g. tid:oid for Entra; for SAML an attribute name, nameid means NameID)',
  `name_claim` VARCHAR(128) DEFAULT NULL,
  `email_claim` VARCHAR(128) DEFAULT NULL,
  `username_claim` VARCHAR(128) DEFAULT NULL COMMENT 'Claim name for the AutoWonder username in the auth result; empty keeps the random username',
  `auto_provision` TINYINT NOT NULL DEFAULT 0 COMMENT '0 off / 1 automatically create a regular internal account on first sign-in',
  `feishu_user_id_claim` VARCHAR(128) DEFAULT NULL COMMENT 'Attribute name for the Feishu user_id in the auth result; empty means no sync',
  `bind_existing_by_username` TINYINT NOT NULL DEFAULT 0 COMMENT '0 off / 1 bind an existing local account by the mapped username',
  `allowed_tenants` VARCHAR(1024) DEFAULT NULL COMMENT 'Comma-separated list of allowed tenants (Entra tid); empty means unrestricted',
  `sort_order` INT NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_federation_connection_name` (`name`),
  KEY `idx_federation_connection_idp` (`idp_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Enterprise SSO protocol connection (providerId)';

-- External identity binding: the unique key is (provider_id, issuer, subject); email/UPN do not participate in matching
CREATE TABLE IF NOT EXISTS `federated_identity` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `provider_id` BIGINT NOT NULL COMMENT 'The connection that created this binding (federation_connection.id)',
  `issuer` VARCHAR(255) NOT NULL COMMENT 'The Issuer that passed validation',
  `subject` VARCHAR(255) NOT NULL COMMENT 'Stable subject identifier (e.g. Entra tid:oid, SAML NameID/attribute)',
  `user_id` BIGINT NOT NULL COMMENT 'The bound AW account (user.id)',
  `display_name` VARCHAR(128) DEFAULT NULL COMMENT 'Display name synced at the most recent login',
  `email` VARCHAR(128) DEFAULT NULL COMMENT 'Email synced at the most recent login (display only, not used for matching)',
  `last_login_at` DATETIME(3) DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_federated_identity_subject` (`provider_id`, `issuer`, `subject`),
  KEY `idx_federated_identity_user` (`user_id`),
  KEY `idx_federated_identity_provider` (`provider_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Enterprise SSO external identity binding';

-- Platform auth config (migration V112__sso_login_extensions.sql): single-row record, id fixed at 1
CREATE TABLE IF NOT EXISTS `platform_auth_config` (
  `id` TINYINT NOT NULL COMMENT 'Fixed at 1: single-row platform config',
  `registration_enabled` TINYINT NOT NULL DEFAULT 1 COMMENT '1 allows public registration / 0 closes the registration entry and API',
  `default_provider_id` BIGINT DEFAULT NULL COMMENT 'Platform-wide unique default SSO connection (federation_connection.id)',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Platform auth config (registration switch and default login connection)';

INSERT IGNORE INTO `platform_auth_config` (`id`, `registration_enabled`, `default_provider_id`)
VALUES (1, 1, NULL);

CREATE TABLE IF NOT EXISTS dispatch_guidance (
 id BIGINT NOT NULL AUTO_INCREMENT,
 workspace_id BIGINT NOT NULL,
 workitem_id BIGINT NOT NULL,
 dispatch_id BIGINT NOT NULL,
 executor_id BIGINT NOT NULL,
 actor_id BIGINT NOT NULL,
 request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 content LONGTEXT NOT NULL,
 status VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
 error TEXT NULL,
 applied_at DATETIME(3) NULL,
 gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (id),
 UNIQUE KEY uk_dispatch_guidance_request (workspace_id, dispatch_id, request_key),
 KEY idx_dispatch_guidance_history (workspace_id, workitem_id, dispatch_id, id),
 KEY idx_dispatch_guidance_pending (status, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Keep fresh installations aligned with V066__squad_copy_operation.sql.
CREATE TABLE IF NOT EXISTS squad_copy_operation (
 id BIGINT NOT NULL AUTO_INCREMENT,
 source_workspace_id BIGINT NOT NULL,
 source_squad_id BIGINT NOT NULL,
 user_id BIGINT NOT NULL,
 request_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 target_workspace_id BIGINT NOT NULL,
 request_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 source_snapshot_ref CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 status VARCHAR(16) NOT NULL,
 target_squad_id BIGINT NULL,
 error_code VARCHAR(32) NULL,
 error_message VARCHAR(512) NULL,
 resource_cleanup_json TEXT NULL,
 gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (id),
 UNIQUE KEY uk_squad_copy_request (source_workspace_id, user_id, request_id, target_workspace_id),
 KEY idx_squad_copy_source (source_workspace_id, source_squad_id),
 KEY idx_squad_copy_target (target_workspace_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- SDLC configurations actually packaged for an execution.
-- Additive analytical snapshots. Existing dispatches remain unknown until their task package is verified.
CREATE TABLE IF NOT EXISTS sdlc_execution_snapshot (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    workspace_id BIGINT UNSIGNED NOT NULL,
    sdlc_id BIGINT UNSIGNED NOT NULL,
    content_hash CHAR(64) NOT NULL,
    configuration_json JSON NOT NULL,
    gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uk_sdlc_snapshot (workspace_id, sdlc_id, content_hash)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dispatch_sdlc_snapshot (
    workspace_id BIGINT UNSIGNED NOT NULL,
    dispatch_id BIGINT UNSIGNED NOT NULL,
    snapshot_id BIGINT UNSIGNED DEFAULT NULL,
    package_sha256 CHAR(64) DEFAULT NULL,
    source VARCHAR(24) NOT NULL,
    gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (workspace_id, dispatch_id),
    KEY idx_snapshot_dispatch (workspace_id, snapshot_id, dispatch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Keep fresh installations aligned with V095__squad_workflow_snapshot.sql.
CREATE TABLE IF NOT EXISTS `squad_workflow_snapshot` (
 id BIGINT NOT NULL AUTO_INCREMENT,
 workspace_id BIGINT NOT NULL,
 squad_id BIGINT NOT NULL,
 input_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 analysis_version VARCHAR(64) NOT NULL,
 status VARCHAR(16) NOT NULL,
 attempt_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
 conversation_id BIGINT NULL,
 turn_id BIGINT NULL,
 requested_by BIGINT NULL,
 chief_version_id BIGINT NULL,
 input_json MEDIUMTEXT NOT NULL,
 graph_json MEDIUMTEXT NULL,
 submission_receipts_json MEDIUMTEXT NULL,
 submission_count INT NOT NULL DEFAULT 0,
 repair_count INT NOT NULL DEFAULT 0,
 deadline_at DATETIME(3) NULL,
 error_code VARCHAR(64) NULL,
 error_detail VARCHAR(1024) NULL,
 completed_at DATETIME(3) NULL,
 row_version INT NOT NULL DEFAULT 0,
 gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 PRIMARY KEY (id),
 UNIQUE KEY uk_squad_workflow_key (workspace_id, squad_id, input_hash, analysis_version),
 KEY idx_squad_workflow_recovery (status, deadline_at, id),
 KEY idx_squad_workflow_cleanup (status, gmt_modified, id),
 KEY idx_squad_workflow_history (workspace_id, squad_id, gmt_modified, id),
 KEY idx_squad_workflow_conversation (workspace_id, conversation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 AUTO_INCREMENT=10000;

-- Keep fresh installations aligned with V103__workitem_duplicate_intent.sql.
-- Platform-level feature switch (global table, no tenant_id): a missing row is equivalent to off.
CREATE TABLE IF NOT EXISTS `platform_feature_switch` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `switch_key`   VARCHAR(64)     NOT NULL COMMENT 'Fixed semantic key, e.g. duplicateWorkitemIntentEnabled',
  `enabled`      TINYINT         NOT NULL DEFAULT 0,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_feature_switch_key` (`switch_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Platform-level feature switch';

-- Duplicate work item detection task: shared by draft pre-check and post-save intent detection; one fixed snapshot, a single logical model request, idempotent terminal states.
CREATE TABLE IF NOT EXISTS `workitem_duplicate_check` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `operator_id`        BIGINT UNSIGNED NOT NULL COMMENT 'Operator who initiated the check; also the notification recipient',
  `workitem_id`        BIGINT UNSIGNED DEFAULT NULL COMMENT 'NULL means a pre-check on an unsubmitted draft',
  `form_request_id`    VARCHAR(64)     DEFAULT NULL COMMENT 'Frontend form session identifier, used for request deduplication',
  `title`              VARCHAR(256)    NOT NULL,
  `title_fingerprint`  CHAR(64)        NOT NULL COMMENT 'SHA-256 of the normalized title',
  `exclude_workitem_id` BIGINT UNSIGNED DEFAULT NULL,
  `candidate_since`    DATETIME(3)     NOT NULL COMMENT 'Start of the candidate window, fixed at creation',
  `candidate_total`    INT             NOT NULL DEFAULT 0,
  `candidate_snapshot_json` MEDIUMTEXT DEFAULT NULL COMMENT 'Fixed candidate snapshot [{"id":1,"title":".."}]',
  `next_batch_index`   INT             NOT NULL DEFAULT 0 COMMENT 'Legacy compatibility column, no longer used by single-pass analysis',
  `request_id`         VARCHAR(64)     DEFAULT NULL COMMENT 'Stable Chief invocation identifier, retained in terminal states',
  `status`             VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/RUNNING/SUCCEEDED/FAILED/CANCELED/SKIPPED',
  `match_json`         MEDIUMTEXT      DEFAULT NULL COMMENT '[{"id":..,"reason":..}]',
  `error`              VARCHAR(128)    DEFAULT NULL,
  `cancel_pending`     TINYINT         NOT NULL DEFAULT 0 COMMENT '1 = best-effort cancellation of the model session pending',
  `deadline_at`        DATETIME(3)     DEFAULT NULL,
  `lease_until`        DATETIME(3)     DEFAULT NULL,
  `attempt`            INT             NOT NULL DEFAULT 0,
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_duplicate_check_scan` (`status`, `deadline_at`, `id`),
  KEY `idx_duplicate_check_owner` (`tenant_id`, `operator_id`, `form_request_id`, `title_fingerprint`),
  KEY `idx_duplicate_check_workitem` (`tenant_id`, `workitem_id`, `status`),
  KEY `idx_duplicate_check_request` (`tenant_id`, `request_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Duplicate work item detection task';

-- ---------------------------------------------------------------------------
-- V076 Chief-guided workspace initialization: drafts, stable steps, snapshots, batches, and readiness checks.
-- Keep in sync with docs/migration/V106__workspace_onboarding.sql.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `workspace_onboarding` (
  `id`                 BIGINT          NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT          NOT NULL,
  `workspace_id`       BIGINT          NOT NULL,
  `owner_user_id`      BIGINT          NOT NULL,
  `template_key`       VARCHAR(64)     DEFAULT NULL,
  `template_version`   VARCHAR(32)     DEFAULT NULL,
  `template_sha256`    CHAR(64)        DEFAULT NULL,
  `stage`              VARCHAR(32)     NOT NULL DEFAULT 'DRAFT',
  `paused`             TINYINT         NOT NULL DEFAULT 0,
  `config_version`     INT             NOT NULL DEFAULT 0,
  `steps_total`        INT             NOT NULL DEFAULT 0,
  `steps_estimated`    TINYINT         NOT NULL DEFAULT 1,
  `current_step_index` INT             NOT NULL DEFAULT 0,
  `request_key`        VARCHAR(128)    DEFAULT NULL,
  `draft_json`         MEDIUMTEXT,
  `version`            INT             NOT NULL DEFAULT 0,
  `creator_id`         BIGINT          DEFAULT NULL,
  `modifier_id`        BIGINT          DEFAULT NULL,
  `gmt_create`         DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified`       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_onboarding_request` (`tenant_id`, `owner_user_id`, `request_key`),
  KEY `idx_onboarding_owner` (`tenant_id`, `workspace_id`, `owner_user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Workspace initialization guide draft';

CREATE TABLE IF NOT EXISTS `workspace_onboarding_step` (
  `id`            BIGINT       NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT       NOT NULL,
  `onboarding_id` BIGINT       NOT NULL,
  `step_key`      VARCHAR(160) NOT NULL,
  `name`          VARCHAR(255) NOT NULL,
  `kind`          VARCHAR(32)  NOT NULL,
  `step_order`    INT          NOT NULL,
  `status`        VARCHAR(24)  NOT NULL DEFAULT 'PENDING',
  `reason`        VARCHAR(512) DEFAULT NULL,
  `evidence`      VARCHAR(1024) DEFAULT NULL,
  `version`       INT          NOT NULL DEFAULT 0,
  `gmt_create`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_onboarding_step` (`tenant_id`, `onboarding_id`, `step_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Guide step stable IDs and actual completion status';

CREATE TABLE IF NOT EXISTS `harness_snapshot` (
  `id`                 BIGINT      NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT      NOT NULL,
  `workspace_id`       BIGINT      NOT NULL,
  `onboarding_id`      BIGINT      NOT NULL,
  `snapshot_type`      VARCHAR(24) NOT NULL,
  `onboarding_version` INT         NOT NULL,
  `template_key`       VARCHAR(64) DEFAULT NULL,
  `template_version`   VARCHAR(32) DEFAULT NULL,
  `template_sha256`    CHAR(64)    DEFAULT NULL,
  `content_json`       MEDIUMTEXT  NOT NULL,
  `content_sha256`     CHAR(64)    NOT NULL,
  `expires_at`         DATETIME    NOT NULL,
  `consumed_at`        DATETIME    DEFAULT NULL,
  `creator_id`         BIGINT      DEFAULT NULL,
  `gmt_create`         DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_snapshot_onboarding` (`tenant_id`, `onboarding_id`, `snapshot_type`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Initialization/config pre-check frozen snapshot (30 minutes)';

CREATE TABLE IF NOT EXISTS `harness_run` (
  `id`            BIGINT      NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT      NOT NULL,
  `workspace_id`  BIGINT      NOT NULL,
  `onboarding_id` BIGINT      NOT NULL,
  `snapshot_id`   BIGINT      NOT NULL,
  `run_type`      VARCHAR(24) NOT NULL,
  `status`        VARCHAR(16) NOT NULL,
  `result_json`   MEDIUMTEXT,
  `failure_json`  TEXT,
  `version`       INT         NOT NULL DEFAULT 0,
  `creator_id`    BIGINT      DEFAULT NULL,
  `gmt_create`    DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified`  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_harness_run_snapshot` (`tenant_id`, `snapshot_id`),
  KEY `idx_harness_run_onboarding` (`tenant_id`, `onboarding_id`, `run_type`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Initialization/config execution batch; exactly one batch per snapshot';

CREATE TABLE IF NOT EXISTS `harness_run_step` (
  `id`            BIGINT       NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT       NOT NULL,
  `run_id`        BIGINT       NOT NULL,
  `step_no`       INT          NOT NULL,
  `object_key`    VARCHAR(200) NOT NULL,
  `object_type`   VARCHAR(32)  NOT NULL,
  `status`        VARCHAR(16)  NOT NULL,
  `object_id`     BIGINT       DEFAULT NULL,
  `error_message` VARCHAR(1024) DEFAULT NULL,
  `gmt_create`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_harness_run_step` (`tenant_id`, `run_id`, `object_key`),
  KEY `idx_harness_run_step_object` (`tenant_id`, `object_key`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Object-level idempotency records within a batch';

CREATE TABLE IF NOT EXISTS `workspace_readiness_check` (
  `id`             BIGINT      NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT      NOT NULL,
  `workspace_id`   BIGINT      NOT NULL,
  `onboarding_id`  BIGINT      NOT NULL,
  `config_version` INT         NOT NULL,
  `status`         VARCHAR(16) NOT NULL,
  `evidence_json`  MEDIUMTEXT,
  `checked_at`     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `creator_id`     BIGINT      DEFAULT NULL,
  `gmt_create`     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_readiness_onboarding` (`tenant_id`, `onboarding_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Read-only readiness check results and evidence';
-- New-workspace Chief initialization guide: creator eligibility and four-stage progress (global table, located by workspace_id + user_id).
-- Not added to TenantTables: reads/writes already carry workspace_id and user_id explicitly, so the tenant interceptor no longer appends tenant_id.
CREATE TABLE IF NOT EXISTS `workspace_guide_progress` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id`       BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (workspace.id)',
  `user_id`            BIGINT UNSIGNED NOT NULL COMMENT 'User being guided; only the workspace creator is registered',
  `status`             VARCHAR(16)     NOT NULL DEFAULT 'PENDING' COMMENT 'PENDING/IN_PROGRESS/SKIPPED/COMPLETED',
  `stage`              TINYINT         NOT NULL DEFAULT 1 COMMENT 'Four stages 1-4',
  `substep`            TINYINT         NOT NULL DEFAULT 0 COMMENT 'Six substeps of stage 1, 0-5',
  `conversation_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'Chief conversation associated with this guide',
  `client_message_id`  VARCHAR(64)     DEFAULT NULL COMMENT 'Deduplication identifier of the initialization prompt, reused on retries',
  `version`            INT             NOT NULL DEFAULT 0 COMMENT 'Optimistic-lock version, preventing multiple tabs from overwriting each other',
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`         BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`        BIGINT UNSIGNED DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workspace_guide` (`workspace_id`, `user_id`),
  KEY `idx_workspace_guide_user` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='New-workspace Chief initialization guide eligibility and progress';

-- Apply before deploying the workflow snapshot / explicit latest-workflow restart feature.
-- Additive tables: historical dispatches, packages, checkpoints and receipts stay untouched.
CREATE TABLE IF NOT EXISTS dispatch_workflow_snapshot (
  dispatch_id BIGINT UNSIGNED NOT NULL,
  tenant_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  delivery_round_id BIGINT UNSIGNED NOT NULL,
  source_dispatch_id BIGINT UNSIGNED NULL,
  sdlc_id BIGINT UNSIGNED NULL,
  sdlc_step_id BIGINT UNSIGNED NULL,
  agent_version_id BIGINT UNSIGNED NULL,
  snapshot_json LONGTEXT NOT NULL,
  snapshot_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  fenced_by_restart_key VARCHAR(128) NULL,
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (dispatch_id),
  KEY idx_workflow_subject (tenant_id,workitem_id,delivery_round_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS delivery_external_operation (
  tenant_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  operation_key VARCHAR(191) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_kind VARCHAR(32) NOT NULL,
  request_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(16) NOT NULL,
  owner_dispatch_id BIGINT UNSIGNED NOT NULL,
  delivery_round_id BIGINT UNSIGNED NOT NULL,
  claim_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  receipt_ref VARCHAR(1024) NULL,
  readback_ref VARCHAR(1024) NULL,
  version INT NOT NULL DEFAULT 0,
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id,workitem_id,operation_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS delivery_restart_snapshot (
  tenant_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  restart_key VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_dispatch_id BIGINT UNSIGNED NULL,
  sdlc_id BIGINT UNSIGNED NULL,
  sdlc_step_id BIGINT UNSIGNED NULL,
  agent_version_id BIGINT UNSIGNED NULL,
  snapshot_json LONGTEXT NOT NULL,
  snapshot_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (tenant_id,workitem_id,restart_key),
  KEY idx_restart_source (tenant_id,workitem_id,source_dispatch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Public PRD and retained project-profile tables; matches Community V102/V104/V107.
CREATE TABLE IF NOT EXISTS `frontend_project_probe` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `repo_id` BIGINT UNSIGNED NOT NULL COMMENT 'Repository being probed',
  `status` VARCHAR(24) NOT NULL COMMENT 'QUEUED/RUNNING/SUCCEEDED/FAILED/CANCELED',
  `detector_version` VARCHAR(64) NOT NULL COMMENT 'Detector version; part of the profile cache key',
  `branch` VARCHAR(255) DEFAULT NULL COMMENT 'Branch actually probed',
  `commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Commit SHA actually detected; empty on failure',
  `candidate_count` INT DEFAULT NULL COMMENT 'Number of candidate frontend applications identified',
  `error` VARCHAR(1000) DEFAULT NULL COMMENT 'Failure reason (truncated)',
  `node_id` VARCHAR(64) DEFAULT NULL COMMENT 'Executing node, used for stuck-task compensation',
  `started_at` DATETIME(3) DEFAULT NULL,
  `finished_at` DATETIME(3) DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_probe_repo` (`workspace_id`, `repo_id`, `id`),
  KEY `idx_probe_status` (`workspace_id`, `status`, `gmt_modified`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Frontend project probe task';

CREATE TABLE IF NOT EXISTS `frontend_project_profile` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `repo_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning repository',
  `probe_id` BIGINT UNSIGNED NOT NULL COMMENT 'Probe task that produced this profile',
  `branch` VARCHAR(255) DEFAULT NULL,
  `commit_sha` VARCHAR(64) NOT NULL COMMENT 'Commit the profile corresponds to',
  `app_root` VARCHAR(512) NOT NULL COMMENT 'App root directory (relative to the repo root); the repo root is .',
  `app_root_hash` CHAR(64) NOT NULL COMMENT 'sha256 of app_root, used for a fixed-length unique key',
  `package_name` VARCHAR(255) DEFAULT NULL COMMENT 'name from package.json',
  `detector_version` VARCHAR(64) NOT NULL COMMENT 'Detector version',
  `profile_json` JSON NOT NULL COMMENT 'Tech stack and engineering constraints; facts/inferences/unknowns',
  `evidence_json` JSON NOT NULL COMMENT 'Evidence: conclusion + source file paths',
  `looks_like_library` TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Inferred to be a component library rather than a standalone app',
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_profile` (`workspace_id`, `repo_id`, `commit_sha`, `app_root_hash`, `detector_version`),
  KEY `idx_profile_repo` (`workspace_id`, `repo_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Frontend project profile snapshot';

CREATE TABLE IF NOT EXISTS `prd_design` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item carrying the requirement',
  `target_repo_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Repository of the target frontend app; may be empty during conceptual design',
  `target_profile_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Profile snapshot of the target frontend app',
  `target_app_root` VARCHAR(512) DEFAULT NULL COMMENT 'Target app root directory',
  `target_commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Probed commit of the target app',
  `target_config_json` MEDIUMTEXT DEFAULT NULL COMMENT 'Target project snapshot manually configured by the user',
  `confirmed_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Confirmed version; NULL means not yet confirmed',
  `delivery_mode` VARCHAR(24) NOT NULL DEFAULT 'LEGACY' COMMENT 'LEGACY=original delivery path, PRD_DRIVEN=mandatory validation of the confirmed version',
  `latest_version_no` INT NOT NULL DEFAULT 0 COMMENT 'Highest version number allocated, used for optimistic concurrent allocation',
  `content_language` VARCHAR(16) DEFAULT NULL COMMENT 'Language of generated content; NULL means not explicitly chosen',
  `review_slug` VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin COMMENT 'English name for public sharing',
  `review_share_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Share record bound to the English name',
  `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_design_workitem` (`workspace_id`, `workitem_id`),
  UNIQUE KEY `uk_prd_design_review_slug` (`review_slug`),
  KEY `idx_prd_design_repo` (`workspace_id`, `target_repo_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item PRD design aggregate root';

CREATE TABLE IF NOT EXISTS `prd_design_version` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `design_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning design',
  `version_no` INT NOT NULL COMMENT 'Version number, increasing from 1',
  `status` VARCHAR(24) NOT NULL COMMENT 'DRAFT/PENDING_REVIEW/CONFIRMED',
  `source_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Version this one derives from; empty for the first version',
  `design_json` LONGTEXT NOT NULL COMMENT 'Versioned structured design data (single source of truth)',
  `design_sha256` CHAR(64) NOT NULL COMMENT 'sha256 of design_json, used for confirmation and delivery validation',
  `html_oss_ref` VARCHAR(512) DEFAULT NULL COMMENT 'Object storage reference of the rendered HTML PRD',
  `html_sha256` CHAR(64) DEFAULT NULL COMMENT 'sha256 of the HTML content',
  `html_size` BIGINT DEFAULT NULL COMMENT 'HTML size in bytes',
  `renderer_version` VARCHAR(64) DEFAULT NULL COMMENT 'HTML renderer version',
  `summary` VARCHAR(1024) DEFAULT NULL COMMENT 'Content summary',
  `change_summary` VARCHAR(2048) DEFAULT NULL COMMENT 'Change summary relative to the source version',
  `requirement_count` INT DEFAULT NULL COMMENT 'Number of requirement items',
  `open_question_count` INT DEFAULT NULL COMMENT 'Number of unresolved pending-confirmation questions',
  `blocking_question_count` INT DEFAULT NULL COMMENT 'Number of unresolved blocking questions',
  `ai_session_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Generation task that produced this version',
  `confirmed_by` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Confirmer',
  `confirmed_at` DATETIME(3) DEFAULT NULL COMMENT 'Confirmation time',
  `confirmed_sha256` CHAR(64) DEFAULT NULL COMMENT 'Content digest bound at confirmation',
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  `deleted_at` DATETIME(3) DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 0 COMMENT 'Optimistic concurrency version',
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_version` (`workspace_id`, `design_id`, `version_no`),
  KEY `idx_prd_version_design` (`workspace_id`, `design_id`, `status`),
  KEY `idx_prd_version_session` (`workspace_id`, `ai_session_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD design version';

CREATE TABLE IF NOT EXISTS `prd_requirement_acceptance` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning work item',
  `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Delivery that produced this result',
  `design_version_id` BIGINT UNSIGNED NOT NULL COMMENT 'Frozen design version',
  `requirement_key` VARCHAR(64) NOT NULL COMMENT 'Stable requirement key, unchanged across versions',
  `implementation` VARCHAR(24) NOT NULL COMMENT 'IMPLEMENTED/PARTIAL/NOT_IMPLEMENTED',
  `verdict` VARCHAR(24) NOT NULL COMMENT 'PASSED/FAILED/NOT_VERIFIED/NOT_APPLICABLE',
  `note` VARCHAR(2048) DEFAULT NULL COMMENT 'Deviations, blockers, leftover issues and their reasons',
  `not_applicable_reason` VARCHAR(1024) DEFAULT NULL COMMENT 'Reason that must be provided when not applicable',
  `evidence_json` JSON DEFAULT NULL COMMENT 'Evidence references: code/MR/screenshots/tests/preview links',
  `reported_at` DATETIME(3) DEFAULT NULL,
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_acceptance` (`workspace_id`, `dispatch_id`, `requirement_key`),
  KEY `idx_prd_acceptance_workitem` (`workspace_id`, `workitem_id`, `id`),
  KEY `idx_prd_acceptance_version` (`workspace_id`, `design_version_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD requirement acceptance results';

CREATE TABLE IF NOT EXISTS `prd_delivery_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Owning workspace (row isolation)',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item',
  `dispatch_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated delivery',
  `design_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design aggregate root',
  `design_version_id` BIGINT UNSIGNED NOT NULL COMMENT 'Pinned design version',
  `version_no` INT NOT NULL COMMENT 'Pinned version number',
  `design_sha256` CHAR(64) NOT NULL COMMENT 'Pinned content digest',
  `html_sha256` CHAR(64) DEFAULT NULL COMMENT 'Pinned HTML digest',
  `target_repo_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target repository',
  `target_profile_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Target app profile',
  `target_app_root` VARCHAR(512) DEFAULT NULL COMMENT 'Target app root directory',
  `target_commit_sha` VARCHAR(64) DEFAULT NULL COMMENT 'Probed commit',
  `version` INT NOT NULL DEFAULT 0,
  `creator_id` BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id` BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_prd_binding_dispatch` (`workspace_id`, `dispatch_id`),
  KEY `idx_prd_binding_workitem` (`workspace_id`, `workitem_id`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='PRD delivery freeze binding';

-- =============================================================================
-- Platform email verification and email suffix restriction (V083)
-- =============================================================================

CREATE TABLE IF NOT EXISTS `platform_email_policy` (
  `id`                        TINYINT      NOT NULL DEFAULT 1 COMMENT 'Fixed single row',
  `verification_enabled`      TINYINT      NOT NULL DEFAULT 0 COMMENT 'Email verification master switch',
  `force_existing_enabled`    TINYINT      NOT NULL DEFAULT 0 COMMENT 'Force existing users to verify',
  `suffix_restriction_enabled` TINYINT     NOT NULL DEFAULT 0 COMMENT 'Email suffix restriction switch',
  `allowed_suffixes`          TEXT         DEFAULT NULL COMMENT 'Comma-separated list of allowed full domain names, normalized',
  `period_started_at`         DATETIME(3)  DEFAULT NULL COMMENT 'Time the master switch was last enabled; accounts created before it are treated as legacy',
  `policy_version`            BIGINT       NOT NULL DEFAULT 0 COMMENT 'Policy optimistic-lock version',
  `updated_by`                BIGINT UNSIGNED DEFAULT NULL COMMENT 'Last modifier',
  `gmt_create`                DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`              DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Platform email verification policy (single row)';

CREATE TABLE IF NOT EXISTS `platform_mail_settings` (
  `id`                    TINYINT        NOT NULL DEFAULT 1 COMMENT 'Fixed single row',
  `draft_config`          TEXT           DEFAULT NULL COMMENT 'Draft mail delivery config JSON (excluding secrets)',
  `active_config`         TEXT           DEFAULT NULL COMMENT 'Active mail delivery config JSON (excluding secrets)',
  `draft_secret_ref`      MEDIUMTEXT   DEFAULT NULL COMMENT 'Encrypted reference of the draft secret',
  `active_secret_ref`     MEDIUMTEXT   DEFAULT NULL COMMENT 'Encrypted reference of the active secret',
  `draft_secret_version`  BIGINT         NOT NULL DEFAULT 0 COMMENT 'Draft secret version',
  `active_secret_version` BIGINT         NOT NULL DEFAULT 0 COMMENT 'Active secret version',
  `draft_version`         BIGINT         NOT NULL DEFAULT 0 COMMENT 'Draft optimistic-lock version',
  `active_version`        BIGINT         NOT NULL DEFAULT 0 COMMENT 'Active optimistic-lock version',
  `tested_fingerprint`    CHAR(64)       DEFAULT NULL COMMENT 'Config fingerprint of the most recent successful test',
  `tested_at`             DATETIME(3)    DEFAULT NULL COMMENT 'Time of the most recent successful test',
  `test_success`          TINYINT        NOT NULL DEFAULT 0 COMMENT 'Whether the most recent test succeeded',
  `test_result`           VARCHAR(512)   DEFAULT NULL COMMENT 'Sanitized result of the most recent test',
  `updated_by`            BIGINT UNSIGNED DEFAULT NULL COMMENT 'Last modifier',
  `gmt_create`            DATETIME(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`          DATETIME(3)    NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Platform mail delivery settings (single row)';

CREATE TABLE IF NOT EXISTS `platform_email_verification_notice` (
  `policy_version` BIGINT      NOT NULL COMMENT 'Policy version that triggered the notice',
  `notified_at`    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `recipient_count` INT        NOT NULL DEFAULT 0,
  `failure_count`  INT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`policy_version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Deduplication of the forced legacy verification enablement notice';
-- Conversation execution detail display derivatives (large-event summaries and segmented full text)
-- The original agent_conversation_turn_event stays unchanged; derived records are cleaned up when the source turn is deleted or expires.
-- =============================================================================
CREATE TABLE IF NOT EXISTS conversation_event_display (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  conversation_id BIGINT UNSIGNED NOT NULL,
  turn_id BIGINT UNSIGNED NOT NULL,
  dispatch_attempt INT NOT NULL,
  event_seq BIGINT NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL,
  queue_class VARCHAR(16) NOT NULL DEFAULT 'REALTIME',
  projection_version VARCHAR(32) NOT NULL,
  publication_seq BIGINT NULL,
  summary TEXT NULL,
  content_length BIGINT NULL,
  total_segments INT NULL,
  truncated TINYINT NOT NULL DEFAULT 0,
  detail_available TINYINT NOT NULL DEFAULT 0,
  attempt_count INT NOT NULL DEFAULT 0,
  next_retry_at DATETIME(3) NULL,
  lease_owner VARCHAR(64) NULL,
  lease_until DATETIME(3) NULL,
  failure_reason VARCHAR(255) NULL,
  source_removed TINYINT NOT NULL DEFAULT 0,
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_display_logical (tenant_id,conversation_id,turn_id,dispatch_attempt,event_seq),
  KEY idx_display_publish (tenant_id,conversation_id,turn_id,status,publication_seq),
  KEY idx_display_claim (status,next_retry_at,lease_until),
  KEY idx_display_claim_class (status,queue_class,turn_id,id),
  KEY idx_display_turn_class (tenant_id,conversation_id,turn_id,status,queue_class),
  KEY idx_display_cleanup (gmt_create)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Background history discovery progress (consistent with V083): primary-key range checkpoint + high watermark + quiet deferral.
CREATE TABLE IF NOT EXISTS conversation_event_display_scan (
  scan_key VARCHAR(32) NOT NULL,
  last_raw_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  high_water_raw_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  generation BIGINT NOT NULL DEFAULT 0,
  quiet_until DATETIME(3) NULL,
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scan_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Conversation display history discovery progress';

CREATE TABLE IF NOT EXISTS conversation_event_content_segment (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  display_id BIGINT UNSIGNED NOT NULL,
  projection_version VARCHAR(32) NOT NULL,
  segment_index INT NOT NULL,
  content MEDIUMTEXT NOT NULL,
  content_bytes INT NOT NULL,
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_segment (display_id,projection_version,segment_index)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- PRD design review and delivery records
CREATE TABLE IF NOT EXISTS prd_design_handoff (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id BIGINT UNSIGNED NOT NULL,
  workitem_id BIGINT UNSIGNED NOT NULL,
  conversation_id BIGINT UNSIGNED NOT NULL,
  executor_id BIGINT UNSIGNED NOT NULL,
  source_key VARCHAR(64) NOT NULL,
  version_id BIGINT UNSIGNED NOT NULL,
  design_digest VARCHAR(64) NOT NULL,
  repo_id BIGINT UNSIGNED NOT NULL,
  repo_url VARCHAR(1024) NOT NULL,
  branch VARCHAR(128) NOT NULL,
  reviewers_json TEXT NOT NULL,
  markdown MEDIUMTEXT NOT NULL,
  creator_id BIGINT UNSIGNED NOT NULL,
  decided_by BIGINT UNSIGNED NULL,
  decision_at DATETIME(3) NULL,
  decision_reason TEXT NULL,
  status VARCHAR(32) NOT NULL,
  commit_sha VARCHAR(64) NULL,
  attachment_id BIGINT UNSIGNED NULL,
  attempt INT NOT NULL DEFAULT 1,
  next_check DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  deadline DATETIME(3) NULL,
  PRIMARY KEY(id),
  KEY idx_prd_handoff_item (workspace_id,workitem_id,id),
  KEY idx_prd_handoff_pending (status,next_check)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- =============================================================================
-- PRD live preview and design review (V122)
-- =============================================================================

CREATE TABLE IF NOT EXISTS `prd_design_runtime` (
  `workspace_id` BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item ID',
  `conversation_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  `executor_id` BIGINT UNSIGNED NOT NULL COMMENT 'ID of the executor running the preview',
  `turn_id` BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation turn ID this report belongs to',
  `dispatch_attempt` INT NOT NULL COMMENT 'Dispatch attempt number of the turn',
  `source_key` VARCHAR(128) NOT NULL COMMENT 'Identifier of the design source project and target configuration',
  `directory` VARCHAR(1024) NOT NULL COMMENT 'Design project directory on the executor',
  `status` VARCHAR(16) NOT NULL DEFAULT 'STARTING' COMMENT 'Running status of the design project',
  `port` INT DEFAULT NULL COMMENT 'Port Vite actually listens on',
  `route` VARCHAR(2048) NOT NULL DEFAULT '/' COMMENT 'Business route entered for the preview',
  `error` VARCHAR(2048) DEFAULT NULL COMMENT 'Reason the design project failed to run',
  `revision` BIGINT NOT NULL DEFAULT 0 COMMENT 'Design preview revision number',
  `report_sequence` INT NOT NULL DEFAULT 0 COMMENT 'Status report sequence within the same dispatch attempt',
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Record last modification time',
  PRIMARY KEY (`workspace_id`, `conversation_id`),
  KEY `idx_prd_runtime_workitem` (`workspace_id`, `workitem_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Product and interaction design project running status';

CREATE TABLE IF NOT EXISTS prd_review_share (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT 'Share record ID',
  workspace_id BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  workitem_id BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item ID',
  conversation_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  source_key VARCHAR(128) NOT NULL COMMENT 'Identifier of the design source project and target configuration',
  token VARCHAR(64) NOT NULL COMMENT 'Access identifier used by the share link',
  enabled TINYINT NOT NULL DEFAULT 1 COMMENT 'Share enabled flag; 1 means enabled',
  version INT NOT NULL DEFAULT 1 COMMENT 'Share authorization version, used to invalidate old grants',
  creator_id BIGINT UNSIGNED NOT NULL COMMENT 'Creator user ID',
  UNIQUE KEY uk_review_share_scope(workspace_id,conversation_id,source_key),
  UNIQUE KEY uk_review_share_token(token)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PRD design review share link';

CREATE TABLE IF NOT EXISTS prd_review_preview_grant (
  token_hash CHAR(64) NOT NULL PRIMARY KEY COMMENT 'SHA-256 hex digest of the preview grant token',
  kind VARCHAR(16) NOT NULL COMMENT 'Grant type, distinguishing one-time entry codes from preview sessions',
  share_id BIGINT UNSIGNED NOT NULL COMMENT 'Associated share record ID; 0 for member previews',
  share_version INT NOT NULL COMMENT 'Share record version at grant issuance',
  user_id BIGINT UNSIGNED NOT NULL COMMENT 'User ID associated with the grant',
  binding_id VARCHAR(100) NOT NULL COMMENT 'Platform preview entry binding identifier',
  expires_at DATETIME(3) NOT NULL COMMENT 'Grant expiration time',
  consumed TINYINT NOT NULL DEFAULT 0 COMMENT 'One-time entry code usage flag; 1 means used',
  KEY idx_preview_expiry(expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Short-lived grants for PRD live preview';

CREATE TABLE IF NOT EXISTS prd_review_tunnel (
  workspace_id BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  conversation_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  executor_id BIGINT UNSIGNED NOT NULL COMMENT 'ID of the executor running the preview',
  turn_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation turn ID this report belongs to',
  dispatch_attempt INT NOT NULL COMMENT 'Dispatch attempt number of the turn',
  report_sequence INT NOT NULL COMMENT 'Status report sequence within the same dispatch attempt',
  binding_id VARCHAR(100) NOT NULL COMMENT 'Platform preview entry binding identifier',
  status VARCHAR(16) NOT NULL COMMENT 'Connection status last reported by the preview entry',
  PRIMARY KEY(workspace_id,conversation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PRD preview entry registration and status reporting';

CREATE TABLE IF NOT EXISTS prd_review_comment (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY COMMENT 'Review comment ID',
  workspace_id BIGINT UNSIGNED NOT NULL COMMENT 'Workspace ID',
  workitem_id BIGINT UNSIGNED NOT NULL COMMENT 'Associated work item ID',
  conversation_id BIGINT UNSIGNED NOT NULL COMMENT 'Design conversation ID',
  source_key VARCHAR(128) NOT NULL COMMENT 'Identifier of the design source project and target configuration',
  runtime_revision BIGINT NOT NULL COMMENT 'Design preview revision number when the comment was posted',
  route_path VARCHAR(2048) NOT NULL COMMENT 'Preview page route the comment is associated with',
  selector VARCHAR(1000) NOT NULL COMMENT 'Selector of the page element the comment is anchored to',
  element_json TEXT NOT NULL COMMENT 'JSON describing the anchored element and its location',
  comment_text TEXT NOT NULL COMMENT 'Review comment body',
  status VARCHAR(16) NOT NULL DEFAULT 'open' COMMENT 'Comment handling status',
  creator_id BIGINT UNSIGNED NOT NULL COMMENT 'Creator user ID',
  client_id VARCHAR(100) NOT NULL COMMENT 'Client request identifier, used for comment deduplication',
  version INT NOT NULL DEFAULT 0 COMMENT 'Comment record version, used for concurrent update validation',
  is_deleted TINYINT NOT NULL DEFAULT 0 COMMENT 'Logical deletion flag; 1 means deleted',
  last_sent_turn_id BIGINT UNSIGNED DEFAULT NULL COMMENT 'Conversation turn ID when the comment was last sent to the design assistant',
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Comment creation time',
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Record last modification time',
  UNIQUE KEY uk_review_comment_replay(workspace_id,conversation_id,source_key,creator_id,client_id),
  KEY idx_review_comments(workspace_id,workitem_id,conversation_id,is_deleted,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PRD design review comments';
