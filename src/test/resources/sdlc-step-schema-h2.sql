-- H2 version of the sdlc_step table-creation statements, mirroring the columns and unique key uk_sdlc_order of docs/autowonder-schema.sql.
-- the workflow header keeps only the fields needed for dispatch step queries.
CREATE TABLE IF NOT EXISTS sdlc (
    id BIGINT PRIMARY KEY,
    tenant_id BIGINT NOT NULL,
    is_deleted TINYINT NOT NULL DEFAULT 0,
    stage_timing_enabled TINYINT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sdlc_step (
    id                   BIGINT       NOT NULL AUTO_INCREMENT,
    tenant_id            BIGINT       NOT NULL,
    sdlc_id              BIGINT       NOT NULL,
    step_order           INT          NOT NULL,
    name                 VARCHAR(128) NOT NULL,
    kind                 VARCHAR(32)  DEFAULT NULL,
    instruction_md       CLOB         DEFAULT NULL,
    checklist_json       CLOB         DEFAULT NULL,
    gate_policy_json     CLOB         DEFAULT NULL,
    required             TINYINT      NOT NULL DEFAULT 1,
    timeout_seconds      INT          DEFAULT NULL,
    retry_budget         INT          DEFAULT NULL,
    code                 VARCHAR(64)  DEFAULT NULL,
    handler_type         VARCHAR(16)  DEFAULT NULL,
    handler_role_ref     VARCHAR(64)  DEFAULT NULL,
    status_on_enter_code VARCHAR(64)  DEFAULT NULL,
    on_success           CLOB         DEFAULT NULL,
    on_fail              CLOB         DEFAULT NULL,
    gmt_create           TIMESTAMP    DEFAULT NULL,
    gmt_modified         TIMESTAMP    DEFAULT NULL,
    creator_id           BIGINT       DEFAULT NULL,
    modifier_id          BIGINT       DEFAULT NULL,
    is_deleted           TINYINT      NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    CONSTRAINT uk_sdlc_order UNIQUE (tenant_id, sdlc_id, step_order)
);

-- Same as production: auto-increment starts at 10000, so the -id sentinel and temporary negative reorder orders do not collide at small ids
ALTER TABLE sdlc_step ALTER COLUMN id RESTART WITH 10000;
