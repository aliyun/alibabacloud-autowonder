-- H2 version of the agent CREATE TABLE statement, mirroring docs/autowonder-schema.sql (including the kind column from V055__agent_kind_platform.sql),
-- used for the real NOT NULL constraint regression test of agent.kind initialization during template creation.
-- BIGINT replaces BIGINT UNSIGNED, TIMESTAMP replaces DATETIME(3), ENGINE/CHARSET/COMMENT are omitted, keeping primary keys and constraints.
CREATE TABLE IF NOT EXISTS agent (
    id                 BIGINT       NOT NULL AUTO_INCREMENT,
    tenant_id          BIGINT       NOT NULL,
    name               VARCHAR(128) NOT NULL,
    avatar_url         VARCHAR(512) DEFAULT NULL,
    status             VARCHAR(20)  NOT NULL DEFAULT 'DRAFT',
    kind               VARCHAR(20)  NOT NULL DEFAULT 'STANDARD',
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
