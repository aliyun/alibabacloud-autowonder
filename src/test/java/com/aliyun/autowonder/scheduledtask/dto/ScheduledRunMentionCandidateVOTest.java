package com.aliyun.autowonder.scheduledtask.dto;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ScheduledRunMentionCandidateVOTest {
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void serializesAndDeserializesTheIsAgentFlagAndMentionState() throws Exception {
        ScheduledRunMentionCandidateVO vo = new ScheduledRunMentionCandidateVO();
        vo.setUserId(12L);
        vo.setTargetType("AGENT");
        vo.setName("CodeBot");
        vo.setAgent(true);
        vo.setOnline(true);
        vo.setMentionable(false);
        vo.setMentionDisabledReason("Not in this run’s frozen snapshot; cannot trigger execution with @");

        String json = objectMapper.writeValueAsString(vo);

        assertTrue(json.contains("\"isAgent\":true"));
        assertTrue(json.contains("\"mentionable\":false"));
        assertTrue(json.contains("\"mentionDisabledReason\":\"Not in this run’s frozen snapshot; cannot trigger execution with @\""));

        ScheduledRunMentionCandidateVO parsed = objectMapper.readValue(json, ScheduledRunMentionCandidateVO.class);
        assertTrue(parsed.isAgent());
        assertEquals(12L, parsed.getUserId());
        assertEquals("AGENT", parsed.getTargetType());
        assertFalse(parsed.isMentionable());
        assertEquals("Not in this run’s frozen snapshot; cannot trigger execution with @", parsed.getMentionDisabledReason());
    }
}
