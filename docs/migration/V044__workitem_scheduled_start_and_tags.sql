-- Workitem scheduled execution (scheduled_start_at) and tags extension fields.
ALTER TABLE workitem
  ADD COLUMN scheduled_start_at DATETIME(3) NULL DEFAULT NULL COMMENT 'Planned execution time; NULL means execute immediately',
  ADD COLUMN tags JSON NULL DEFAULT NULL COMMENT 'Work item tag array';

-- MySQL has no partial index; composite index narrows the scanner's due-query scan.
CREATE INDEX idx_workitem_scheduled ON workitem (tenant_id, scheduled_start_at, assignee_type, sdlc_id);
