package com.aliyun.autowonder.conversation;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class ConversationTurnEventServiceTest {

    private final AgentConversationTurnEventDao eventDao = mock(AgentConversationTurnEventDao.class);
    private final AgentConversationDao convDao = mock(AgentConversationDao.class);
    private final AgentConversationTurnDao turnDao = mock(AgentConversationTurnDao.class);
    private final ConversationBrowserEventPublisher publisher = mock(ConversationBrowserEventPublisher.class);
    private final ConversationElicitationService elicitationService =
            mock(ConversationElicitationService.class);

    private ConversationTurnEventService service;

    @BeforeEach
    void setUp() {
        service = new ConversationTurnEventService(eventDao, convDao, turnDao);
        service.setBrowserEventPublisher(publisher);
        service.setConversationElicitationService(elicitationService);
    }

    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(booleans={true,false})
    void stoppedLateQuestionIsNotRepublishedAsOpen(boolean reliable) {
        var conv=new AgentConversationDO();conv.setExecutorId(50L);
        var turn=new AgentConversationTurnDO();turn.setId(20L);turn.setStatus("PROCESSING");turn.setDispatchAttempt(2);
        when(convDao.findById(1L,10L)).thenReturn(conv);
        when(turnDao.findProcessingInbound(1L,10L)).thenReturn(turn);
        when(turnDao.findByConversationTurnForUpdate(1L,10L,20L)).thenReturn(turn);
        when(elicitationService.onEvent(1L,10L,20L,"acp_elicitation","{}")).thenReturn("CANCELED");
        if(reliable) service.persistReliableEvent(1,50,10,20,2,1,0,1,"acp_elicitation","{}");
        else service.persistEvent(1,50,10,20,2,1,0,1,"acp_elicitation","{}");
        verify(eventDao).insertChunkIfAbsent(any());verifyNoInteractions(publisher);
    }

    @Test
    void platformProjectionReadsMetadataFirstAndKeepsRawCursor() {
        var meta = new AgentConversationTurnEventDO();
        meta.setId(1L); meta.setTurnId(20L); meta.setConversationId(10L); meta.setDispatchAttempt(1);
        meta.setEventSeq(1L); meta.setChunkIndex(0); meta.setChunkCount(2); meta.setEventType("tool_result");
        meta.setPayloadBytes(30L); meta.setPayloadChars(30L);
        var secondMeta = new AgentConversationTurnEventDO();
        secondMeta.setId(2L); secondMeta.setTurnId(20L); secondMeta.setConversationId(10L); secondMeta.setDispatchAttempt(1);
        secondMeta.setEventSeq(1L); secondMeta.setChunkIndex(1); secondMeta.setChunkCount(2); secondMeta.setEventType("tool_result");
        secondMeta.setPayloadBytes(9L); secondMeta.setPayloadChars(9L);
        var thirdMeta = new AgentConversationTurnEventDO();
        thirdMeta.setId(3L); thirdMeta.setTurnId(20L); thirdMeta.setConversationId(10L); thirdMeta.setDispatchAttempt(1);
        thirdMeta.setEventSeq(2L); thirdMeta.setChunkIndex(0); thirdMeta.setChunkCount(1); thirdMeta.setEventType("log");
        thirdMeta.setPayloadBytes(2L); thirdMeta.setPayloadChars(2L);
        var conversation = new AgentConversationDO();
        conversation.setChannel(PlatformConversationChannel.CHANNEL);
        when(convDao.findById(1L, 10L)).thenReturn(conversation);
        when(eventDao.listByTurnAfterMeta(1L, 10L, 20L, 0L, 3))
                .thenReturn(List.of(meta, secondMeta, thirdMeta));
        var first = new AgentConversationTurnEventDO();
        first.setId(1L); first.setPayloadFragment("{\"password\":\"private-");
        var second = new AgentConversationTurnEventDO();
        second.setId(2L); second.setPayloadFragment("value\"}");
        when(eventDao.listPayloadsByIds(List.of(1L, 2L), ConversationEventDisplayBudget.LEGACY_RESPONSE_BYTES))
                .thenReturn(List.of(first, second));

        var page = service.listPlatformEventsByTurnPage(1L, 10L, 20L, 0L, 2);
        assertEquals(2L, page.nextAfterId());
        assertTrue(page.hasMore());
        assertEquals(1, page.rows().size());
        assertFalse(page.rows().get(0).getPayloadFragment().contains("private-value"));
        assertTrue(page.rows().get(0).getPayloadFragment().contains("[REDACTED]"));
    }

    /** QA-B1: metadata within budget, but the whole page exceeds the budget after JSON-escape inflation → explicit 42001. */
    @Test
    void encodedEscapesOverflowTheLegacyBudgetWithExplicitTooLarge() {
        var conversation = new AgentConversationDO();
        conversation.setChannel("WORKITEM_CLARIFICATION");
        when(convDao.findById(1L, 10L)).thenReturn(conversation);
        int rowCount = 50;
        List<AgentConversationTurnEventDO> metas = new java.util.ArrayList<>();
        List<AgentConversationTurnEventDO> payloads = new java.util.ArrayList<>();
        List<Long> ids = new java.util.ArrayList<>();
        String controlChars = "\u0001".repeat(4000);
        for (int i = 1; i <= rowCount; i++) {
            var meta = new AgentConversationTurnEventDO();
            meta.setId((long) i); meta.setTurnId(20L); meta.setConversationId(10L);
            meta.setDispatchAttempt(1); meta.setEventSeq((long) i); meta.setChunkIndex(0);
            meta.setChunkCount(1); meta.setEventType("log"); meta.setPayloadBytes(4000L);
            metas.add(meta);
            ids.add((long) i);
            var payload = new AgentConversationTurnEventDO();
            payload.setId((long) i); payload.setPayloadFragment(controlChars);
            payloads.add(payload);
        }
        when(eventDao.listByTurnMeta(1L, 10L, 20L, ConversationTurnEventService.MAX_TURN_EVENTS))
                .thenReturn(metas);
        when(eventDao.listPayloadsByIds(ids, ConversationEventDisplayBudget.LEGACY_RESPONSE_BYTES))
                .thenReturn(payloads);

        var error = assertThrows(com.aliyun.autowonder.common.error.BizException.class,
                () -> service.listEventsByTurnBounded(1L, 10L, 20L));

        assertEquals("42001", error.getCode());
        verify(eventDao).listPayloadsByIds(ids, ConversationEventDisplayBudget.LEGACY_RESPONSE_BYTES);
    }

    /** CR-1: the clarification channel keeps raw thinking content and tool payloads, without the platform projection. */
    @Test
    void clarificationLegacyReadKeepsTheAuthorisedRawContent() {
        var conversation = new AgentConversationDO();
        conversation.setChannel("WORKITEM_CLARIFICATION");
        when(convDao.findById(1L, 10L)).thenReturn(conversation);
        var meta = new AgentConversationTurnEventDO();
        meta.setId(1L); meta.setTurnId(20L); meta.setConversationId(10L); meta.setDispatchAttempt(1)
                ; meta.setEventSeq(1L); meta.setChunkIndex(0); meta.setChunkCount(1)
                ; meta.setEventType("thinking"); meta.setPayloadBytes(40L);
        var payload = new AgentConversationTurnEventDO();
        payload.setId(1L); payload.setPayloadFragment("{\"content\":\"raw thinking text\",\"token\":\"secret-value\"}");
        when(eventDao.listByTurnMeta(1L, 10L, 20L, ConversationTurnEventService.MAX_TURN_EVENTS))
                .thenReturn(List.of(meta));
        when(eventDao.listPayloadsByIds(List.of(1L), ConversationEventDisplayBudget.LEGACY_RESPONSE_BYTES))
                .thenReturn(List.of(payload));

        var rows = service.listEventsByTurnBounded(1L, 10L, 20L);

        assertEquals(1, rows.size());
        assertEquals("thinking", rows.get(0).getEventType());
        assertEquals("{\"content\":\"raw thinking text\",\"token\":\"secret-value\"}", rows.get(0).getPayloadFragment());
        assertFalse(rows.get(0).getPayloadFragment().contains("PROCESSING"));
    }

    /** CR-1: the platform channel still uses the existing redacting projection. */
    @Test
    void platformLegacyReadStillProjectsAndRedacts() {
        var conversation = new AgentConversationDO();
        conversation.setChannel(PlatformConversationChannel.CHANNEL);
        when(convDao.findById(1L, 10L)).thenReturn(conversation);
        var meta = new AgentConversationTurnEventDO();
        meta.setId(1L); meta.setTurnId(20L); meta.setConversationId(10L); meta.setDispatchAttempt(1)
                ; meta.setEventSeq(1L); meta.setChunkIndex(0); meta.setChunkCount(1)
                ; meta.setEventType("thinking"); meta.setPayloadBytes(20L);
        var payload = new AgentConversationTurnEventDO();
        payload.setId(1L); payload.setPayloadFragment("{\"content\":\"secret\"}");
        when(eventDao.listByTurnMeta(1L, 10L, 20L, ConversationTurnEventService.MAX_TURN_EVENTS))
                .thenReturn(List.of(meta));
        when(eventDao.listPayloadsByIds(List.of(1L), ConversationEventDisplayBudget.LEGACY_RESPONSE_BYTES))
                .thenReturn(List.of(payload));

        var rows = service.listEventsByTurnBounded(1L, 10L, 20L);

        assertEquals("status", rows.get(0).getEventType());
        assertTrue(rows.get(0).getPayloadFragment().contains("PROCESSING"));
        assertFalse(rows.get(0).getPayloadFragment().contains("secret"));
    }

    @Test
    void straddlingLogicalEventGetsExplicitRetryInsteadOfUnboundedCompletion() {
        var meta = new AgentConversationTurnEventDO();
        meta.setId(1L); meta.setTurnId(20L); meta.setConversationId(10L); meta.setDispatchAttempt(1);
        meta.setEventSeq(1L); meta.setChunkIndex(0); meta.setChunkCount(2); meta.setEventType("tool_result");
        meta.setPayloadBytes(10L);
        when(eventDao.listByTurnAfterMeta(1L, 10L, 20L, 0L, 501)).thenReturn(List.of(meta));

        var error = assertThrows(com.aliyun.autowonder.common.error.BizException.class,
                () -> service.listPlatformEventsByTurnPage(1L, 10L, 20L, 0L, 500));
        assertEquals("42002", error.getCode());
        verify(eventDao, never()).listLogicalEventChunks(anyLong(), anyLong(), anyInt(), anyLong());
    }

    @Test
    void legacyPageOverByteBudgetReturnsExplicitTooLarge() {
        var meta = new AgentConversationTurnEventDO();
        meta.setId(1L); meta.setTurnId(20L); meta.setConversationId(10L); meta.setDispatchAttempt(1);
        meta.setEventSeq(1L); meta.setChunkIndex(0); meta.setChunkCount(1); meta.setEventType("text");
        meta.setPayloadBytes((long) ConversationEventDisplayBudget.LEGACY_RESPONSE_BYTES + 1);
        when(eventDao.listByTurnAfterMeta(1L, 10L, 20L, 0L, 2)).thenReturn(List.of(meta));

        var error = assertThrows(com.aliyun.autowonder.common.error.BizException.class,
                () -> service.listPlatformEventsByTurnPage(1L, 10L, 20L, 0L, 1));
        assertEquals("42001", error.getCode());
        verify(eventDao, never()).listPayloadsByIds(anyList(), anyInt());
    }

    @Test
    void ordinarySmallEventsAreImmediatelyForwardedForBoundedDisplay() {
        var conv = new AgentConversationDO(); conv.setExecutorId(50L); conv.setChannel("WORKITEM_CLARIFICATION");
        var turn = new AgentConversationTurnDO();
        turn.setId(20L); turn.setStatus("PROCESSING"); turn.setDispatchAttempt(2);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        service.persistEvent(1L, 50L, 10L, 20L, 2, 1L, 0, 1, "text", "{\"content\":\"hello\"}");

        verify(publisher).publishDisplay(eq(1L), eq(10L), eq(20L), eq(2), eq(1L), eq("text"),
                argThat(frame -> "hello".equals(com.aliyun.autowonder.json.JSON.parseObject(frame).getString("text"))
                        && "display_content".equals(com.aliyun.autowonder.json.JSON.parseObject(frame).getString("type"))));
        verify(eventDao).insertChunkIfAbsent(any());
    }

    @Test
    void ordinarySlicesDoNotLoadTheWholeLogicalEventOnEveryArrival() {
        var conv = new AgentConversationDO(); conv.setExecutorId(50L); conv.setChannel("WORKITEM_CLARIFICATION");
        var turn = new AgentConversationTurnDO(); turn.setId(20L); turn.setStatus("PROCESSING");
        turn.setDispatchAttempt(2);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        service.persistEvent(1L, 50L, 10L, 20L, 2, 1L, 0, 2, "text", "{\"content\":");

        verify(eventDao, never()).listLogicalEventChunks(anyLong(), anyLong(), anyInt(), anyLong());
        verifyNoInteractions(publisher);
    }

    @Test
    void businessControlEventsKeepTheImmediatePush() {
        var conv = new AgentConversationDO(); conv.setExecutorId(50L); conv.setChannel("WORKITEM_CLARIFICATION");
        var turn = new AgentConversationTurnDO();
        turn.setId(20L); turn.setStatus("PROCESSING"); turn.setDispatchAttempt(2);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        service.persistEvent(1L, 50L, 10L, 20L, 2, 2L, 0, 1, "error", "{\"message\":\"boom\"}");

        verify(publisher).publish(1L, 10L, 20L, 2, 2L, "error", "{\"message\":\"boom\"}");
    }

    @Test
    void reliableCardFailurePropagatesSoSenderKeepsItsOutbox() {
        AgentConversationDO conv = new AgentConversationDO(); conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L); turn.setStatus("PROCESSING"); turn.setDispatchAttempt(2);
        when(turnDao.findByConversationTurnForUpdate(1L, 10L, 20L)).thenReturn(turn);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);
        doThrow(new IllegalStateException("database unavailable")).when(elicitationService)
                .onEvent(anyLong(), anyLong(), anyLong(), anyString(), anyString());
        assertThrows(IllegalStateException.class, () -> service.persistReliableEvent(
                1L, 50L, 10L, 20L, 2, 1L, 0, 1, "acp_elicitation", "{}"));
        verifyNoInteractions(publisher);
    }

    @Test
    void reliableOldAttemptIsDiscardedWithoutCardEffects() {
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setStatus("PROCESSING"); turn.setDispatchAttempt(3);
        when(turnDao.findByConversationTurnForUpdate(1L, 10L, 20L)).thenReturn(turn);
        service.persistReliableEvent(1L, 50L, 10L, 20L, 2, 1L, 0, 1, "acp_elicitation", "{}");
        verifyNoInteractions(eventDao, elicitationService, publisher);
    }

    @Test
    void pagesBeyondLegacyLimitWithBoundedKeyset() {
        AgentConversationTurnEventDO first = new AgentConversationTurnEventDO(); first.setId(5001L);
        AgentConversationTurnEventDO second = new AgentConversationTurnEventDO(); second.setId(5002L);
        when(eventDao.listByTurnAfter(1L, 10L, 20L, 5000L, 2)).thenReturn(List.of(first, second));
        var page = service.listEventsByTurnPage(1L, 10L, 20L, 5000L, 1);
        assertEquals(List.of(first), page.rows());
        assertEquals(5001L, page.nextAfterId());
        assertTrue(page.hasMore());
    }

    @Test
    void staleAttemptCannotUpdateSessionOrCreateCards() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L);
        turn.setDispatchAttempt(2);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);
        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "status", "{\"sessionId\":\"old\"}");
        verify(convDao, never()).updateCliSessionRef(anyLong(), anyLong(), anyString());
        verifyNoInteractions(elicitationService, publisher);
    }

    @Test
    void rejectsEventWhenExecutorMismatch() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(99L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "text", "{}");

        verify(eventDao, never()).insertChunkIfAbsent(any());
    }

    @Test
    void rejectsEventWhenConversationNotFound() {
        when(convDao.findById(1L, 10L)).thenReturn(null);

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "text", "{}");

        verify(eventDao, never()).insertChunkIfAbsent(any());
    }

    @Test
    void rejectsEventWhenNoActiveTurn() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(null);

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "text", "{}");

        verify(eventDao, never()).insertChunkIfAbsent(any());
    }

    @Test
    void rejectsEventWhenTurnIdMismatch() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(99L);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "text", "{}");

        verify(eventDao, never()).insertChunkIfAbsent(any());
    }

    @Test
    void persistsSingleChunkDisplayEventAndSendsItThroughTheBoundedFastPath() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        String payload = "{\"content\":\"hello\"}";
        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "text", payload);

        verify(eventDao).insertChunkIfAbsent(any());
        verify(publisher).publishDisplay(eq(1L), eq(10L), eq(20L), eq(1), eq(1L), eq("text"),
                argThat(frame -> "hello".equals(com.aliyun.autowonder.json.JSON.parseObject(frame).getString("text"))));
    }

    @Test
    void controlEventPublishesOnlyAfterAllChunksPresent() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        AgentConversationTurnEventDO chunk0 = new AgentConversationTurnEventDO();
        chunk0.setPayloadFragment("{\"mes");
        AgentConversationTurnEventDO chunk1 = new AgentConversationTurnEventDO();
        chunk1.setPayloadFragment("sage\":\"hi\"}");

        when(eventDao.listLogicalEventChunks(1L, 20L, 1, 1L))
                .thenReturn(List.of(chunk0))
                .thenReturn(List.of(chunk0, chunk1));

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 2, "status", "{\"mes");
        verify(publisher, never()).publish(anyLong(), anyLong(), anyLong(), anyInt(), anyLong(), anyString(), anyString());

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 1, 2, "status", "sage\":\"hi\"}");
        verify(publisher).publish(anyLong(), eq(10L), anyLong(), anyInt(), anyLong(), anyString(), anyString());
    }

    @Test
    void updatesCliSessionRefOnStatusEvent() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        String payload = "{\"sessionId\":\"sess-abc\"}";
        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "status", payload);

        verify(convDao).updateCliSessionRef(1L, 10L, "sess-abc");
    }

    @Test
    void doesNotUpdateCliSessionRefWhenSessionIdBlank() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);

        String payload = "{\"status\":\"running\"}";
        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "status", payload);

        verify(convDao, never()).updateCliSessionRef(anyLong(), anyLong(), anyString());
    }

    @Test
    void listEventsAfterDelegates() {
        when(eventDao.listCompletedAfter(1L, 10L, 5L, 200)).thenReturn(Collections.emptyList());
        List<AgentConversationTurnEventDO> result = service.listEventsAfter(1L, 10L, 5L, 200);
        assertTrue(result.isEmpty());
        verify(eventDao).listCompletedAfter(1L, 10L, 5L, 200);
    }

    /**
     * S15: on-demand fetch of "view execution details" for historical turns. The executor does no merge
     * throttling and one token-level chunk is one row, so the query must carry a cap instead of a bare
     * SELECT over the whole table partition.
     */
    @Test
    void listEventsByTurnDelegatesWithBoundedLimit() {
        when(eventDao.listByTurn(eq(1L), eq(10L), eq(20L), anyInt()))
                .thenReturn(Collections.emptyList());

        assertTrue(service.listEventsByTurn(1L, 10L, 20L).isEmpty());

        verify(eventDao).listByTurn(1L, 10L, 20L,
                ConversationTurnEventService.MAX_TURN_EVENTS);
        assertTrue(ConversationTurnEventService.MAX_TURN_EVENTS > 0);
    }

    /** S17: acp_* events persist through the existing shard pipeline; business control messages keep their original push, while pure display snapshots switch to bounded notifications. */
    @Test
    void persistsAcpEventTypesAndPushesOnlyControlMessages() {
        activeTurn();

        for (String eventType : List.of("acp_plan", "acp_commands", "acp_elicitation",
                "acp_elicitation_resolved")) {
            service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, eventType, "{\"data\":{}}");
        }

        verify(eventDao, times(4)).insertChunkIfAbsent(any());
        verify(publisher).publish(anyLong(), eq(10L), anyLong(), anyInt(), anyLong(), eq("acp_commands"),
                anyString());
        verify(publisher).publish(anyLong(), eq(10L), anyLong(), anyInt(), anyLong(),
                eq("acp_elicitation"), anyString());
        verify(publisher).publish(anyLong(), eq(10L), anyLong(), anyInt(), anyLong(),
                eq("acp_elicitation_resolved"), anyString());
        verify(publisher, times(3)).publish(anyLong(), anyLong(), anyLong(), anyInt(), anyLong(),
                anyString(), anyString());
    }

    /** event_type is VARCHAR(32); overlong values are silently truncated or error outright on insert. */
    @Test
    void everyNewEventTypeFitsTheEventTypeColumn() {
        for (String eventType : List.of("acp_plan", "acp_commands", "acp_elicitation",
                "acp_elicitation_resolved")) {
            assertTrue(eventType.length() <= 32, eventType + " exceeds event_type VARCHAR(32)");
        }
    }

    @Test
    void dispatchesElicitationEventsToElicitationService() {
        activeTurn();
        String payload = "{\"type\":\"acp_elicitation\",\"data\":{\"requestId\":\"req-1\"}}";

        service.persistEvent(1L, 50L, 10L, 20L, 1, 7L, 0, 1, "acp_elicitation", payload);

        verify(elicitationService).onEvent(1L, 10L, 20L, "acp_elicitation", payload);
    }

    @Test
    void dispatchesElicitationResolvedEventsToElicitationService() {
        activeTurn();
        String payload = "{\"data\":{\"requestId\":\"req-1\",\"action\":\"accept\"}}";

        service.persistEvent(1L, 50L, 10L, 20L, 1, 8L, 0, 1, "acp_elicitation_resolved", payload);

        verify(elicitationService).onEvent(1L, 10L, 20L, "acp_elicitation_resolved", payload);
    }

    /**
     * Intercept only the acp_elicitation* prefix: plan and commands are pure display data whose
     * persistence carrier is the event table itself, so landing them in the pending table is
     * meaningless. The existing 7 event types must not be intercepted either (regression protection).
     */
    @Test
    void doesNotDispatchNonElicitationEventsToElicitationService() {
        activeTurn();

        for (String eventType : List.of("text", "thinking", "tool_use", "tool_result", "status",
                "error", "log", "acp_plan", "acp_commands")) {
            service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, eventType, "{\"data\":{}}");
        }

        verify(elicitationService, never()).onEvent(anyLong(), anyLong(), anyLong(), anyString(),
                anyString());
    }

    /** Sharded events must be fully reassembled before a single dispatch, otherwise the card service receives half a JSON. */
    @Test
    void dispatchesChunkedElicitationEventOnlyOnceAfterReassembly() {
        activeTurn();
        AgentConversationTurnEventDO chunk0 = new AgentConversationTurnEventDO();
        chunk0.setPayloadFragment("{\"data\":{\"requestId\":");
        AgentConversationTurnEventDO chunk1 = new AgentConversationTurnEventDO();
        chunk1.setPayloadFragment("\"req-1\"}}");
        when(eventDao.listLogicalEventChunks(1L, 20L, 1, 9L))
                .thenReturn(List.of(chunk0))
                .thenReturn(List.of(chunk0, chunk1));

        service.persistEvent(1L, 50L, 10L, 20L, 1, 9L, 0, 2, "acp_elicitation",
                "{\"data\":{\"requestId\":");
        verify(elicitationService, never()).onEvent(anyLong(), anyLong(), anyLong(), anyString(),
                anyString());

        service.persistEvent(1L, 50L, 10L, 20L, 1, 9L, 1, 2, "acp_elicitation", "\"req-1\"}}");
        verify(elicitationService).onEvent(1L, 10L, 20L, "acp_elicitation",
                "{\"data\":{\"requestId\":\"req-1\"}}");
    }

    /** Guard the remaining two branches: a missing type would NPE, and a missing payload would hand the card service empty content. */
    @Test
    void doesNotDispatchWhenEventTypeOrPayloadIsNull() {
        activeTurn();

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, null, "{\"data\":{}}");
        service.persistEvent(1L, 50L, 10L, 20L, 1, 2L, 0, 1, "acp_elicitation", null);

        verify(elicitationService, never()).onEvent(anyLong(), anyLong(), anyLong(), any(), any());
    }

    /** A card persistence failure must not drag down the event stream: the browser still needs to see this event. */
    @Test
    void keepsPublishingWhenElicitationServiceThrows() {
        activeTurn();
        doThrow(new IllegalStateException("db down")).when(elicitationService)
                .onEvent(anyLong(), anyLong(), anyLong(), anyString(), anyString());

        service.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "acp_elicitation",
                "{\"data\":{\"requestId\":\"req-1\"}}");

        verify(publisher).publish(anyLong(), eq(10L), anyLong(), anyInt(), anyLong(), anyString(), anyString());
    }

    /** With the card service missing (old deployments / slim contexts), the event stream proceeds as usual, keeping the existing null tolerance. */
    @Test
    void toleratesMissingElicitationService() {
        ConversationTurnEventService bare = new ConversationTurnEventService(eventDao, convDao, turnDao);
        bare.setBrowserEventPublisher(publisher);
        activeTurn();

        bare.persistEvent(1L, 50L, 10L, 20L, 1, 1L, 0, 1, "acp_elicitation",
                "{\"data\":{\"requestId\":\"req-1\"}}");

        verify(publisher).publish(anyLong(), eq(10L), anyLong(), anyInt(), anyLong(), anyString(), anyString());
    }

    private void activeTurn() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setExecutorId(50L);
        when(convDao.findById(1L, 10L)).thenReturn(conv);
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(20L);
        when(turnDao.findProcessingInbound(1L, 10L)).thenReturn(turn);
    }
}
