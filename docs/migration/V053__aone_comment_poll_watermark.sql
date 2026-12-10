-- Apply before deploying the modified-time comment poller.
-- NULL performs an initial scan from today's midnight (Asia/Shanghai), with overlap.
ALTER TABLE `external_project_binding`
  ADD COLUMN `comment_poll_watermark` DATETIME(3) DEFAULT NULL
    COMMENT 'Upper bound of modified time fully scanned by the independent comment pipeline' AFTER `reconcile_cursor`;
