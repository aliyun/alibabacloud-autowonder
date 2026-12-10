package com.aliyun.autowonder.conversation;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Contract test for the V051 CREATE TABLE statements. The migration and autowonder-schema.sql must
 * stay consistent, otherwise a freshly initialized environment would get a different table structure
 * than an existing migrated one, and the Owner boundary would break outright in one class of environments.
 */
class PlatformConversationSchemaContractTest {

    private static final String MIGRATION = "docs/migration/V062__platform_chief_conversation.sql";
    private static final String SCHEMA = "docs/autowonder-schema.sql";
    private static final List<String> NEW_TABLES = List.of(
            "conversation_share",
            "conversation_turn_artifact",
            "conversation_action_plan",
            "conversation_action_step");

    @Test
    void senderMigrationIsNullableAndDoesNotInventHistoricalActors() throws Exception {
        String migration = read("docs/migration/V099__conversation_turn_submitted_user.sql");
        assertTrue(migration.contains("ALTER TABLE `agent_conversation_turn`"));
        assertTrue(migration.contains("`submitted_user_id` BIGINT NULL"));
        org.junit.jupiter.api.Assertions.assertFalse(migration.toUpperCase().contains("UPDATE "));
        assertTrue(tableDefinition(read(SCHEMA), "agent_conversation_turn")
                .contains("`submitted_user_id` BIGINT NULL"));
    }

    private String read(String relative) throws Exception {
        return Files.readString(Path.of(relative), StandardCharsets.UTF_8);
    }

    private String tableDefinition(String sql, String table) {
        Pattern pattern = Pattern.compile(
                "(?is)CREATE TABLE IF NOT EXISTS `" + Pattern.quote(table) + "`\\s*\\(.*?\\)"
                        + "\\s*ENGINE=InnoDB.*?;");
        Matcher matcher = pattern.matcher(sql);
        assertTrue(matcher.find(), "schema must declare " + table);
        return matcher.group();
    }

    private String normalize(String sql) {
        return sql.replaceAll("\\s+", " ");
    }

    /** All new columns must be nullable, otherwise existing DINGTALK / WORKITEM_CLARIFICATION rows would be corrupted during migration. */
    @Test
    void migrationAddsNullablePlatformColumnsToAgentConversation() throws Exception {
        String migration = normalize(read(MIGRATION));
        assertTrue(migration.contains("ALTER TABLE `agent_conversation`"),
                "platform fields are added incrementally to the existing table via ALTER, not a new shadow table");
        assertTrue(migration.contains(
                        "`owner_user_id` BIGINT NULL COMMENT 'PLATFORM_ASSISTANT immutable owner' AFTER `tenant_id`"),
                "the Owner is immutable once written; nullable for compatibility with legacy channels");
        assertTrue(migration.contains("`title` VARCHAR(255) NULL AFTER `channel_conversation_id`"),
                "the title is nullable; a failed auto title must not block conversation creation");
        assertTrue(migration.contains("`title_source` VARCHAR(16) NULL COMMENT 'AUTO/USER' AFTER `title`"),
                "auto titles and manual user renames must be distinguished, otherwise a rename would be overwritten by the next auto title");
        assertTrue(migration.contains("`archived_at` DATETIME NULL AFTER `last_turn_at`"), "archiving uses a timestamp rather than a boolean, for time-based cleanup");
        assertTrue(migration.contains("`deleted_at` DATETIME NULL AFTER `archived_at`"), "deletion must be soft; the server remains the single source of truth for history");
        assertTrue(migration.contains(
                        "ADD KEY `idx_platform_owner_list` (`tenant_id`, `channel`, `owner_user_id`, `deleted_at`, `last_turn_at`, `id`)"),
                "the sidebar list sorts by Owner + soft delete + most recent turn; without the index it would full-scan");
    }

    /** Column order in the schema must match the migration's AFTER order, for line-by-line comparison. */
    @Test
    void schemaFileKeepsAgentConversationColumnsInMigrationOrder() throws Exception {
        String definition = normalize(tableDefinition(read(SCHEMA), "agent_conversation"));
        List<String> columns = List.of("`tenant_id`", "`owner_user_id`", "`agent_id`", "`channel`",
                "`channel_conversation_id`", "`title`", "`title_source`", "`cli_session_ref`",
                "`last_turn_at`", "`archived_at`", "`deleted_at`", "`gmt_create`");
        int previous = -1;
        for (String column : columns) {
            int index = definition.indexOf(column);
            assertTrue(index > previous, column + " must appear in agent_conversation in V051's AFTER order");
            previous = index;
        }
        assertTrue(definition.contains("KEY `idx_platform_owner_list`"), "the index must also be synced into the full schema");
        assertTrue(definition.contains("'DINGTALK / WORKITEM_CLARIFICATION / PLATFORM_ASSISTANT etc.'"),
                "the channel comment must declare the new channel so newcomers do not assume only DingTalk and work item clarification exist");
    }

