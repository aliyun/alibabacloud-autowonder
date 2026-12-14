package com.aliyun.autowonder.memory.store;

import org.junit.jupiter.api.Test;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

class MemoryTopicFormatTest {
    @Test void targetLinkInAnotherEntriesHookDoesNotIdentifyThatEntry() {
        String other = "- [Other](other.md) — compare [Target](target.md)\n";
        String index = other + "- [Target](target.md) — own hook\n";
        assertTrue(MemoryIndexPolicy.validateIndex(index, path -> true).isEmpty());
        assertEquals(other, MemoryTopicFormat.removeIndex(index, "target.md"));
        assertEquals(other + "- [Changed](target.md) — new hook\n",
                MemoryTopicFormat.upsertIndex(index, "target.md", "Changed", "new hook"));
    }

    @Test void unsafeTitleCannotBreakIndexAndLongHookKeepsLink() {
        String index = MemoryTopicFormat.upsertIndex("", "manual_1.md", "Release [convention]\nnext line",
                "Reference when syncing".repeat(100));
        assertEquals(1, index.lines().count());
        assertTrue(index.contains("](manual_1.md)"));
        assertTrue(MemoryIndexPolicy.validateIndex(index, p -> p.equals("manual_1.md")).isEmpty());
    }

    @Test void preservesBodyWhitespaceAndUnknownMetadataOnEdit() {
        String body = "  Leading spaces\nBody\n\n";
        String original = "---\ntype: reference\nsource_memory_id: 41\ntitle: Old title\n---\n" + body;
        String edited = MemoryTopicFormat.render("legacy_41", "feedback", "New title", "When syncing",
                body, MemoryTopicFormat.parse(original).metadata());
        assertTrue(edited.endsWith("\n---\n" + body));
        assertEquals(41, MemoryTopicFormat.parse(edited).metadata().get("source_memory_id"));
        assertEquals(body, MemoryTopicFormat.parse(edited).body());
        MemoryDocumentValidator.requireCanonicalTopic("legacy_41.md", edited);
    }

    @Test void upsertAndRemoveOnlyChangeTargetEntry() {
        String before = "- [Other](other.md) — Kept description\n- [Old](legacy_1.md) — old\n";
        String updated = MemoryTopicFormat.upsertIndex(before, "legacy_1.md", "New title", "New purpose");
        assertEquals("- [Other](other.md) — Kept description\n- [New title](legacy_1.md) — New purpose\n", updated);
        assertEquals("- [Other](other.md) — Kept description\n", MemoryTopicFormat.removeIndex(updated, "legacy_1.md"));
    }

    @Test void parsesOnlyFrontmatterNotBodyFields() {
        var parsed = MemoryTopicFormat.parse("---\ntype: project\ntitle: Correct\n---\nTitle\ntitle: Wrong\n");
        assertEquals("Correct", parsed.metadata().get("title"));
        assertEquals("Title\ntitle: Wrong\n", parsed.body());
    }

    @Test void yamlSpecialCharactersRemainLiteral() {
        String value = "Title: \"quoted\" # note";
        String content = MemoryTopicFormat.render("manual_1", "user", value, "When I say yes: no", "Body", Map.of());
        assertEquals(value, MemoryTopicFormat.parse(content).metadata().get("title"));
    }
}
