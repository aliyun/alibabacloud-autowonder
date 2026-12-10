-- Cross-workspace squad copy: copy operation record table.
-- The unique constraint guarantees a single record per user, source workspace, request id, and target workspace;
-- success records commit in the same transaction as the target business writes; failure records' resource_cleanup_json
-- records out-of-transaction resources and compensation status. No plaintext secrets or executor tokens are stored.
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
