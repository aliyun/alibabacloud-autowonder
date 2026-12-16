-- Definitions are immutable. The separate quota row is shared by all versions.
CREATE TABLE IF NOT EXISTS listener_template (
  tenant_id BIGINT NOT NULL, template_key VARCHAR(96) NOT NULL,
  version INT NOT NULL, definition_json MEDIUMTEXT NOT NULL, creator_id BIGINT NOT NULL,
  deployed INT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, template_key, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS listener_quota (
  tenant_id BIGINT NOT NULL, template_key VARCHAR(96) NOT NULL,
  latest INT NOT NULL, max_concurrency INT NOT NULL,
  display_name VARCHAR(128), UNIQUE KEY uk_listener_name (tenant_id,display_name),
  PRIMARY KEY (tenant_id, template_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS listener_request (
  tenant_id BIGINT NOT NULL, user_id BIGINT NOT NULL, op VARCHAR(96) NOT NULL,
  idem VARCHAR(160) NOT NULL, digest CHAR(64) NOT NULL, response_json MEDIUMTEXT, expires_at BIGINT,
  PRIMARY KEY (tenant_id, user_id, op, idem)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Transactional inbox for a completed, accepted dispatch. Object reads run outside its transaction.
CREATE TABLE IF NOT EXISTS listener_registration (
  dispatch_id BIGINT NOT NULL, step_id BIGINT NOT NULL, tenant_id BIGINT NOT NULL, workitem_id BIGINT NOT NULL,
  registered_at BIGINT NOT NULL, next_at BIGINT NOT NULL, attempts INT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING', issues_json TEXT,
  PRIMARY KEY (dispatch_id,step_id),
  KEY idx_registration_due (next_at,dispatch_id),
  KEY idx_registration_subject (tenant_id,workitem_id,step_id,dispatch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS listener_run (
  id VARCHAR(40) PRIMARY KEY, tenant_id BIGINT NOT NULL, workitem_id BIGINT NOT NULL,
  identity_hash CHAR(64) NOT NULL, template_key VARCHAR(96) NOT NULL,
  template_version INT NOT NULL,
  dispatch_id BIGINT NOT NULL, round_no INT NOT NULL, state_version BIGINT NOT NULL,
  state VARCHAR(16) NOT NULL, due_at BIGINT NOT NULL,
  action_at BIGINT NOT NULL DEFAULT 0, lease_id VARCHAR(40), lease_until BIGINT NOT NULL DEFAULT 0,
  payload MEDIUMTEXT NOT NULL,
  UNIQUE KEY uk_listener_target (tenant_id, workitem_id, identity_hash),
  KEY idx_listener_due (state, due_at, lease_until),
  KEY idx_listener_action (action_at),
  KEY idx_listener_inflight (tenant_id, template_key, lease_until),
  KEY idx_listener_workspace (tenant_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS listener_preview (
  id VARCHAR(40) PRIMARY KEY, tenant_id BIGINT NOT NULL, template_key VARCHAR(96) NOT NULL,
  lease_until BIGINT NOT NULL,
  KEY idx_preview_inflight (tenant_id,template_key,lease_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS listener_event (
  run_id VARCHAR(40) NOT NULL, event_hash CHAR(64) NOT NULL, created_at BIGINT NOT NULL,
  status VARCHAR(16) NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY (run_id,event_hash),
  KEY idx_listener_event_history (run_id,created_at),
  KEY idx_listener_event_status (run_id,status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
