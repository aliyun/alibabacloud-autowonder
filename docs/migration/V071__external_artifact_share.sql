-- External read-only sharing: SDLC/agents or admins can mark work item artifacts as externally readable;
-- external collaborators (e.g. readers of Aone work item comments) get login-free read-only access via a workitem-level share token.
ALTER TABLE `workitem`
    ADD COLUMN `external_share_token` VARCHAR(64) DEFAULT NULL
        COMMENT 'External read-only share token (globally unique, generated when an artifact is first exposed; invalidated after the work item is soft-deleted)' AFTER `tags`,
    ADD UNIQUE KEY `uk_workitem_external_share_token` (`external_share_token`);

ALTER TABLE `artifact`
    ADD COLUMN `external_exposed` TINYINT NOT NULL DEFAULT 0
        COMMENT 'Whether externally exposed (decided by SDLC/agents via the MCP expose tool; conclusion-type artifacts only)' AFTER `meta_json`,
    ADD COLUMN `external_share_ref` VARCHAR(512) DEFAULT NULL
        COMMENT 'External share snapshot ref (content version frozen at first exposure; re-uploads under the same key only update the live oss_ref and do not affect this snapshot)' AFTER `external_exposed`,
    ADD KEY `idx_artifact_exposed` (`tenant_id`, `workitem_id`, `external_exposed`);
