-- Platform email verification and email suffix restrictions (work item #59313).
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code; migrate first, then release the server and frontend.
--
-- Model:
--   user.verified_email/verified_at        snapshot of the most recently successfully verified email; the current email is unverified if it differs from this value.
--   user.first_verified_at                 time of the first successful verification; used to distinguish "first verification of a new account" from "legacy accounts".
--   user.verification_invalidated          invalidation flag caused by suffix policy changes etc.; re-adding the suffix does not automatically restore verification.
--   platform_email_policy                  single-row policy: master switch, force-existing, suffix restriction, enablement period start, policy version.
--   platform_mail_settings                 single-row SMTP config: draft/active versions, secret versions, test fingerprint and result.
--   platform_email_verification_notice     deduplication of the forced-verification enablement notice (by policy version; failures retryable).
--
-- Re-runs: columns are checked against information_schema before being added; CREATE TABLE has IF NOT EXISTS, safe to re-run.

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `user` ADD COLUMN `verified_email` VARCHAR(128) DEFAULT NULL COMMENT ''Snapshot of the most recently verified email; unverified if it differs from email'' AFTER `email`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'verified_email'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `user` ADD COLUMN `verified_at` DATETIME(3) DEFAULT NULL COMMENT ''Time of the most recent successful verification'' AFTER `verified_email`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'verified_at'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `user` ADD COLUMN `first_verified_at` DATETIME(3) DEFAULT NULL COMMENT ''Time of the first successful verification; used to distinguish first verification of new accounts'' AFTER `verified_at`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'first_verified_at'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `user` ADD COLUMN `verification_invalidated` TINYINT NOT NULL DEFAULT 0 COMMENT ''0 valid / 1 marked as requiring re-verification by the suffix policy etc.'' AFTER `first_verified_at`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'verification_invalidated'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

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
