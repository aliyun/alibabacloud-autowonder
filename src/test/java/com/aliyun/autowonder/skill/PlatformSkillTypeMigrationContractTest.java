package com.aliyun.autowonder.skill;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Migration contract for normalizing legacy CODEX_SKILL: the unique key uk_type_name does not include is_deleted,
 * so the migration must resolve same-name conflicts before changing types, and must never delete or overwrite customer data.
 */
class PlatformSkillTypeMigrationContractTest {

    private static final Path MIGRATION = Path.of("docs/migration/V118__normalize_platform_skill_type.sql");

    private static String read() throws IOException {
        return Files.readString(MIGRATION, StandardCharsets.UTF_8);
    }

    private static List<String> statements(String sql) {
        List<String> result = new ArrayList<>();
        for (String raw : sql.split(";")) {
            StringBuilder builder = new StringBuilder();
            for (String line : raw.split("\n")) {
                if (!line.trim().startsWith("--")) {
                    builder.append(line).append('\n');
                }
            }
            String statement = builder.toString().trim();
            if (!statement.isEmpty()) {
                result.add(statement);
            }
        }
        return result;
    }

    @Test
    void migrationNormalizesLegacyTypeWithoutDeletingCustomerRows() throws IOException {
        String sql = read();

        assertFalse(sql.contains("DELETE FROM"), "Legacy data must not be deleted");
        assertFalse(sql.contains("TRUNCATE"), "Legacy data must not be truncated");
        assertFalse(sql.contains("DROP TABLE"), "The migration must not drop tables");
        assertFalse(sql.contains("install_spec"), "installSpec is an executor protocol field; the migration must not rewrite it");
        assertTrue(sql.contains("legacy.type = 'SKILL'"), "CODEX_SKILL must be normalized to SKILL");
    }

    @Test
    void conflictResolutionRunsBeforeTypeNormalization() throws IOException {
        String sql = read();
        int rename = sql.indexOf("' (legacy-'");
        int normalize = sql.indexOf("UPDATE /*+");

        assertTrue(rename > 0, "Same-name SKILL conflicts must be preserved via explicit renaming");
        assertTrue(normalize > rename, "Resolve unique-key conflicts first, then normalize types");
        assertTrue(sql.contains("128 - CHAR_LENGTH(CONCAT(' (legacy-', id, ')'))"),
                "Renaming must truncate precisely by the actual suffix length so the result fits VARCHAR(128)");
        assertTrue(sql.contains("'#deleted-'"), "Soft-deleted rows tombstone their names per the V044 convention to release unique-key slots");
    }

    @Test
    void releaseOrderGuidanceMatchesReadCompatCode() throws IOException {
        String sql = read();

        assertTrue(sql.contains("rerun once all old writers are upgraded"),
                "With same-window ordering, the migration must be required to rerun after the new code is released");
    }

    @Test
    void renameAndNormalizationAreOneAtomicUpdateScopedToLegacyType() throws IOException {
        List<String> statements = statements(read());

        assertEquals(1, statements.size(), "Renaming and type normalization must be committed together");
        assertTrue(statements.get(0).endsWith("WHERE legacy.type = 'CODEX_SKILL'"),
                "Re-execution only processes records not yet normalized");
    }
}
