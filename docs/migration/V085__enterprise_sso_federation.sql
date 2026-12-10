-- Enterprise SSO federated login (work item #55938): IdP instance registration, protocol connections, and external identity binding.
-- Run this migration once on existing databases; new databases use docs/autowonder-schema.sql.
-- The migration does not run automatically: execute it manually before releasing the code.
--
-- Model:
--   federation_idp        one actual AD FS deployment or Entra tenant (multiple instances of the same kind are allowed);
--   federation_connection one concrete protocol connection (providerId) of that instance; protocol fields coexist in one row and are used per protocol;
--   federated_identity    binding of an external identity to an AW account, unique key (provider_id, issuer, subject).
-- The binding key deliberately excludes email/UPN: changing the email or UPN on the IdP side must not cause mis-binding; display information is only refreshed by sync.
--
-- Password column constraint change: pure SSO accounts have no local password, so user.password_hash is relaxed from NOT NULL to nullable.
--   MODIFY COLUMN is itself idempotent and re-running raises no error; application-side login and filters already null-check empty hashes
--   (pure SSO accounts cannot log in with a password, and the disabled-state check no longer relies on a sentinel value in the hash).
--
-- Re-runs: the three CREATE TABLE statements have IF NOT EXISTS and can be safely re-run.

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
  `allowed_tenants` VARCHAR(1024) DEFAULT NULL COMMENT 'Comma-separated list of allowed tenants (Entra tid); empty means unrestricted',
  `sort_order` INT NOT NULL DEFAULT 0,
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_federation_connection_name` (`name`),
  KEY `idx_federation_connection_idp` (`idp_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Enterprise SSO protocol connection (providerId)';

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

ALTER TABLE `user`
  MODIFY COLUMN `password_hash` VARCHAR(100) DEFAULT NULL COMMENT 'BCrypt hash (salted); empty for pure SSO accounts';
