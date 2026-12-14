-- H2 version of the agent / agent_version CREATE TABLE statements, mirroring the relevant columns of docs/autowonder-schema.sql,
-- used only for the real-query regression test of "currently effective version references" in AgentVersionDao.listAgentIdsBySdlcId.
-- BIGINT replaces BIGINT UNSIGNED, TIMESTAMP replaces DATETIME(3), CLOB replaces MEDIUMTEXT/JSON.
-- ENGINE/CHARSET/COMMENT and inline KEY indexes (an H2 reserved word) are omitted, keeping primary keys and unique keys.
CREATE TABLE IF NOT EXISTS agent (
    id                 BIGINT       NOT NULL AUTO_INCREMENT,
    tenant_id          BIGINT       NOT NULL,
    name               VARCHAR(128) NOT NULL,
    avatar_url         VARCHAR(512) DEFAULT NULL,
    status             VARCHAR(20)  NOT NULL DEFAULT 'DRAFT',
    online_version_id  BIGINT       DEFAULT NULL,
    editing_version_id BIGINT       DEFAULT NULL,
    latest_version_no  INT          NOT NULL DEFAULT 0,
    gmt_create         TIMESTAMP    DEFAULT NULL,
    gmt_modified       TIMESTAMP    DEFAULT NULL,
    creator_id         BIGINT       DEFAULT NULL,
    modifier_id        BIGINT       DEFAULT NULL,
    is_deleted         TINYINT      NOT NULL DEFAULT 0,
    version            INT          NOT NULL DEFAULT 0,
    PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS agent_version (
    id                  BIGINT       NOT NULL AUTO_INCREMENT,
    tenant_id           BIGINT       NOT NULL,
    agent_id            BIGINT       NOT NULL,
    version_no          INT          NOT NULL,
    status              VARCHAR(20)  NOT NULL DEFAULT 'DRAFT',
    role_name           VARCHAR(128) DEFAULT NULL,
    role_code           VARCHAR(64)  DEFAULT NULL,
    business_background CLOB         DEFAULT NULL,
    responsibilities    CLOB         DEFAULT NULL,
    sdlc_id             BIGINT       DEFAULT NULL,
    identity_json       CLOB         DEFAULT NULL,
    submit_note         VARCHAR(512) DEFAULT NULL,
    reviewer_id         BIGINT       DEFAULT NULL,
    review_comment      VARCHAR(512) DEFAULT NULL,
    reviewed_at         TIMESTAMP    DEFAULT NULL,
    gmt_create          TIMESTAMP    DEFAULT NULL,
    gmt_modified        TIMESTAMP    DEFAULT NULL,
    creator_id          BIGINT       DEFAULT NULL,
    modifier_id         BIGINT       DEFAULT NULL,
    is_deleted          TINYINT      NOT NULL DEFAULT 0,
    version             INT          NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    CONSTRAINT uk_agent_ver UNIQUE (agent_id, version_no)
);

-- Same as production: auto-increment starts at 10000 (tests always specify ids explicitly, this only aligns with the production sequence).
ALTER TABLE agent ALTER COLUMN id RESTART WITH 10000;
ALTER TABLE agent_version ALTER COLUMN id RESTART WITH 10000;
