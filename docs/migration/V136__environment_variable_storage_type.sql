-- 环境变量存储方式：按单个变量选择「明文 / 私密」，存量变量一律按私密处理。
-- 存量数据库执行一次本迁移；新建数据库使用 docs/autowonder-schema.sql。
-- 不会自动执行迁移：请在发布代码前手动执行；先迁移、再发布服务端。
--
-- 模型：
--   environment_variable.value_type   SECRET = SecretCrypto 密文存储并以脱敏值返回；
--                                     PLAIN  = 明文存储并可在环境变量库查看/编辑。
--                                     存量行由列默认值落为 SECRET，无需回填。
--   environment_variable.plain_value  PLAIN 行的明文值；SECRET 行为 NULL。
--                                     PLAIN 行 credential_ref 写空串，SECRET 行 plain_value 写 NULL，
--                                     同一变量只保留一种值表示，切换类型时服务端以库内原值做加密/解密转换。
--   旧客户端请求不传类型时服务端按 SECRET 处理（创建）或保持已有类型（更新）。
--
-- 重复执行：加列前先查 information_schema，可安全重跑。

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `environment_variable` ADD COLUMN `value_type` VARCHAR(16) NOT NULL DEFAULT ''SECRET'' COMMENT ''存储方式：SECRET 密文 / PLAIN 明文；存量默认私密'' AFTER `name`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'environment_variable' AND COLUMN_NAME = 'value_type'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @ddl = (
  SELECT IF(COUNT(*) = 0,
    'ALTER TABLE `environment_variable` ADD COLUMN `plain_value` TEXT DEFAULT NULL COMMENT ''PLAIN 变量的明文值；SECRET 变量为 NULL'' AFTER `credential_ref`',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'environment_variable' AND COLUMN_NAME = 'plain_value'
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Community AES-GCM stores inline ciphertext, unlike upstream remote references.
-- A 65,535-byte PLAIN value encrypts to 87,425 bytes; preserve that conversion.
-- Widen legacy TEXT only; never narrow an already larger MEDIUMTEXT/LONGTEXT.
-- ALTER can rebuild/lock the table: allow an upgrade maintenance window.
SET @ddl = (
  SELECT IF(COUNT(*) > 0,
    'ALTER TABLE `environment_variable` MODIFY COLUMN `credential_ref` MEDIUMTEXT NOT NULL COMMENT ''SecretCrypto 密文引用；SECRET 变量使用，PLAIN 变量为空串''',
    'SELECT 1')
  FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'environment_variable'
    AND COLUMN_NAME = 'credential_ref' AND DATA_TYPE IN ('tinytext', 'text')
);
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
