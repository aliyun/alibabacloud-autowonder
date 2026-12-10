-- V061: Supporting index for "commented by me" participation queries (work item #55705)
-- The list determines "the user has successfully submitted a work item comment" by (tenant_id, author_type, author_ref, workitem_id),
-- and sorts/backfills by the user's most recent comment time on that work item. The composite index lets both the EXISTS check
-- and the MAX(gmt_create) fetch use the index, instead of scanning workitem_comment row by row per work item.
-- Deliberately excludes source_type: the legacy dialect's workitem_comment has no such column (source_type was introduced by V037);
-- an index without source_type can be created and reused under both dialects; the source-aware query's
-- source_type='WORKITEM' only does residual filtering over the few rows of the same author, at negligible cost.
CREATE INDEX idx_comment_author_time
  ON workitem_comment (tenant_id, author_type, author_ref, workitem_id, gmt_create);
