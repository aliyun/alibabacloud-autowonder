-- Workspace member functional-domain restrictions (the minimal form of fine-grained permissions).
--
-- Background: the three access levels (READ_ONLY/READ_WRITE/ADMIN) are globally progressive and cannot express
-- requirements like "allow reading/writing work items but forbid modifying SDLC workflows", i.e. revoking capabilities per functional domain.
--
-- This migration adds a forbidden_domains JSON column to org_member holding the disabled functional domains
-- (an array of WorkspaceDomain enum names, e.g. ["SDLC","EXECUTOR"]). The semantics mirror Cedar's
-- forbid overriding permit: a member first gains capabilities from the access level, then has them revoked domain by domain via this column.
-- NULL means no restrictions (legacy rows need no backfill).
--
-- Lockout protection: the owner cannot be modified (WORKSPACE_OWNER_MUTATION_PROTECTED), and platform admins
-- do not go through member-row authorization; these two existing paths guarantee the member management entry is always recoverable, so no extra guard is needed.
--
-- Fresh installs do not need this migration: docs/autowonder-schema.sql already includes the column.
ALTER TABLE `org_member`
    ADD COLUMN `forbidden_domains` JSON NULL COMMENT 'Disabled functional domains (array of WorkspaceDomain enum names); NULL means no restrictions'
    AFTER `identity_tags`;
