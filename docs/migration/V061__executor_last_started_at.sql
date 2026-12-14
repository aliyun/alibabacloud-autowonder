ALTER TABLE executor ADD COLUMN last_started_at DATETIME(3) NULL COMMENT 'Client process start time' AFTER last_heartbeat;
