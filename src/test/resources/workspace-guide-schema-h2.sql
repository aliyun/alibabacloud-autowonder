-- H2 version of the workspace guide progress table, mirroring the columns and unique keys of
-- docs/migration/V108__workspace_guide_progress.sql (uk_workspace_guide / idx_workspace_guide_user).
-- BIGINT replaces BIGINT UNSIGNED, TIMESTAMP replaces DATETIME(3), ENGINE/CHARSET/COMMENT are omitted, DAO-layer regression tests only.
CREATE TABLE IF NOT EXISTS workspace_guide_progress (
    id                BIGINT       NOT NULL AUTO_INCREMENT,
    workspace_id      BIGINT       NOT NULL,
    user_id           BIGINT       NOT NULL,
    status            VARCHAR(16)  NOT NULL DEFAULT 'PENDING',
    stage             TINYINT      NOT NULL DEFAULT 1,
    substep           TINYINT      NOT NULL DEFAULT 0,
    conversation_id   BIGINT       DEFAULT NULL,
    client_message_id VARCHAR(64)  DEFAULT NULL,
    version           INT          NOT NULL DEFAULT 0,
    gmt_create        TIMESTAMP    DEFAULT NULL,
    gmt_modified      TIMESTAMP    DEFAULT NULL,
    creator_id        BIGINT       DEFAULT NULL,
    modifier_id       BIGINT       DEFAULT NULL,
    PRIMARY KEY (id),
    CONSTRAINT uk_workspace_guide UNIQUE (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_guide_user ON workspace_guide_progress (user_id);