    @Test
    void migrationCreatesShareTableWithSingleRowPerGrantee() throws Exception {
        String definition = normalize(tableDefinition(read(MIGRATION), "conversation_share"));
        assertTrue(definition.contains("`permission` VARCHAR(16) NOT NULL DEFAULT 'READ'"),
                "this phase has read-only sharing only; grantees cannot continue the chat");
        assertTrue(definition.contains("`created_by` BIGINT NOT NULL"), "revocation must be checkable so only the Owner can revoke");
        assertTrue(definition.contains(
                        "UNIQUE KEY `uk_conversation_grantee` (`tenant_id`, `conversation_id`, `grantee_user_id`)"),
                "repeated shares must land on the same row, otherwise one revoke would remove only one of them");
        assertTrue(definition.contains("KEY `idx_grantee_active` (`tenant_id`, `grantee_user_id`, `revoked_at`, `conversation_id`)"),
                "the 'shared with me' list queries by grantee and needs an index");
    }

    @Test
    void migrationCreatesTurnArtifactTableWithFrozenManifest() throws Exception {
        String definition = normalize(tableDefinition(read(MIGRATION), "conversation_turn_artifact"));
        assertTrue(definition.contains("`direction` VARCHAR(8) NOT NULL"), "INPUT / OUTPUT must be explicit, never inferred");
        assertTrue(definition.contains("`reference_mode` VARCHAR(16) NOT NULL"),
                "UPLOAD / SELECTED / MENTION / GENERATED decide the user-facing message on failure");
        assertTrue(definition.contains("`manifest_json` MEDIUMTEXT NOT NULL"),
                "the manifest freezes at Turn creation; later updates of same-named files must not rewrite it retroactively");
        assertTrue(definition.contains("UNIQUE KEY `uk_turn_artifact_direction` (`turn_id`, `artifact_id`, `direction`)"),
                "event redelivery must not attach the same file twice in the same direction");
    }

    @Test
    void migrationCreatesActionPlanTableWithFrozenPayload() throws Exception {
        String definition = normalize(tableDefinition(read(MIGRATION), "conversation_action_plan"));
        assertTrue(definition.contains("`owner_user_id` BIGINT NOT NULL"), "only this person may confirm; cross-Owner confirmation must fail");
        assertTrue(definition.contains("`canonical_payload_json` MEDIUMTEXT NOT NULL"), "parameters are frozen and cannot change afterwards");
        assertTrue(definition.contains("`payload_sha256` CHAR(64) NOT NULL"), "confirmation must return the same hash, preventing tampering");
        assertTrue(definition.contains("`expires_at` DATETIME NOT NULL"), "TTL expiry means EXPIRED and no confirmation");
        assertTrue(definition.contains("`consumed_at` DATETIME NULL"), "atomic consumption marker; non-null means it cannot execute again");
        assertTrue(definition.contains("UNIQUE KEY `uk_plan_hash` (`tenant_id`, `conversation_id`, `payload_sha256`)"),
                "repeated proposals within one conversation must converge to the same plan, so the user does not see two identical confirmation cards");
        assertTrue(definition.contains("KEY `idx_plan_expiry` (`status`, `expires_at`, `id`)"), "the expiry scan needs an index");
    }

    @Test
    void migrationCreatesActionStepTableWithUniqueStepNo() throws Exception {
        String definition = normalize(tableDefinition(read(MIGRATION), "conversation_action_step"));
        assertTrue(definition.contains("`tool_name` VARCHAR(128) NOT NULL"), "the tool name is frozen; no substitution at execution time");
        assertTrue(definition.contains("`arguments_sha256` CHAR(64) NOT NULL"), "per-step arguments must also be verifiable");
        assertTrue(definition.contains("`idempotent` TINYINT NOT NULL DEFAULT 0"), "only failed steps marked idempotent may be retried");
        assertTrue(definition.contains("UNIQUE KEY `uk_plan_step` (`plan_id`, `step_no`)"),
                "step numbers are unique so retries and partial-failure recovery cannot insert duplicate steps");
        assertTrue(definition.contains("`result_summary_json` MEDIUMTEXT NULL"), "result summaries are redacted, with no content or secrets");
    }

    /** The four new tables must match verbatim across both SQL files; AUTO_INCREMENT=10000 is the repository-wide convention. */
    @Test
    void schemaFileStaysInSyncWithMigration() throws Exception {
        String migration = read(MIGRATION);
        String schema = read(SCHEMA);
        for (String table : NEW_TABLES) {
            assertEquals(tableDefinition(migration, table), tableDefinition(schema, table),
                    "the CREATE TABLE statement for " + table + " in autowonder-schema.sql must match the migration verbatim");
            assertTrue(normalize(tableDefinition(migration, table)).contains("AUTO_INCREMENT=10000"),
                    table + " auto-increment must start at 10000 so small IDs are not confused with business numbers");
        }
    }
}
