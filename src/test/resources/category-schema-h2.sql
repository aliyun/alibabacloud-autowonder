-- H2 version of the category table-creation statements, mirroring the columns and unique keys of docs/migration/V068__skill_category.sql
-- (uk_tenant_parent_name / uk_tenant_asset), used only for DAO-layer regression tests.
CREATE TABLE IF NOT EXISTS asset_category (
    id           BIGINT        NOT NULL AUTO_INCREMENT,
    tenant_id    BIGINT        NOT NULL,
    parent_id    BIGINT        DEFAULT NULL,
    name         VARCHAR(128)  NOT NULL,
    description  VARCHAR(2048) DEFAULT NULL,
    gmt_create   TIMESTAMP     DEFAULT NULL,
    gmt_modified TIMESTAMP     DEFAULT NULL,
    creator_id   BIGINT        DEFAULT NULL,
    modifier_id  BIGINT        DEFAULT NULL,
    is_deleted   TINYINT       NOT NULL DEFAULT 0,
    version      INT           NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    CONSTRAINT uk_tenant_parent_name UNIQUE (tenant_id, parent_id, name)
);

-- Same as production: auto-increment starts at 10000
ALTER TABLE asset_category ALTER COLUMN id RESTART WITH 10000;

CREATE TABLE IF NOT EXISTS asset_category_ref (
    id           BIGINT       NOT NULL AUTO_INCREMENT,
    tenant_id    BIGINT       NOT NULL,
    asset_type   VARCHAR(32)  NOT NULL DEFAULT 'SKILL',
    asset_id     BIGINT       NOT NULL,
    category_id  BIGINT       NOT NULL,
    gmt_create   TIMESTAMP    DEFAULT NULL,
    gmt_modified TIMESTAMP    DEFAULT NULL,
    creator_id   BIGINT       DEFAULT NULL,
    modifier_id  BIGINT       DEFAULT NULL,
    is_deleted   TINYINT      NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    CONSTRAINT uk_tenant_asset UNIQUE (tenant_id, asset_type, asset_id)
);

ALTER TABLE asset_category_ref ALTER COLUMN id RESTART WITH 20000;
