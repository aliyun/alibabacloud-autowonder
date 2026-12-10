-- Work item clarification conversation attachments (Community V087). Purely additive:
-- 1) message attachments first land under the conversation with turn_id = NULL, bind to a turn on send, and cannot be deleted once bound;
-- 2) unbound attachments are cleaned up by a scheduled task after 24 hours; work item deletion cascades cleanup by workitem_id;
-- 3) previewable only marks bitmaps confirmed by server-side magic-number sniffing; inline preview does not trust the client-declared Content-Type;
-- 4) a non-NULL deleting_at means the deletion flow has claimed the row: claimed rows can no longer bind to turns; the row is deleted after the object is successfully deleted,
--    and on failure the claim is kept for orphan-cleanup retry, avoiding accidental deletion of concurrent sends or untrackable leftover objects.
CREATE TABLE IF NOT EXISTS `clarification_attachment` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `tenant_id` BIGINT NOT NULL,
  `workitem_id` BIGINT NOT NULL,
  `conversation_id` BIGINT NOT NULL,
  `turn_id` BIGINT NULL COMMENT 'NULL means uploaded but not sent',
  `uploader_user_id` BIGINT NOT NULL,
  `name` VARCHAR(256) NOT NULL,
  `content_type` VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
  `size_bytes` BIGINT NOT NULL,
  `oss_ref` VARCHAR(512) NOT NULL,
  `previewable` TINYINT NOT NULL DEFAULT 0 COMMENT '1 = bitmap confirmed by server-side sniffing, eligible for inline preview',
  `deleting_at` DATETIME(3) NULL COMMENT 'Non-NULL means deletion claimed; binding is forbidden; failed deletions are retried by the cleanup task',
  `gmt_create` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_clarification_attachment_oss_ref` (`oss_ref`),
  KEY `idx_clarification_attachment_turn` (`tenant_id`, `conversation_id`, `turn_id`),
  KEY `idx_clarification_attachment_orphan` (`turn_id`, `gmt_create`),
  KEY `idx_clarification_attachment_deleting` (`deleting_at`),
  KEY `idx_clarification_attachment_workitem` (`tenant_id`, `workitem_id`)
) ENGINE=InnoDB AUTO_INCREMENT=10000 DEFAULT CHARSET=utf8mb4 COMMENT='Work item clarification conversation attachments';
