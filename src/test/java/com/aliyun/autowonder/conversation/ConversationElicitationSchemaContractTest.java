package com.aliyun.autowonder.conversation;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Contract test for the CREATE TABLE statements. The migration and autowonder-schema.sql must stay
 * consistent, otherwise a freshly initialized environment would get a different table structure than
 * an existing environment migrated in place.
 */
class ConversationElicitationSchemaContractTest {

    private static final String MIGRATION = "docs/migration/V049__conversation_elicitation.sql";
    private static final String SCHEMA = "docs/autowonder-schema.sql";
    private static final String TABLE = "agent_conversation_elicitation";

    private String read(String relative) throws Exception {
        return Files.readString(Path.of(relative), StandardCharsets.UTF_8);
    }

    @Test
    void migrationCreatesElicitationTableWithIdempotencyKey() throws Exception {
        String definition = normalize(tableDefinition(read(MIGRATION)));
        assertTrue(definition.contains("CREATE TABLE IF NOT EXISTS `" + TABLE + "`"),
                "the migration must create the " + TABLE + " table");
        assertTrue(definition.contains(
                        "UNIQUE KEY `uk_conv_request` (`tenant_id`, `conversation_id`, `request_id`)"),
                "the requestId unique key is the basis of event-redelivery idempotency");
        assertTrue(definition.contains("`schema_json` MEDIUMTEXT"),
                "requestedSchema is stored verbatim with uncontrolled length");
        assertTrue(definition.contains("`answer_json` MEDIUMTEXT"),
                "the answer is likewise arbitrary JSON with uncontrolled length");
        assertTrue(definition.contains("`status` VARCHAR(16)"),
                "status must hold PENDING/ANSWERED/DECLINED/EXPIRED/CANCELED");
        assertTrue(definition.contains("`request_id` VARCHAR(64) NOT NULL"),
                "requestId is executor-generated 32-character hex; 64 is enough with headroom");
        assertTrue(definition.contains("`turn_id` BIGINT NOT NULL"),
                "cards must belong to a specific turn; the reply frame carries turnId for executor-side correlation");
        assertTrue(definition.contains("KEY `idx_turn` (`tenant_id`, `turn_id`)"),
                "cancellation linkage queries pending cards by turn and needs an index");
        assertTrue(definition.contains("KEY `idx_pending_expiry` (`status`, `gmt_create`)"),
                "the expiry scan needs an index, otherwise the scheduled task would full-scan the table");
        assertTrue(definition.contains("AUTO_INCREMENT=10000"),
                "repository-wide convention: auto-increment starts at 10000 so small IDs are not confused with business numbers");
    }

    @Test
    void schemaFileStaysInSyncWithMigration() throws Exception {
        String current = tableDefinition(read(SCHEMA));
        String addition = read("docs/migration/V098__conversation_answer_delivery.sql");
        for (String column : java.util.List.of("answer_protocol_version", "dispatch_attempt", "executor_id",
                "answer_id", "delivery_status", "delivery_deadline", "next_delivery_at")) {
            assertTrue(addition.contains("ADD COLUMN `" + column + "`"));
            assertTrue(current.contains("`" + column + "`"));
            current = current.replaceAll("(?m)^  `" + column + "`[^\\n]*\\n", "");
        }
        assertTrue(addition.contains("ADD KEY `idx_answer_delivery_due`"));
        current = current.replace(",\n  KEY `idx_answer_delivery_due` (`delivery_status`, `next_delivery_at`, `id`)", "");
        current = current.replace(",\n  KEY `idx_answer_conversation_recent` (`tenant_id`, `conversation_id`, `id`)", "");
        assertEquals(tableDefinition(read(MIGRATION)), current,
                "the CREATE TABLE statement in autowonder-schema.sql must match the migration verbatim");
    }

    private String tableDefinition(String sql) {
        Pattern pattern = Pattern.compile(
                "(?is)CREATE TABLE IF NOT EXISTS `" + Pattern.quote(TABLE) + "`\\s*\\(.*?\\)"
                        + "\\s*ENGINE=InnoDB.*?;");
        Matcher matcher = pattern.matcher(sql);
        assertTrue(matcher.find(), "schema must declare " + TABLE);
        return matcher.group();
    }

    private String normalize(String sql) {
        return sql.replaceAll("\\s+", " ");
    }
}
