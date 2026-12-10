-- Platform agent (Chief of Staff): add a kind column to agent to distinguish standard agents from platform agents
ALTER TABLE `agent`
  ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'STANDARD' COMMENT 'STANDARD=standard agent / PLATFORM=platform agent',
  ADD KEY `idx_tenant_kind` (`tenant_id`, `kind`);
