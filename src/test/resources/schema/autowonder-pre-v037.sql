-- Exact pre-V037 canonical schema fixture.
-- Source: origin/master docs/autowonder-schema.sql @ 66d7934587824007ca3106672bc1fb13519eff77
-- Reconciled with the already-shipped pre-V037 V017 delivery-reply migration, which the
-- canonical aggregate file had not folded in. No V037 object is present.
-- This fixture intentionally contains the complete production schema immediately before V037.
-- =============================================================================
-- AutoWonder full-database DDL (MySQL 8 / InnoDB / utf8mb4)
-- Generated from: PRD + detailed design 01-08 (docs/superpowers/specs/)
-- Notes:
--   1. Global conventions (detailed design 01 §1.1) — all business tables include the base fields:
--        gmt_create / gmt_modified / creator_id / modifier_id / is_deleted / version (concurrency-sensitive tables)
--   2. Except global tables (user / permission / external_principal), all business tables include tenant_id (= org.id) for row-level tenant isolation.
--   3. Primary keys are BIGINT UNSIGNED AUTO_INCREMENT (starting at 10000).
--   4. Foreign-key relationships are expressed via indexes, not physical FKs (easier sharding and soft delete).
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- =============================================================================
-- Detailed design 01 — identity, tenant and organization access levels
-- =============================================================================

