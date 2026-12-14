-- Conversation-level AI token usage details (all conversation channels). Purely additive:
-- 1) the runtime reports each turn's token/credits consumption at the end of the turn, unique by (tenant_id, conversation_id, turn_id);
--    repeated reports (ACK redelivery) only update the same row;
-- 2) workitem_id has a value only when the conversation's biz_ref_type = 'WORKITEM' (work item requirement clarification); conversations from other channels
--    only feed insights statistics and do not appear in work item details;
-- 3) channel records the conversation channel verbatim (WORKITEM_CLARIFICATION / PLATFORM_ASSISTANT / DINGTALK / ...);
--    insights aggregate sources by channel, and unrecognized channels fall into OTHER_CONVERSATION;
-- 4) credits may be NULL: token usage is still kept when the provider returns no billing information.
CREATE TABLE IF NOT EXISTS `agent_conversation_usage` (
  `id`                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tenant_id`          BIGINT UNSIGNED NOT NULL,
  `workitem_id`        BIGINT UNSIGNED DEFAULT NULL COMMENT 'Only set for conversations with biz_ref_type=WORKITEM',
  `conversation_id`    BIGINT UNSIGNED NOT NULL,
  `turn_id`            BIGINT UNSIGNED NOT NULL,
  `agent_id`           BIGINT UNSIGNED DEFAULT NULL,
  `executor_id`        BIGINT UNSIGNED DEFAULT NULL,
  `channel`            VARCHAR(64)     NOT NULL DEFAULT '' COMMENT 'PLATFORM_ASSISTANT / WORKITEM_CLARIFICATION / ...',
  `provider`           VARCHAR(64)     NOT NULL DEFAULT '',
  `model`              VARCHAR(128)    NOT NULL DEFAULT '',
  `input_tokens`       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `output_tokens`      BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_read_tokens`  BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `cache_write_tokens` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `reasoning_tokens`   BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `credits`            DECIMAL(12,4)   DEFAULT NULL,
  `usage_at`           DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_create`         DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `gmt_modified`       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_conversation_turn` (`tenant_id`, `conversation_id`, `turn_id`),
  KEY `idx_usage_at` (`tenant_id`, `usage_at`),
  KEY `idx_agent_usage_at` (`tenant_id`, `agent_id`, `usage_at`),
  KEY `idx_workitem` (`tenant_id`, `workitem_id`, `channel`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Conversation-level AI token usage details (all conversation channels)';
