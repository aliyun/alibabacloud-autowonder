-- Apply before deploying code that reads notify_pref.wecom.
SET @aw_wecom_ddl = IF((SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='notify_pref' AND column_name='wecom')=0,
  'ALTER TABLE notify_pref ADD COLUMN wecom TINYINT NOT NULL DEFAULT 0 COMMENT ''WeCom notification preference''', 'SELECT 1');
PREPARE aw_wecom_stmt FROM @aw_wecom_ddl;
EXECUTE aw_wecom_stmt;
DEALLOCATE PREPARE aw_wecom_stmt;

CREATE TABLE IF NOT EXISTS wecom_robot_binding (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  platform_config_id BIGINT UNSIGNED NOT NULL,
  group_id VARCHAR(256) COLLATE utf8mb4_bin NOT NULL,
  agent_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
  route_version BIGINT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 0,
  creator_id BIGINT UNSIGNED NOT NULL,
  modifier_id BIGINT UNSIGNED NOT NULL,
  last_success_at DATETIME(3) NULL,
  last_error VARCHAR(512) NULL,
  gmt_create DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_wecom_config_group (platform_config_id, group_id),
  KEY idx_wecom_tenant (tenant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
