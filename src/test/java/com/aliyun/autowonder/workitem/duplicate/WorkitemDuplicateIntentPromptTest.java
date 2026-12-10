package com.aliyun.autowonder.workitem.duplicate;

import com.aliyun.autowonder.workitem.WorkitemDO;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class WorkitemDuplicateIntentPromptTest {

    @Test
    void promptCarriesTargetTitleAndEveryCandidateAsJson() {
        String prompt = WorkitemDuplicateIntentPrompt.build("New title",
                List.of(candidate(1L, "Title one"), candidate(2L, "Title two")));

        assertTrue(prompt.contains("\"New title\""));
        assertTrue(prompt.contains("{\"id\":1,\"title\":\"Title one\"}"));
        assertTrue(prompt.contains("{\"id\":2,\"title\":\"Title two\"}"));
        assertTrue(prompt.contains("\"matches\""));
        assertTrue(prompt.contains("calling any tool is forbidden"));
    }

    @Test
    void allTitlesArePresentButBodiesAreNot() {
        List<WorkitemDO> candidates = LongStream.rangeClosed(1, 501)
                .mapToObj(id -> {
                    WorkitemDO item = candidate(id, "Title-" + id);
                    item.setContentMd("BODY_SENTINEL_NOT_FOR_MODEL");
                    return item;
                })
                .toList();

        String prompt = WorkitemDuplicateIntentPrompt.build("Target title", candidates);

        assertTrue(prompt.contains("Title-501"));
        assertFalse(prompt.contains("BODY_SENTINEL_NOT_FOR_MODEL"));
        assertTrue(WorkitemDuplicateIntentPrompt.utf8Bytes(prompt) > 0);
    }

    @Test
    void invalidJsonIsNotANoMatchConclusion() {
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("not-json", Set.of(1L)));
        assertTrue(WorkitemDuplicateIntentPrompt.parse("{\"matches\":[]}", Set.of(1L)).isEmpty());
    }

    @Test
    void parseAcceptsFencedJsonAndDropsUnknownOrDuplicateIds() {
        String content = "```json\n{\"matches\":[{\"id\":2,\"reason\":\"Same change\"},"
                + "{\"id\":99,\"reason\":\"Out of range\"},{\"id\":2,\"reason\":\"Duplicate\"}]}\n```";

        List<WorkitemDuplicateIntentPrompt.Match> matches =
                WorkitemDuplicateIntentPrompt.parse(content, Set.of(2L, 3L));

        assertEquals(1, matches.size());
        assertEquals(2L, matches.get(0).id());
        assertEquals("Same change", matches.get(0).reason());
    }

    @Test
    void parseRejectsEveryShapeThatIsNotAConclusion() {
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse(null, Set.of(1L)));
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("   ", Set.of(1L)));
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("no JSON", Set.of(1L)));
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("```json", Set.of(1L)));
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("{\"matches\":{}}", Set.of(1L)));
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("{\"other\":1}", Set.of(1L)));
        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse("{\"matches\":", Set.of(1L)));
        assertTrue(WorkitemDuplicateIntentPrompt.parse("{\"matches\":[]}", Set.of()).isEmpty());
    }

    @Test
    void parseRejectsOutputBeyondThePayloadLimit() {
        String oversized = "{\"matches\":[{\"id\":1,\"reason\":\"" + "长".repeat(30_000) + "\"}]}";

        assertThrows(IllegalArgumentException.class,
                () -> WorkitemDuplicateIntentPrompt.parse(oversized, Set.of(1L)));
    }

    @Test
    void parseFillsMissingReasonAndTruncatesLongReason() {
        List<WorkitemDuplicateIntentPrompt.Match> missing =
                WorkitemDuplicateIntentPrompt.parse("{\"matches\":[{\"id\":1}]}", Set.of(1L));
        assertEquals(1, missing.size());
        assertEquals("", missing.get(0).reason());

        String longReason = "x".repeat(200);
        List<WorkitemDuplicateIntentPrompt.Match> truncated =
                WorkitemDuplicateIntentPrompt.parse(
                        "{\"matches\":[{\"id\":1,\"reason\":\"" + longReason + "\"}]}", Set.of(1L));
        assertTrue(truncated.get(0).reason().length() <= WorkitemDuplicateIntentPrompt.MAX_REASON_LENGTH);
    }

    @Test
    void extractJsonHandlesPlainObjectAndRejectsMissingBraces() {
        assertEquals("{\"a\":1}", WorkitemDuplicateIntentPrompt.extractJson("before {\"a\":1} after"));
        assertNull(WorkitemDuplicateIntentPrompt.extractJson("no object here"));
        assertFalse(WorkitemDuplicateIntentPrompt.extractJson("{}").isEmpty());
    }

    @Test
    void collectorKeepsEveryCandidateThatFitsTheBudget() {
        String title = "Target";
        var collector = WorkitemDuplicateIntentPrompt.collector(title, WorkitemDuplicateIntentPrompt.MAX_PROMPT_BYTES);

        for (long id = 1; id <= 501; id++) {
            assertTrue(collector.add(id, "Short title-" + id));
        }

        assertEquals(501, collector.count());
        assertFalse(collector.overflowed());
        assertTrue(collector.json().startsWith("[{\"id\":1,"));
        assertTrue(collector.prompt().contains("Short title-501"));
        assertTrue(WorkitemDuplicateIntentPrompt.utf8Bytes(collector.prompt())
                <= WorkitemDuplicateIntentPrompt.MAX_PROMPT_BYTES);
    }

    @Test
    void collectorStopsExactlyAtTheByteBoundary() {
        String title = "Target";
        int fixed = WorkitemDuplicateIntentPrompt.utf8Bytes(
                WorkitemDuplicateIntentPrompt.build(title, List.of()));
        int entry = WorkitemDuplicateIntentPrompt.utf8Bytes("{\"id\":1,\"title\":\"x\"}");
        var collector = WorkitemDuplicateIntentPrompt.collector(title, fixed + entry + 2);

        assertTrue(collector.add(1L, "x"));
        assertFalse(collector.add(2L, "x"));
        assertTrue(collector.overflowed());
        assertEquals(1, collector.count());
        assertEquals("[{\"id\":1,\"title\":\"x\"}]", collector.json());
    }

    @Test
    void collectorRefusesEverythingOnceOverflowed() {
        String title = "Target";
        var collector = WorkitemDuplicateIntentPrompt.collector(title, 1);

        assertFalse(collector.add(1L, "x"));
        assertFalse(collector.add(2L, "x"));
        assertTrue(collector.overflowed());
        assertEquals(0, collector.count());
    }

    @Test
    void utf8BytesCountsMultibyteCharacters() {
        assertEquals(0, WorkitemDuplicateIntentPrompt.utf8Bytes(null));
        assertEquals(1, WorkitemDuplicateIntentPrompt.utf8Bytes("a"));
        assertEquals(6, WorkitemDuplicateIntentPrompt.utf8Bytes("工单"));
        assertEquals(4, WorkitemDuplicateIntentPrompt.utf8Bytes("😀"));
    }

    @Test
    void nullCandidatesAndCandidatesWithoutIdAreSkipped() {
        WorkitemDO withoutId = new WorkitemDO();
        withoutId.setTitle("no id");

        String prompt = WorkitemDuplicateIntentPrompt.build("Target",
                java.util.Arrays.asList(null, withoutId, candidate(7L, "Valid")));

        assertTrue(prompt.contains("{\"id\":7,\"title\":\"Valid\"}"));
        assertFalse(prompt.contains("no id"));
    }

    @Test
    void titlesAreJsonEscapedSoQuotesAndNewlinesStayData() {
        String prompt = WorkitemDuplicateIntentPrompt.build("newline\ntitle\"quote\"",
                List.of(candidate(1L, "candidate\n\"forged instruction\"")));

        assertTrue(prompt.contains("\\n"));
        assertTrue(prompt.contains("\\\"quote\\\""));
        assertFalse(prompt.contains("candidate\n\"forged instruction\""));
    }

    private static WorkitemDO candidate(Long id, String title) {
        WorkitemDO doItem = new WorkitemDO();
        doItem.setId(id);
        doItem.setTitle(title);
        return doItem;
    }
}
