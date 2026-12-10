-- Conversation execution display: realtime/history queue isolation and persistent scan progress (59314 realtime regression fix).
-- Additive only: the raw event table, historical bodies, and derived published content are never rewritten.

ALTER TABLE conversation_event_display
  ADD COLUMN queue_class VARCHAR(16) NOT NULL DEFAULT 'REALTIME';

-- When upgrading existing PREPARING rows, apply only a conservative age-based split: rows with gmt_create within 30 minutes are treated as
-- "an active turn or just reached a terminal state and not yet drained" and keep realtime priority; older ones enter the history channel.
-- This 30-minute window is a one-time heuristic at upgrade time, not a runtime rule:
--   * at runtime, "opened turns" are promoted to INTERACTIVE by promoteTurn on read;
--   * "just terminal, not yet drained" rows stay in the REALTIME queue and continue to be consumed by the realtime tick;
-- so the window only affects backlog classification at the upgrade instant; shrinking it only sends more old backlog into the history channel
-- and never queues new conversations behind the backlog. A8 upgrade verification should observe whether turns within this window drain promptly.
UPDATE conversation_event_display
   SET queue_class = CASE
         WHEN gmt_create >= DATE_SUB(NOW(3), INTERVAL 30 MINUTE) THEN 'REALTIME'
         ELSE 'HISTORY'
       END
 WHERE status = 'PREPARING';

-- The claim index aligns with listClaimableIdsByClass's ORDER BY (turn_id DESC, id ASC),
-- avoiding a filesort over all PREPARING rows.
ALTER TABLE conversation_event_display
  ADD KEY idx_display_claim_class (status, queue_class, turn_id, id),
  ADD KEY idx_display_turn_class (tenant_id, conversation_id, turn_id, status, queue_class);

-- Bounded scan checkpoint for background history discovery: records only the raw table primary-key range and high-water mark;
-- all instances share the same progress row, so restarts/multiple instances never fall back to a full-table scan.
-- Note: if a draft version of this migration was run in local/test environments before release, CREATE TABLE IF NOT EXISTS
-- will not add quiet_until to an existing table; you must DROP TABLE conversation_event_display_scan first
-- and re-run this file, or manually execute:
--   ALTER TABLE conversation_event_display_scan
--     ADD COLUMN quiet_until DATETIME(3) NULL AFTER generation;
-- quiet_until: when the latest full scan added no rows, postpone the next background scan,
-- avoiding a full primary-key traversal from 0 every 2 seconds at the 3.56M scale.
CREATE TABLE IF NOT EXISTS conversation_event_display_scan (
  scan_key VARCHAR(32) NOT NULL,
  last_raw_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  high_water_raw_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  generation BIGINT NOT NULL DEFAULT 0,
  quiet_until DATETIME(3) NULL,
  gmt_modified DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (scan_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='Conversation display history discovery progress';
