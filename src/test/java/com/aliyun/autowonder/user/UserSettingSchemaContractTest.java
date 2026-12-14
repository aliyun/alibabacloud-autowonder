package com.aliyun.autowonder.user;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The user_setting DDL, the full schema and the mapper must always stay aligned.
 * Writing each of the three separately without cross-checking is a trap this codebase has already fallen into
 * (see V019__align_system_setting_columns.sql).
 */
class UserSettingSchemaContractTest {

    private static final Path MIGRATION = Path.of("docs/migration/V066__user_setting.sql");
    private static final Path SCHEMA = Path.of("docs/autowonder-schema.sql");
    private static final Path MAPPER = Path.of("src/main/resources/mapping/UserSettingDao.xml");

    @Test
    void migrationCreatesTheTableWithAUserScopedUniqueKey() throws Exception {
        assertTrue(Files.exists(MIGRATION), "missing migration " + MIGRATION);
        String table = tableDefinition(Files.readString(MIGRATION), "user_setting");

        assertTrue(table.contains("`user_id`"), "user_setting must be owned by a user");
        assertTrue(table.contains("`setting_key`"), "user_setting must be a generic key-value table");
        assertTrue(table.contains("`value_json`"), "user_setting must carry its value as JSON");
        assertTrue(table.contains("UNIQUE KEY `uk_user_setting` (`user_id`, `setting_key`)"),
                "AC-08 requires a unique index on user + key, got: " + table);
    }

    @Test
    void fullSchemaCarriesTheSameTable() throws Exception {
        String table = tableDefinition(Files.readString(SCHEMA), "user_setting");

        assertTrue(table.contains("UNIQUE KEY `uk_user_setting` (`user_id`, `setting_key`)"),
                "docs/autowonder-schema.sql must hold the full user_setting definition, got: " + table);
    }

    @Test
    void migrationAndFullSchemaAgreeOnEveryColumn() throws Exception {
        Set<String> migrationColumns = columnsOf(tableDefinition(Files.readString(MIGRATION), "user_setting"));
        Set<String> schemaColumns = columnsOf(tableDefinition(Files.readString(SCHEMA), "user_setting"));

        assertEquals(migrationColumns, schemaColumns,
                "operations creates tables from the migration while troubleshooting reads the full schema; mismatched columns would directly misjudge the production structure");
        assertEquals(Set.of("id", "user_id", "setting_key", "value_json",
                "gmt_create", "gmt_modified", "creator_id", "modifier_id", "is_deleted"), schemaColumns);
    }

    @Test
    void userSettingIsAGlobalTableWithoutWorkspaceScoping() throws Exception {
        // Preferences belong to the user: with tenant_id / workspace_id, the same user switching workspaces would
        // read back the default send method, directly violating FR-009 "effective across sessions". See the header
        // of docs/autowonder-schema.sql and the `user` table for the global-table convention.
        String migration = Files.readString(MIGRATION);
        String table = tableDefinition(Files.readString(SCHEMA), "user_setting");

        assertFalse(migration.contains("tenant_id"), "migration must not scope a user preference by tenant");
        assertFalse(migration.contains("workspace_id"), "migration must not scope a user preference by workspace");
        assertFalse(table.contains("tenant_id"), "schema must not scope a user preference by tenant");
        assertFalse(table.contains("workspace_id"), "schema must not scope a user preference by workspace");
    }

    @Test
    void mapperUsesActualUserSettingColumns() throws Exception {
        String mapper = Files.readString(MAPPER);

        assertTrue(mapper.contains("user_id"));
        assertTrue(mapper.contains("setting_key"));
        assertTrue(mapper.contains("value_json"));
        assertTrue(mapper.contains("INSERT INTO user_setting"));
        assertFalse(mapper.contains("#{key}"), "statement params must be named settingKey, not key");
        assertFalse(mapper.contains("#{group}"), "user_setting has no group column");
        assertFalse(mapper.contains("tenant_id"), "user_setting is a global table");
    }

    @Test
    void uniqueKeyLookupSeesSoftDeletedRowsSoUpsertCanReviveInsteadOfClashing() throws Exception {
        // uk_user_setting does not include is_deleted, so soft-deleted rows still occupy the unique-key slot. If
        // findByUk also filtered is_deleted, "delete preference → change the send method again" would take the
        // insert path and collide with the unique key, surfacing to the user as a 500.
        String findByUk = statement("findByUk", "select");

        assertTrue(findByUk.contains("user_id = #{userId}"), "findByUk must be scoped by user, got: " + findByUk);
        assertTrue(findByUk.contains("setting_key = #{settingKey}"), "got: " + findByUk);
        assertFalse(findByUk.contains("is_deleted"),
                "findByUk must not filter is_deleted, or a soft-deleted row becomes an unrevivable "
                        + "duplicate-key trap, got: " + findByUk);
    }

    @Test
    void publicReadsFilterSoftDeletedRows() throws Exception {
        assertTrue(statement("findLive", "select").contains("is_deleted = 0"),
                "findLive backs GET and must hide deleted preferences");
        assertTrue(statement("listByUser", "select").contains("is_deleted = 0"),
                "listByUser must hide deleted preferences");
    }

    @Test
    void updateRevivesTheRowItTouches() throws Exception {
        String update = statement("update", "update");

        assertTrue(update.contains("is_deleted = 0"),
                "update must clear the soft-delete flag so a revived row is readable again, got: " + update);
        assertTrue(update.contains("user_id = #{userId}"),
                "update must stay scoped to the owner, got: " + update);
    }

    @Test
    void softDeleteIsIdempotentAndOwnerScoped() throws Exception {
        String softDelete = statement("softDelete", "update");

        assertTrue(softDelete.contains("SET is_deleted = 1"), "got: " + softDelete);
        assertTrue(softDelete.contains("is_deleted = 0"),
                "the is_deleted = 0 guard makes a repeated delete write nothing, got: " + softDelete);
        assertTrue(softDelete.contains("user_id = #{userId}"),
                "softDelete must not be able to touch another user's row, got: " + softDelete);
    }

    private static String tableDefinition(String sql, String table) {
        Matcher matcher = Pattern.compile(
                "(?is)CREATE TABLE IF NOT EXISTS `" + table + "`\\s*\\((.*?)\\)\\s*ENGINE=")
                .matcher(sql);
        assertTrue(matcher.find(), "missing canonical table " + table);
        return matcher.group(1);
    }

    /** Takes only column-definition lines: index lines start with PRIMARY / UNIQUE / KEY and never match a leading backtick. */
    private static Set<String> columnsOf(String tableDefinition) {
        Set<String> columns = new LinkedHashSet<>();
        Matcher matcher = Pattern.compile("(?m)^\\s*`([a-z_0-9]+)`\\s").matcher(tableDefinition);
        while (matcher.find()) {
            columns.add(matcher.group(1));
        }
        assertFalse(columns.isEmpty(), "no column parsed out of: " + tableDefinition);
        return columns;
    }

    private static String statement(String id, String tag) throws IOException {
        String xml = new String(Files.readAllBytes(MAPPER), StandardCharsets.UTF_8);
        int start = xml.indexOf("id=\"" + id + "\"");
        assertTrue(start >= 0, "UserSettingDao.xml has no " + tag + " with id=" + id);
        int end = xml.indexOf("</" + tag + ">", start);
        assertTrue(end > start, "unterminated " + tag + " " + id);
        return xml.substring(start, end);
    }
}
