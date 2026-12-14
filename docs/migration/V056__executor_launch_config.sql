-- Server-side persistence of executor launch config (model / reasoningEffort / contextWindow / memoryMode)
-- launch_config: JSON, all fields optional, NULL when unset; the "Launch command" dialog on the page and MCP build_executor_launch_command share the same config
-- config_version: optimistic-lock version of the launch config, +1 on every update; concurrent updates fail validation and return a conflict
ALTER TABLE `executor`
  ADD COLUMN `launch_config` JSON NULL COMMENT 'Launch config JSON: {model, reasoningEffort, contextWindow, memoryMode}' AFTER `client_kind`,
  ADD COLUMN `config_version` INT NOT NULL DEFAULT 1 COMMENT 'Optimistic-lock version of the launch config' AFTER `launch_config`;
