-- Work item delivery restart operation table: one persisted row per user-initiated restart (idempotent round + processing progress + audit fields).
-- restart_round increases uniquely per (tenant_id, workitem_id): another manual reassignment allocates the next round;
-- restart_token is unique per (tenant_id, workitem_id) (nullable): duplicate submissions/network retries of the same request
-- map to the same round and produce no duplicate delivery.
-- Persists the round's SDLC entry step and agent so a STOPPING_OLD round can continue starting in the stop-confirmation callback
-- or in the compensation scan after a service restart, avoiding reliance on the work item's current step, which other transitions may have rewritten.
CREATE TABLE IF NOT EXISTS `workitem_delivery_restart` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `workitem_id`        BIGINT UNSIGNED NOT NULL,
  `restart_round`      INT UNSIGNED    NOT NULL,
  `restart_token`      VARCHAR(64)     NULL,
  `requested_by`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `operator_type`      VARCHAR(16)     NOT NULL DEFAULT 'SYSTEM',
  `scheduled_start_at` DATETIME(3)     NULL,
  `sdlc_step_id`       BIGINT UNSIGNED NULL COMMENT 'SDLC entry step to start for the restart round',
  `agent_id`           BIGINT UNSIGNED NULL COMMENT 'Agent to dispatch for the restart round',
  `status`             VARCHAR(32)     NOT NULL DEFAULT 'STARTING' COMMENT 'STARTING/STOPPING_OLD/STARTED/FAILED',
  `stop_reason`        VARCHAR(512)    NULL,
  `dispatch_id`        BIGINT UNSIGNED NULL COMMENT 'Dispatch id of the new formal delivery',
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_workitem_restart_round` (`tenant_id`, `workitem_id`, `restart_round`),
  UNIQUE KEY `uk_workitem_restart_token` (`tenant_id`, `workitem_id`, `restart_token`),
  KEY `idx_workitem_restart_recent` (`tenant_id`, `workitem_id`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Work item delivery restart operation (unified reassignment semantics)';
