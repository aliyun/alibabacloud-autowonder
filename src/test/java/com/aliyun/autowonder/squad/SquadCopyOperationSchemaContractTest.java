package com.aliyun.autowonder.squad;

import com.aliyun.autowonder.tenant.TenantTables;
import org.junit.jupiter.api.Test;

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
 * The migration script, full schema, and tenant-rewriting whitelist for squad_copy_operation must always stay aligned:
 * copy requests are inherently cross-workspace (initiated in the source workspace, backfilled in the target workspace).
 * If TenantInterceptor appends a single-workspace condition, replay and compensation queries would fail at runtime
 * with unknown columns or missing records.
 */
class SquadCopyOperationSchemaContractTest {

    private static final Path MIGRATION = Path.of("docs/migration/V086__squad_copy_operation.sql");
    private static final Path SCHEMA = Path.of("docs/autowonder-schema.sql");

    @Test
    void migrationAndFullSchemaCarryTheSameTable() throws Exception {
        assertTrue(Files.exists(MIGRATION), "missing migration " + MIGRATION);
        Set<String> migrationColumns = columnsOf(tableDefinition(Files.readString(MIGRATION)));
        Set<String> schemaColumns = columnsOf(tableDefinition(Files.readString(SCHEMA)));

        assertEquals(migrationColumns, schemaColumns,
                "operations creates tables from the migration while troubleshooting reads the full schema; mismatched columns would directly misjudge the live structure");
        assertEquals(Set.of("id", "source_workspace_id", "source_squad_id", "user_id", "request_id",
                "target_workspace_id", "request_fingerprint", "source_snapshot_ref", "status",
                "target_squad_id", "error_code", "error_message", "resource_cleanup_json",
                "gmt_create", "gmt_modified"), schemaColumns);
    }

    @Test
    void uniqueKeyStopsDuplicateRequestTargetPairs() throws Exception {
        String expected = "UNIQUE KEY uk_squad_copy_request "
                + "(source_workspace_id, user_id, request_id, target_workspace_id)";

        assertTrue(tableDefinition(Files.readString(MIGRATION)).contains(expected),
                "duplicate (user, source workspace, request id, target workspace) must be blocked by the unique key, actual: "
                        + tableDefinition(Files.readString(MIGRATION)));
        assertTrue(tableDefinition(Files.readString(SCHEMA)).contains(expected),
                "the full schema must keep the same unique key");
    }

    @Test
    void requestIdentityIsCaseSensitive() throws Exception {
        // request_id is a client-generated identifier: the ascii_bin collation guarantees that ids differing only in case are different requests,
        // preventing a ci collation from treating "AbC" and "abc" as duplicates and masking each other's idempotent results.
        assertTrue(tableDefinition(Files.readString(MIGRATION))
                        .contains("COLLATE ascii_bin"),
                "request_id and digest columns must be case-sensitive");
        assertTrue(tableDefinition(Files.readString(SCHEMA))
                        .contains("COLLATE ascii_bin"),
                "request_id and digest columns must be case-sensitive");
    }

    @Test
    void tableStaysOutsideTenantRewriting() throws Exception {
        assertFalse(TenantTables.TABLES.contains("squad_copy_operation"),
                "copy records are queried across workspaces; including them in tenant rewriting would give replay and compensation statements a wrong single-workspace condition");
    }

    private static String tableDefinition(String sql) {
        Matcher matcher = Pattern.compile(
                "(?is)CREATE TABLE IF NOT EXISTS squad_copy_operation\\s*\\((.*?)\\)\\s*ENGINE=")
                .matcher(sql);
        assertTrue(matcher.find(), "missing canonical table squad_copy_operation");
        return matcher.group(1);
    }

    /** Takes only column definition lines: index lines start with PRIMARY / UNIQUE / KEY and never match a lowercase column name at line start. */
    private static Set<String> columnsOf(String tableDefinition) {
        Set<String> columns = new LinkedHashSet<>();
        Matcher matcher = Pattern.compile("(?m)^\\s*([a-z][a-z_0-9]*)\\s").matcher(tableDefinition);
        while (matcher.find()) {
            columns.add(matcher.group(1));
        }
        assertFalse(columns.isEmpty(), "no column parsed out of: " + tableDefinition);
        return columns;
    }
}