-- User (global table, no tenant_id)
CREATE TABLE IF NOT EXISTS `user` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username`      VARCHAR(64)     NOT NULL COMMENT 'Login name, globally unique',
  `email`         VARCHAR(128)    DEFAULT NULL COMMENT 'Email, globally unique (nullable)',
  `password_hash` VARCHAR(100)    NOT NULL COMMENT 'BCrypt hash (with salt)',
  `nickname`      VARCHAR(64)     DEFAULT NULL COMMENT 'Nickname',
  `avatar_url`    VARCHAR(512)    DEFAULT NULL COMMENT 'Avatar (OSS reference)',
  `phone`         VARCHAR(32)     DEFAULT NULL COMMENT 'Contact info',
  `status`        TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 disabled',
  `deactivated_at`          DATETIME(3) DEFAULT NULL COMMENT 'Deactivation request time',
  `cooling_off_expires_at`  DATETIME(3) DEFAULT NULL COMMENT 'Cooling-off deadline (7 days later)',
  `deactivation_revoked_at` DATETIME(3) DEFAULT NULL COMMENT 'Deactivation revocation time',
  `last_login_at` DATETIME(3)     DEFAULT NULL COMMENT 'Last login',
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`    TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`),
  UNIQUE KEY `uk_email` (`email`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='User/employee (global)';

-- Platform branding config (global table, no tenant_id, used for private deployment)
CREATE TABLE IF NOT EXISTS `platform_branding_config` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `platform_name`     VARCHAR(128)    NOT NULL DEFAULT 'AutoWonder' COMMENT 'Platform display name',
  `logo_oss_ref`      VARCHAR(512)    DEFAULT NULL COMMENT 'Logo object storage reference',
  `logo_content_type` VARCHAR(128)    DEFAULT NULL COMMENT 'Logo MIME type',
  `theme_key`         VARCHAR(64)     NOT NULL DEFAULT 'aliyun-orange' COMMENT 'Theme color key',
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

-- Platform IM notification channel config (global table, no tenant_id)
CREATE TABLE IF NOT EXISTS `platform_im_channel_config` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `provider`       VARCHAR(32)     NOT NULL COMMENT 'IM provider canonical key',
  `enabled`        TINYINT         NOT NULL DEFAULT 0 COMMENT 'Whether enabled',
  `app_key`        VARCHAR(128)    DEFAULT NULL COMMENT 'Provider application key',
  `credential_ref` VARCHAR(1024)   DEFAULT NULL COMMENT 'Encrypted application secret reference',
  `robot_code`     VARCHAR(128)    DEFAULT NULL COMMENT 'Robot code',
  `base_url`       VARCHAR(512)    DEFAULT NULL COMMENT 'Provider API base URL',
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`     TINYINT         NOT NULL DEFAULT 0,
  `version`        INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_platform_im_provider` (`provider`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Platform-level IM assignment notification channel config';

-- User IM identity (global table, no tenant_id)
CREATE TABLE IF NOT EXISTS `user_im_identity` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`          BIGINT UNSIGNED NOT NULL COMMENT 'Global user_id',
  `provider`         VARCHAR(32)     NOT NULL COMMENT 'IM provider canonical key',
  `external_user_id` VARCHAR(256)    NOT NULL COMMENT 'User identity within the IM provider',
  `creator_id`       BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`      BIGINT UNSIGNED DEFAULT NULL,
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`       TINYINT         NOT NULL DEFAULT 0,
  `version`          INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_im_provider` (`user_id`, `provider`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='User IM identity (global)';

-- Organization (tenant)
CREATE TABLE IF NOT EXISTS `org` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'Organization ID = tenant_id',
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Organization name',
  `slug`         VARCHAR(64)     DEFAULT NULL COMMENT 'Unique short identifier (for invite links)',
  `description`  VARCHAR(512)    DEFAULT NULL COMMENT 'Description',
  `background`   TEXT            DEFAULT NULL COMMENT 'Organization background',
  `owner_id`     BIGINT UNSIGNED NOT NULL COMMENT 'Creator/owner user_id',
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 disabled',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  `version`      INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_name` (`name`),
  UNIQUE KEY `uk_slug` (`slug`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Organization (tenant)';

-- Organization member
CREATE TABLE IF NOT EXISTS `org_member` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL COMMENT '= org_id',
  `user_id`      BIGINT UNSIGNED NOT NULL COMMENT 'Member',
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 pending approval / 2 removed',
  `access_level` VARCHAR(16)     NOT NULL DEFAULT 'READ_ONLY' COMMENT 'READ_ONLY/READ_WRITE/ADMIN',
  `identity_tags` JSON           DEFAULT NULL COMMENT 'Member business identity tags; only for collaboration context, not used for authorization',
  `joined_at`    DATETIME(3)     DEFAULT NULL,
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`   BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`  BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_org_user` (`tenant_id`, `user_id`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Organization member';

-- Organization invite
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
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Organization invite';

-- Audit log (detailed design 01 §1.7, detailed design 08 §2 consumption queries, read-only and immutable)
CREATE TABLE IF NOT EXISTS `audit_log` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `actor_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'Operator user_id',
  `module`      VARCHAR(64)     NOT NULL COMMENT 'Module',
  `action`      VARCHAR(64)     NOT NULL COMMENT 'Action',
  `target_type` VARCHAR(64)     DEFAULT NULL,
  `target_id`   BIGINT UNSIGNED DEFAULT NULL,
  `detail_json` JSON            DEFAULT NULL COMMENT 'Details (secrets/credentials redacted)',
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_tenant_time` (`tenant_id`, `gmt_create`),
  KEY `idx_module_action` (`tenant_id`, `module`, `action`),
  KEY `idx_actor` (`tenant_id`, `actor_id`),
  KEY `idx_target` (`tenant_id`, `target_type`, `target_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Audit/operation log';

-- =============================================================================
-- Detailed design 02 — core execution loop (state machine + work item + clarification + executor + dispatch + artifact)
-- =============================================================================

-- Status template
CREATE TABLE IF NOT EXISTS `status_template` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `work_type`    VARCHAR(16)     NOT NULL COMMENT 'REQ/TASK/BUG',
  `name`         VARCHAR(128)    NOT NULL,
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
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_transition` (`template_id`, `from_node_id`, `to_node_id`),
  KEY `idx_tenant_template` (`tenant_id`, `template_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Status transition edge';

-- Work item
CREATE TABLE IF NOT EXISTS `workitem` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`       BIGINT UNSIGNED NOT NULL,
  `work_type`       VARCHAR(16)     NOT NULL COMMENT 'REQ/TASK/BUG',
  `title`           VARCHAR(256)    NOT NULL,
  `content_md`      MEDIUMTEXT      DEFAULT NULL COMMENT 'Body (Markdown)',
  `template_id`     BIGINT UNSIGNED DEFAULT NULL COMMENT 'Referenced status template',
  `status_node_id`  BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current status',
  `sdlc_id`         BIGINT UNSIGNED DEFAULT NULL COMMENT 'Bound SDLC (required when assigning an agent)',
  `current_step_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current SDLC step',
  `assignee_type`   VARCHAR(16)     DEFAULT NULL COMMENT 'HUMAN/AGENT',
  `assignee_ref`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'user_id or agent_id',
  `assign_operator_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Assigning operator (the human user_id who triggered the assignment; fallback routing when a handoff has no next hop, nullable)',
  `priority`        TINYINT         NOT NULL DEFAULT 0,
  `gmt_create`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`      BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`     BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`      TINYINT         NOT NULL DEFAULT 0,
  `version`         INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`tenant_id`, `status_node_id`),
  KEY `idx_assignee` (`tenant_id`, `assignee_type`, `assignee_ref`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item';

-- Work item comment
CREATE TABLE IF NOT EXISTS `workitem_comment` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `author_type` VARCHAR(16)     NOT NULL COMMENT 'HUMAN/AGENT',
  `author_ref`  BIGINT UNSIGNED NOT NULL,
  `content_md`  MEDIUMTEXT      DEFAULT NULL,
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item comment';

-- Work item comment mention details
CREATE TABLE IF NOT EXISTS `workitem_comment_mention` (
  `id`                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`             BIGINT UNSIGNED NOT NULL,
  `workitem_id`           BIGINT UNSIGNED NOT NULL,
  `comment_id`            BIGINT UNSIGNED NOT NULL,
  `target_type`           VARCHAR(16)     NOT NULL COMMENT 'AGENT/HUMAN',
  `target_ref`            BIGINT UNSIGNED NOT NULL,
  `display_name_snapshot` VARCHAR(128)    DEFAULT NULL,
  `gmt_create`            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_comment_mention_target` (`tenant_id`, `comment_id`, `target_type`, `target_ref`),
  KEY `idx_workitem_mention_target` (`tenant_id`, `workitem_id`, `target_type`, `target_ref`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item comment mention details';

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
  KEY `idx_workitem_event_participation` (`tenant_id`, `workitem_id`, `event_type`, `gmt_create`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item event timeline';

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
  `token_ref`      VARCHAR(256)    NULL     COMMENT 'KeyCenter reference (WS auth token)',
  `status`         VARCHAR(16)     NOT NULL DEFAULT 'OFFLINE' COMMENT 'OFFLINE/ONLINE/BUSY',
  `last_heartbeat` DATETIME(3)     DEFAULT NULL,
  `last_connect_ip` VARCHAR(64)    DEFAULT NULL COMMENT 'IP of the last successful WebSocket connection',
  `client_kind`    VARCHAR(64)     DEFAULT NULL COMMENT 'Client form (claude-cli/qoder-cli)',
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
  `workitem_id`      BIGINT UNSIGNED NOT NULL,
  `sdlc_step_id`     BIGINT UNSIGNED DEFAULT NULL COMMENT 'Current SDLC step',
  `agent_id`         BIGINT UNSIGNED NOT NULL COMMENT 'Target agent',
  `agent_version_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Online version used for this dispatch (frozen assembly basis)',
  `executor_id`      BIGINT UNSIGNED DEFAULT NULL COMMENT 'Selected executor (filled after dispatch)',
  `package_oss_ref`  VARCHAR(512)    DEFAULT NULL COMMENT 'OSS reference of the task package zip',
  `status`           VARCHAR(32)     NOT NULL DEFAULT 'PENDING'
                     COMMENT 'PENDING/PACKAGING/DISPATCHED/ACKED/RUNNING/PAUSING/PAUSED/PAUSE_FAILED/WAITING_FOR_PAUSE/SUCCEEDED/FAILED/TIMEOUT/CANCELED',
  `attempt`          INT             NOT NULL DEFAULT 0 COMMENT 'Retry count',
  `idempotency_key`  VARCHAR(128)    NOT NULL COMMENT 'Idempotency key = workitemId+stepId+attempt',
  `result_summary`   MEDIUMTEXT      DEFAULT NULL COMMENT 'Execution conclusion/summary (used as teammate conclusion when there is no CONCLUSION artifact)',
  `error`            VARCHAR(512)    DEFAULT NULL COMMENT 'Failure reason',
  `resume_from_dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Source dispatch reused for recovery or rework',
  `delivery_source_dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Prior authoritative delivery dispatch, only for inheriting conclusions, artifacts and source version',
  `resume_mode`      VARCHAR(32)     DEFAULT NULL COMMENT 'RECOVERY/RETURNING_WORKER',
  `gmt_create`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`       BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`      BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`       TINYINT         NOT NULL DEFAULT 0,
  `version`          INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_idempotency` (`tenant_id`, `idempotency_key`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`),
  KEY `idx_status` (`tenant_id`, `status`),
  KEY `idx_resume_from` (`tenant_id`, `resume_from_dispatch_id`),
  KEY `idx_delivery_source` (`tenant_id`, `delivery_source_dispatch_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Dispatch';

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
	`seq`         BIGINT          DEFAULT NULL COMMENT 'Monotonic sequence within the Runtime dispatch',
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
	UNIQUE KEY `uk_dispatch_event` (`tenant_id`, `dispatch_id`, `event_id`),
  KEY `idx_agent_step` (`tenant_id`, `agent_id`, `step_order`, `id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Dispatch runtime event';

-- Artifact center
CREATE TABLE IF NOT EXISTS `artifact` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`   BIGINT UNSIGNED NOT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Source dispatch',
  `name`        VARCHAR(256)    NOT NULL,
  `type`        VARCHAR(32)     NOT NULL COMMENT 'FILE/LOG/PATCH/REPORT/CONCLUSION...',
  `oss_ref`     VARCHAR(512)    NOT NULL,
  `size`        BIGINT UNSIGNED DEFAULT NULL,
  `meta_json`   JSON            DEFAULT NULL,
  `gmt_create`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`),
  KEY `idx_dispatch` (`tenant_id`, `dispatch_id`),
  UNIQUE KEY `uk_artifact_dispatch_name` (`tenant_id`, `dispatch_id`, `name`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Artifact';

-- =============================================================================
-- Detailed design 03 — agent system (Agent versioning + squad)
-- =============================================================================

-- Agent (stable identity)
CREATE TABLE IF NOT EXISTS `agent` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `name`               VARCHAR(128)    NOT NULL COMMENT 'Display name',
  `avatar_url`         VARCHAR(512)    DEFAULT NULL,
  `status`             VARCHAR(20)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING_REVIEW/ONLINE/OFFLINE',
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
  KEY `idx_status` (`tenant_id`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Agent (identity)';

-- Agent version (config snapshot header)
CREATE TABLE IF NOT EXISTS `agent_version` (
  `id`                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`           BIGINT UNSIGNED NOT NULL,
  `agent_id`            BIGINT UNSIGNED NOT NULL,
  `version_no`          INT             NOT NULL COMMENT 'Monotonically increasing within this agent',
  `status`              VARCHAR(20)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING_REVIEW/APPROVED/REJECTED',
  `role_name`           VARCHAR(128)    DEFAULT NULL COMMENT 'Role name/responsibility identifier (teammate directory organization)',
  `role_code`           VARCHAR(64)     DEFAULT NULL COMMENT 'Role machine code (routing by role)',
  `business_background` MEDIUMTEXT      DEFAULT NULL COMMENT 'SOUL.md content (Markdown; REST field businessBackground)',
  `responsibilities`    MEDIUMTEXT      DEFAULT NULL COMMENT 'AGENT.md content (Markdown; REST field responsibilities)',
  `sdlc_id`             BIGINT UNSIGNED DEFAULT NULL COMMENT 'Bound SDLC',
  `identity_json`       JSON            DEFAULT NULL COMMENT 'Frozen identity snapshot (for identity.json)',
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

-- Version dimension: repository permissions
CREATE TABLE IF NOT EXISTS `agent_repo_perm` (
  `id`               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`        BIGINT UNSIGNED NOT NULL,
  `agent_version_id` BIGINT UNSIGNED NOT NULL,
  `repo_id`          BIGINT UNSIGNED NOT NULL,
  `perm_level`       VARCHAR(16)     NOT NULL DEFAULT 'READ' COMMENT 'READ/WRITE',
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
  `status`       TINYINT         NOT NULL DEFAULT 0 COMMENT '0 normal / 1 dissolved',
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

-- AI message (general conversation history for the four scenarios)
CREATE TABLE IF NOT EXISTS `ai_message` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`  BIGINT UNSIGNED NOT NULL,
  `session_id` BIGINT UNSIGNED NOT NULL,
  `seq`        INT             NOT NULL COMMENT 'Sequence within the conversation',
  `role`       VARCHAR(16)     NOT NULL COMMENT 'USER/AI/SYSTEM',
  `content`    MEDIUMTEXT      DEFAULT NULL,
  `meta_json`  JSON            DEFAULT NULL COMMENT 'References/attachments/structured fragments',
  `gmt_create` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_session_seq` (`session_id`, `seq`),
  KEY `idx_tenant` (`tenant_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='AI message';

-- =============================================================================
-- Detailed design 05 — assets and knowledge (repository + memory + skill)
-- =============================================================================

-- Code repository
CREATE TABLE IF NOT EXISTS `repo` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT UNSIGNED NOT NULL,
  `name`           VARCHAR(128)    NOT NULL,
  `url`            VARCHAR(512)    NOT NULL COMMENT 'Repository address (https/ssh)',
  `default_branch` VARCHAR(128)    DEFAULT NULL COMMENT 'Default branch',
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

-- Repository relation (repo-map)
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
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Repository relation (repo-map)';

-- Memory
CREATE TABLE IF NOT EXISTS `memory` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED NOT NULL,
  `scope`        VARCHAR(16)     NOT NULL COMMENT 'AGENT/SQUAD/ORG',
  `owner_ref`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'agent_id for AGENT, squad_id for SQUAD, empty for ORG',
  `type`         VARCHAR(32)     DEFAULT NULL COMMENT '项目知识/工程规则/经验/偏好/避坑/组织知识...',
  `title`        VARCHAR(256)    NOT NULL,
  `content_md`   MEDIUMTEXT      DEFAULT NULL COMMENT 'Memory body (Markdown)',
  `status`       VARCHAR(16)     NOT NULL DEFAULT 'DRAFT' COMMENT 'DRAFT/PENDING/ADOPTED/REJECTED',
  `source`       VARCHAR(20)     NOT NULL DEFAULT 'MANUAL' COMMENT 'MANUAL/AI_IMPORT/EXECUTOR_LEARNED/ARTIFACT',
  `source_ref`   JSON            DEFAULT NULL COMMENT 'Source reference (ai_session_id/dispatch_id/artifact_id/link)',
  `source_dedupe_key` VARCHAR(256) DEFAULT NULL COMMENT 'Idempotency key for auto-imported sources',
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
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Real name (the executor loads by this)',
  `install_spec` JSON            DEFAULT NULL COMMENT 'Install and download spec',
  `description`  VARCHAR(512)    DEFAULT NULL,
  `source_type`  VARCHAR(32)     NOT NULL DEFAULT 'INSTALL_SPEC' COMMENT 'INSTALL_SPEC/OSS_ZIP',
  `package_oss_ref`   VARCHAR(512) DEFAULT NULL COMMENT 'OSS reference of the directory-uploaded skill zip',
  `package_file_name` VARCHAR(255) DEFAULT NULL COMMENT 'Uploaded zip file name',
  `package_size`      BIGINT       DEFAULT NULL COMMENT 'Uploaded zip byte size',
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
  `dependency_group`      VARCHAR(256)    DEFAULT NULL COMMENT 'Same-source evidence grouping, for deduplication/discounting',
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
  PRIMARY KEY (`id`),
  KEY `idx_type_status` (`tenant_id`, `work_type`, `status`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='SDLC workflow definition';

-- SDLC step
CREATE TABLE IF NOT EXISTS `sdlc_step` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`            BIGINT UNSIGNED NOT NULL,
  `sdlc_id`              BIGINT UNSIGNED NOT NULL,
  `step_order`           INT             NOT NULL COMMENT 'Step order (unique and monotonic within the same sdlc)',
  `name`                 VARCHAR(128)    NOT NULL,
  `kind`                 VARCHAR(32)     DEFAULT NULL COMMENT 'Internal step type: analysis/implementation/test/handoff etc.',
  `instruction_md`       MEDIUMTEXT      DEFAULT NULL COMMENT 'Detailed instructions for the agent to execute this step',
  `checklist_json`       JSON            DEFAULT NULL COMMENT 'Array of execution check items',
  `gate_policy_json`     JSON            DEFAULT NULL COMMENT 'Step entry/exit gate policy',
  `required`             TINYINT         NOT NULL DEFAULT 1 COMMENT 'Whether this is a required step',
  `timeout_seconds`      INT             DEFAULT NULL COMMENT 'Suggested step timeout',
  `retry_budget`         INT             DEFAULT NULL COMMENT 'Suggested step retry budget',
  `code`                 VARCHAR(64)     DEFAULT NULL COMMENT 'Deprecated: legacy step code',
  `handler_type`         VARCHAR(16)     DEFAULT NULL COMMENT 'Deprecated: legacy AGENT/HUMAN routing field',
  `handler_role_ref`     VARCHAR(64)     DEFAULT NULL COMMENT 'Deprecated: legacy target role code',
  `status_on_enter_code` VARCHAR(64)     DEFAULT NULL COMMENT 'Deprecated: legacy enter status',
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
-- Detailed design 08 — cross-cutting (notification + AI usage quota + system settings)
-- =============================================================================

-- Notification
CREATE TABLE IF NOT EXISTS `notification` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`     BIGINT UNSIGNED NOT NULL,
  `recipient_id`  BIGINT UNSIGNED NOT NULL COMMENT 'Recipient user',
  `type`          VARCHAR(32)     NOT NULL COMMENT 'MEMORY_REVIEW/AGENT_REVIEW/HUMAN_HANDOFF/DISPATCH_ALERT/MENTION/AI_DONE',
  `title`         VARCHAR(256)    NOT NULL,
  `content`       VARCHAR(1024)   DEFAULT NULL COMMENT 'Summary text',
  `link`          VARCHAR(512)    DEFAULT NULL COMMENT 'Frontend navigation route',
  `ref_type`      VARCHAR(64)     DEFAULT NULL,
  `ref_id`        BIGINT UNSIGNED DEFAULT NULL,
  `status`        VARCHAR(16)     NOT NULL DEFAULT 'UNREAD' COMMENT 'UNREAD/READ',
  `channels_json` JSON            DEFAULT NULL COMMENT 'Delivered channels and results',
  `gmt_create`    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_recipient` (`tenant_id`, `recipient_id`, `status`, `gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Notification';

-- Notification preference
CREATE TABLE IF NOT EXISTS `notify_pref` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`  BIGINT UNSIGNED NOT NULL,
  `user_id`    BIGINT UNSIGNED NOT NULL,
  `type`       VARCHAR(32)     NOT NULL COMMENT 'Notification type',
  `in_app`     TINYINT         NOT NULL DEFAULT 1 COMMENT 'In-app (0/1)',
  `dingtalk`   TINYINT         NOT NULL DEFAULT 1 COMMENT 'DingTalk (0/1)',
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

-- Dispatch-level AI Token usage details (runtime usage.json / daemon usage reporting)
CREATE TABLE IF NOT EXISTS `dispatch_ai_usage` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `workitem_id`        BIGINT UNSIGNED NOT NULL,
  `dispatch_id`        BIGINT UNSIGNED NOT NULL,
  `agent_id`           BIGINT UNSIGNED DEFAULT NULL,
  `executor_id`        BIGINT UNSIGNED DEFAULT NULL,
  `artifact_id`        BIGINT UNSIGNED DEFAULT NULL,
  `provider`           VARCHAR(64)     NOT NULL,
  `model`              VARCHAR(128)    NOT NULL,
  `input_tokens`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `output_tokens`      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_read_tokens`  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_write_tokens` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `total_tokens`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `raw_json`           JSON            DEFAULT NULL,
  `usage_at`           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dispatch_provider_model` (`tenant_id`, `dispatch_id`, `provider`, `model`),
  UNIQUE KEY `uk_artifact_provider_model` (`tenant_id`, `artifact_id`, `provider`, `model`),
  KEY `idx_usage_at` (`tenant_id`, `usage_at`),
  KEY `idx_agent_usage_at` (`tenant_id`, `agent_id`, `usage_at`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Dispatch-level AI Token usage details';

-- AI quota
CREATE TABLE IF NOT EXISTS `ai_quota` (
  `id`                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`         BIGINT UNSIGNED NOT NULL,
  `period_type`       VARCHAR(16)     NOT NULL DEFAULT 'MONTH' COMMENT 'Metering period type',
  `max_calls`         BIGINT UNSIGNED DEFAULT NULL COMMENT 'Max calls per period (empty = system default)',
  `max_tokens`        BIGINT UNSIGNED DEFAULT NULL COMMENT 'Max tokens per period',
  `concurrency_limit` INT             DEFAULT NULL COMMENT 'Concurrency limit (drives the ai:concur semaphore)',
  `gmt_create`        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tenant` (`tenant_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='AI quota';

-- System settings (tenant-level key-value, grouped)
CREATE TABLE IF NOT EXISTS `system_setting` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`      BIGINT UNSIGNED NOT NULL,
  `setting_group`  VARCHAR(32)     NOT NULL COMMENT 'AI/STORAGE/NOTIFY/DEFAULTS',
  `setting_key`    VARCHAR(128)    NOT NULL,
  `value_json`     JSON            DEFAULT NULL COMMENT 'No plaintext stored when is_secret=1',
  `is_secret`      TINYINT         NOT NULL DEFAULT 0,
  `credential_ref` VARCHAR(256)    DEFAULT NULL COMMENT 'KeyCenter reference when is_secret',
  `gmt_create`     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `creator_id`     BIGINT UNSIGNED DEFAULT NULL,
  `modifier_id`    BIGINT UNSIGNED DEFAULT NULL,
  `is_deleted`     TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_setting` (`tenant_id`, `setting_group`, `setting_key`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='System settings';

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
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External platform identity subject';

-- External project binding
CREATE TABLE IF NOT EXISTS `external_project_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `external_project_id` VARCHAR(64) NOT NULL,
  `external_project_name` VARCHAR(256) DEFAULT NULL,
  `base_url` VARCHAR(512) NOT NULL,
  `client_key` VARCHAR(128) NOT NULL,
  `credential_ref` VARCHAR(512) NOT NULL,
  `region_id` VARCHAR(16) NOT NULL DEFAULT '1',
  `writeback_staff_id` VARCHAR(64) DEFAULT NULL,
  `poll_interval_seconds` INT NOT NULL DEFAULT 3,
  `enabled` TINYINT NOT NULL DEFAULT 1,
  `last_success_at` DATETIME(3) DEFAULT NULL,
  `reconcile_cursor` VARCHAR(512) DEFAULT NULL COMMENT 'Batch reconciliation cursor for linked work items',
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
  `external_url` VARCHAR(1024) DEFAULT NULL COMMENT 'Original link of the external work item',
  `source_status_id` VARCHAR(64) DEFAULT NULL COMMENT 'Source business status ID',
  `source_status_name` VARCHAR(128) DEFAULT NULL COMMENT 'Source business status name',
  `source_lifecycle` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Source lifecycle: ACTIVE, CLOSED, DELETED or UNAVAILABLE',
  `reporter_principal_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Normalized identity subject of the requirement reporter',
  `business_owner_principal_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'Normalized identity subject of the current business owner',
  `principal_relations_json` JSON DEFAULT NULL COMMENT 'Identity participation relation groups defined by the source system',
  `remote_updated_at` DATETIME(3) DEFAULT NULL,
  `remote_version_hash` VARCHAR(64) DEFAULT NULL,
  `last_sync_direction` VARCHAR(16) DEFAULT NULL,
  `last_sync_at` DATETIME(3) DEFAULT NULL COMMENT 'Last successful sync time of the current work item',
  `sync_status` VARCHAR(32) NOT NULL DEFAULT 'HEALTHY' COMMENT 'Sync status: HEALTHY, DELAYED or ACTION_REQUIRED',
  `last_error_code` VARCHAR(64) DEFAULT NULL COMMENT 'Work-item-level stable error code',
  `last_error` TEXT DEFAULT NULL COMMENT 'Redacted work item sync error summary',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_workitem_scope` (`tenant_id`, `binding_id`, `external_workitem_id`),
  UNIQUE KEY `uk_local_workitem` (`tenant_id`, `provider`, `workitem_id`),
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
  `source_updated_at` DATETIME(3) DEFAULT NULL COMMENT 'Source-side comment update time',
  `source_status` VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' COMMENT 'Source comment status: ACTIVE or DELETED',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_comment_scope`
    (`tenant_id`, `binding_id`, `external_workitem_id`, `external_comment_id`),
  KEY `idx_local_comment` (`tenant_id`, `workitem_comment_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External comment mapping';

-- External status mapping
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

-- External system writeback queue
CREATE TABLE IF NOT EXISTS `integration_outbox` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT UNSIGNED NOT NULL,
  `provider` VARCHAR(32) NOT NULL,
  `binding_id` BIGINT UNSIGNED NOT NULL,
  `workitem_id` BIGINT UNSIGNED NOT NULL,
  `event_type` VARCHAR(32) NOT NULL,
  `payload_json` JSON NOT NULL,
  `status` VARCHAR(32) NOT NULL,
  `retry_count` INT NOT NULL DEFAULT 0,
  `next_retry_at` DATETIME(3) DEFAULT NULL,
  `last_error` TEXT DEFAULT NULL,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_pending` (`provider`, `status`, `next_retry_at`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='External system writeback queue';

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
-- Squad template
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `squad_template` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`    BIGINT UNSIGNED DEFAULT NULL COMMENT 'null = system built-in, non-null = tenant-created',
  `name`         VARCHAR(128)    NOT NULL COMMENT 'Template name',
  `description`  VARCHAR(512)    DEFAULT NULL COMMENT 'Template description',
  `squad_size`   INT             NOT NULL DEFAULT 1 COMMENT 'Squad size',
  `icon`         VARCHAR(64)     DEFAULT NULL COMMENT 'Icon identifier (solo/pair/team)',
  `tags`         VARCHAR(256)    DEFAULT NULL COMMENT 'Tags, comma-separated',
  `content_json` MEDIUMTEXT      NOT NULL COMMENT 'Full squad config JSON (squad+agents+sdlc)',
  `status`       VARCHAR(16)     NOT NULL DEFAULT 'ACTIVE' COMMENT 'ACTIVE/DISABLED',
  `gmt_create`   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  `is_deleted`   TINYINT         NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  KEY `idx_tenant_status` (`tenant_id`, `status`, `is_deleted`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Squad template';

-- MCP long-lived access Token (user personal asset, not owned by an organization, permissions resolved in real time by the orgId passed at call time)
CREATE TABLE IF NOT EXISTS `mcp_access_token` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL COMMENT 'User the token belongs to',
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
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='MCP long-lived access Token (personal asset)';

-- Work item comment targeted Worker delivery status
CREATE TABLE IF NOT EXISTS `workitem_comment_delivery` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'Delivery record ID',
  `tenant_id` BIGINT UNSIGNED NOT NULL COMMENT 'Tenant ID',
  `workitem_id` BIGINT UNSIGNED NOT NULL COMMENT 'Work item ID',
  `comment_id` BIGINT UNSIGNED NOT NULL COMMENT 'Source comment ID; the body is authoritative in workitem_comment',
  `target_agent_id` BIGINT UNSIGNED NOT NULL COMMENT 'ID of the @-mentioned target agent',
  `dispatch_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'ID of the dispatch actually carrying this interaction',
  `executor_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'ID of the executor actually receiving this interaction',
  `reply_comment_id` BIGINT UNSIGNED DEFAULT NULL COMMENT 'ID of the Agent reply comment generated by this side-channel interaction',
  `status` VARCHAR(16) NOT NULL DEFAULT 'QUEUED' COMMENT 'Delivery status: QUEUED/DELIVERED/APPLIED/FAILED',
  `error` VARCHAR(1024) DEFAULT NULL COMMENT 'Delivery or execution failure reason',
  `delivered_at` DATETIME(3) DEFAULT NULL COMMENT 'Time sent to Runtime',
  `applied_at` DATETIME(3) DEFAULT NULL COMMENT 'Time Runtime confirmed processing',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT 'Creation time',
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT 'Last modification time',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_comment_delivery_agent` (`tenant_id`, `comment_id`, `target_agent_id`),
  KEY `idx_comment_delivery_queue` (`tenant_id`, `workitem_id`, `target_agent_id`, `status`),
  KEY `idx_comment_delivery_dispatch` (`tenant_id`, `dispatch_id`, `status`),
  KEY `idx_comment_delivery_reply` (`tenant_id`, `reply_comment_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item comment targeted Worker delivery status';

-- DingTalk agent conversation capability (V018__dingtalk_agent_conversation): robot binding + work-item-independent conversation + turn.
CREATE TABLE IF NOT EXISTS `dingtalk_robot_binding` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `app_key` VARCHAR(128) NOT NULL,
  `credential_ref` VARCHAR(512) NOT NULL COMMENT 'appSecret ciphertext reference (KeyCenter)',
  `robot_code` VARCHAR(128) NOT NULL,
  `agent_id` BIGINT NOT NULL COMMENT 'Associated agent',
  `transport_mode` VARCHAR(32) NOT NULL DEFAULT 'HTTP_CALLBACK',
  `callback_token` VARCHAR(128) NULL,
  `base_url` VARCHAR(256) NULL,
  `region_id` VARCHAR(64) NULL,
  `stream_env` VARCHAR(32) NULL COMMENT 'DingTalk Stream environment: ONLINE/PRE/OVERSEA/OVERSEA_PRE',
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
  UNIQUE KEY `uk_robot` (`robot_code`),
  KEY `idx_tenant_agent` (`tenant_id`, `agent_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='DingTalk robot binding (one robot, one agent)';

CREATE TABLE IF NOT EXISTS `agent_conversation` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `agent_id` BIGINT NOT NULL,
  `agent_version_id` BIGINT NULL COMMENT 'Online AgentVersion used in the latest round',
  `channel` VARCHAR(32) NOT NULL COMMENT 'DINGTALK / WORKITEM_CLARIFICATION etc.',
  `biz_ref_type` VARCHAR(32) NULL COMMENT 'WORKITEM etc.',
  `biz_ref_id` BIGINT NULL COMMENT 'workitem id etc.',
  `channel_conversation_id` VARCHAR(256) NOT NULL COMMENT 'DingTalk openConversationId or opaque UUID',
  `cli_session_ref` VARCHAR(256) NULL COMMENT 'CLI session id, for --resume',
  `executor_id` BIGINT NULL COMMENT 'Sticky executor',
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `last_turn_at` DATETIME NULL,
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `gmt_modified` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conv` (`tenant_id`, `channel`, `channel_conversation_id`, `agent_id`),
  KEY `idx_conversation_agent_version` (`tenant_id`, `agent_version_id`),
  KEY `idx_biz_ref` (`tenant_id`, `channel`, `biz_ref_type`, `biz_ref_id`, `agent_id`, `gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Agent conversation thread';

CREATE TABLE IF NOT EXISTS `agent_conversation_turn` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `direction` VARCHAR(8) NOT NULL COMMENT 'IN / OUT',
  `content` MEDIUMTEXT NULL,
  `external_msg_id` VARCHAR(256) NULL COMMENT 'Inbound idempotency unique key',
  `request_id` VARCHAR(128) NULL COMMENT 'Inbound HTTP requestId, for correlating async reply logs',
  `source_context` MEDIUMTEXT NULL COMMENT 'JSON source context for inbound channel reply delivery',
  `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `error` VARCHAR(1024) NULL,
  `last_dispatch_at` DATETIME DEFAULT NULL COMMENT 'Last time this turn was delivered to runtime',
  `dispatch_attempt` INT NOT NULL DEFAULT 0 COMMENT 'Number of times this turn was delivered to runtime',
  `gmt_create` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_external_msg` (`tenant_id`, `external_msg_id`),
  KEY `idx_conversation` (`conversation_id`),
  KEY `idx_conv_status_direction` (`tenant_id`, `conversation_id`, `direction`, `status`, `id`),
  KEY `idx_turn_processing_dispatch` (`status`, `direction`, `last_dispatch_at`, `gmt_create`, `id`)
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
  KEY `idx_cleanup` (`gmt_create`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Provider event chunks for conversation turns';

SET FOREIGN_KEY_CHECKS = 1;

-- =============================================================================
-- Table list (58 tables)
-- Detailed design 01: user, platform_branding_config, org, org_member, org_invite, audit_log
-- Detailed design 02: status_template, status_node, status_transition, workitem,
--         workitem_comment, workitem_event, clarification, executor, dispatch, artifact,
--         workitem_comment_delivery, workitem_comment_mention
-- Detailed design 03: agent, agent_version, agent_repo_perm, agent_skill, agent_memory_ref,
--         squad, squad_member
-- Detailed design 04: ai_session, ai_message
-- Detailed design 05: repo, repo_conclusion, repo_relation, memory, memory_review, skill
-- Detailed design 06: sdlc, sdlc_step
-- Detailed design 08: notification, notify_pref, ai_usage, ai_quota, system_setting
-- Template: squad_template
-- Integration: external_principal, external_project_binding, external_workitem_link,
--       external_comment_link, external_status_mapping, integration_outbox
-- MCP: mcp_access_token
-- Platform IM: platform_im_channel_config, user_im_identity
-- DingTalk: dingtalk_robot_binding, agent_conversation, agent_conversation_turn
-- =============================================================================
