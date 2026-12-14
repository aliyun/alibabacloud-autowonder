-- Existing probe/profile history and confirmed design versions are retained.
ALTER TABLE prd_design ADD COLUMN target_config_json MEDIUMTEXT DEFAULT NULL
  COMMENT 'Target project snapshot manually configured by the user' AFTER target_commit_sha;
