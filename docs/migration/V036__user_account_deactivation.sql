-- V036: Account deactivation fields on user table
ALTER TABLE `user`
  ADD COLUMN `deactivated_at`            DATETIME(3) DEFAULT NULL COMMENT 'Deactivation request time' AFTER `status`,
  ADD COLUMN `cooling_off_expires_at`    DATETIME(3) DEFAULT NULL COMMENT 'Cooling-off period deadline (7 days later)' AFTER `deactivated_at`,
  ADD COLUMN `deactivation_revoked_at`   DATETIME(3) DEFAULT NULL COMMENT 'Deactivation revocation time' AFTER `cooling_off_expires_at`;
