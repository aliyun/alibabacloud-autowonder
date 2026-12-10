-- Audit trail for work item execution control: dispatch_recovery gains a pointer to the current/last control event.
-- The control event itself is stored in workitem_event.detail_json; the pointer only links asynchronous confirmations to the
-- immutable control intent in effect at that time; it does not store a rewritable requester and does not change the existing semantics of dispatch.modifier_id.
-- Execution order: apply this migration first, then release the new code that reads/writes control_event_id.
-- Idempotency: the ALTER is one-time DDL; probe whether the column already exists before re-running.

ALTER TABLE dispatch_recovery
  ADD COLUMN control_event_id BIGINT NOT NULL DEFAULT 0
  COMMENT 'workitem_event.id of the current/last execution control intent';
