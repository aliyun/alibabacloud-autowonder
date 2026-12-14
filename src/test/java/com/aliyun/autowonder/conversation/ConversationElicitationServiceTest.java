package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.common.error.BizException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ConversationElicitationServiceTest {

    private AgentConversationElicitationDao dao;
    private AgentConversationDao convDao;
    private ConversationTransport transport;
    private ConversationRuntimePresence runtimePresence;
    private AgentConversationTurnDao turnDao;
    private ConversationBrowserEventPublisher browserEventPublisher;
    private ConversationElicitationService service;

    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"accept","decline"})
    void legacyHumanAdmissionReleasesRowLocksBeforeTransport(String action) {
        var record=pending("human",100L);
        when(dao.findByRequestId(1,10,"human")).thenReturn(record);
        when(dao.settleIfPending(eq(1L),eq(10L),eq("human"),anyString(),any())).thenReturn(1);
        var locked=new java.util.concurrent.atomic.AtomicBoolean();
        var manager=new org.springframework.transaction.support.AbstractPlatformTransactionManager() {
            protected Object doGetTransaction(){return new Object();}
            protected void doBegin(Object tx,org.springframework.transaction.TransactionDefinition definition){locked.set(true);}
            protected void doCommit(org.springframework.transaction.support.DefaultTransactionStatus status){locked.set(false);}
            protected void doRollback(org.springframework.transaction.support.DefaultTransactionStatus status){locked.set(false);}
        };
        service.configureLegacyAnswerTransaction(manager);
        org.mockito.Mockito.doAnswer(invocation->{org.junit.jupiter.api.Assertions.assertFalse(locked.get());return null;})
                .when(transport).sendElicitationReply(any(),eq(100L),eq("human"),eq(action),any());
        service.reply(1,10,"human",action,"{}");
        verify(transport).sendElicitationReply(any(),eq(100L),eq("human"),eq(action),any());
    }

    @Test void failedLegacySendAfterExpiryCannotRestorePending() {
        var record=pending("human",100L);when(dao.findByRequestId(1,10,"human")).thenReturn(record);
        when(dao.settleIfPending(1,10,"human","ANSWERED","{}")).thenReturn(1);
        var active=turn("IN","PROCESSING");active.setDispatchAttempt(2);
        when(turnDao.findByConversationTurn(1L,10L,100L)).thenReturn(active);
        org.mockito.Mockito.doAnswer(invocation->{
            active.setSourceContext("{\"questionExpiryStop\":{\"attempt\":2,\"executorId\":9,\"requestedAt\":1}}");
            throw new IllegalStateException("wire failed");
        }).when(transport).sendElicitationReply(any(),eq(100L),eq("human"),eq("accept"),eq("{}"));
        assertThrows(IllegalStateException.class,()->service.reply(1,10,"human","accept","{}"));
        verify(dao,never()).restorePendingIfStatus(anyLong(),anyLong(),anyString(),anyString());
    }

    @Test
    void negotiatedQuestionRecordsDeliveryIdentityFromCurrentTurn() {
        AgentConversationTurnDO active = turn("IN", "PROCESSING");
        active.setDispatchAttempt(3);
        when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(active);
        service.onEvent(1, 10, 100, "acp_elicitation",
                openedPayload("r1").replace("\"mode\":", "\"answerProtocolVersion\":1,\"mode\":"));
        ArgumentCaptor<AgentConversationElicitationDO> saved = ArgumentCaptor.forClass(AgentConversationElicitationDO.class);
        verify(dao).insertIfAbsent(saved.capture());
        assertEquals(1, saved.getValue().getAnswerProtocolVersion());
        assertEquals(3, saved.getValue().getDispatchAttempt());
        assertEquals(9L, saved.getValue().getExecutorId());
    }

    @Test
    void negotiatedExpiryDelegatesToSystemStopCoordinator() {
        AgentConversationElicitationDO question = new AgentConversationElicitationDO();
        question.setTenantId(1L);question.setConversationId(10L);question.setTurnId(100L);
        question.setId(1L);question.setRequestId("expired");question.setAnswerProtocolVersion(1);
        when(dao.listPendingOlderThan(any(),anyLong(),anyInt())).thenReturn(List.of(question));
        var delivery=mock(ConversationAnswerDeliveryService.class);
        when(delivery.expireQuestion(eq(question),any())).thenReturn(true);
        service.setAnswerDeliveryService(delivery);
        service.expirePending(new Date(),100);
        verify(delivery).expireQuestion(eq(question),any());
        verify(transport,never()).sendElicitationReply(any(),anyLong(),anyString(),anyString(),any());
    }

    @Test
    void legacyReplyEntryCannotBypassPersistedActor() {
        var record = new AgentConversationElicitationDO();
        record.setTurnId(100L); record.setStatus("PENDING"); record.setRequestId("actor-card");
        when(dao.findByRequestId(1L, 10L, "actor-card")).thenReturn(record);
        var active = turn("IN", "PROCESSING"); active.setSubmittedUserId(70L);
        when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(active);
        assertThrows(BizException.class, () -> service.reply(1L, 10L, "actor-card", "accept", "{}"));
        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    @Test
    void negotiatedCardRejectsDifferentUserBeforeDurableAnswerAndKeepsOriginalActor() {
        var record = new AgentConversationElicitationDO();
        record.setTurnId(100L); record.setStatus("PENDING"); record.setRequestId("actor-card"); record.setAnswerProtocolVersion(1);
        when(dao.findByRequestId(1L, 10L, "actor-card")).thenReturn(record);
        var active = turn("IN", "PROCESSING"); active.setSubmittedUserId(70L);
        when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(active);
        var delivery = mock(ConversationAnswerDeliveryService.class); service.setAnswerDeliveryService(delivery);
        assertThrows(BizException.class, () -> service.reply(1L, 10L, "actor-card", "accept", "{}", 71L));
        verify(delivery, never()).submit(anyLong(), anyLong(), anyString(), anyString(), any());
        service.reply(1L, 10L, "actor-card", "accept", "{}", 70L);
        verify(delivery).submit(1L, 10L, "actor-card", "accept", "{}");
        assertEquals(70L, active.getSubmittedUserId());
    }

    /** When a multi-question card returns only the answered fields, the frontend can no longer block it; the server must reject before settling to a terminal state. */
    @Test
    void partialAcceptIsRejectedBeforeDurableAnswer() {
        when(dao.findByRequestId(1L, 10L, "schema-card")).thenReturn(negotiated("schema-card", MULTI_SCHEMA));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        BizException error = assertThrows(BizException.class, () ->
                service.reply(1L, 10L, "schema-card", "accept", "{\"q0\":\"a\"}"));

        assertEquals("10001", error.getCode());
        assertEquals("conversation.elicitation_required_answers_missing", error.getMessageKey());
        verify(delivery, never()).submit(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    @Test
    void completeAcceptPassesSchemaCheckAndIsSubmitted() {
        when(dao.findByRequestId(1L, 10L, "schema-card")).thenReturn(negotiated("schema-card", MULTI_SCHEMA));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        service.reply(1L, 10L, "schema-card", "accept",
                "{\"q0\":\"a\",\"q1\":[\"x\"],\"q2\":\"opt\"}");

        verify(delivery).submit(1L, 10L, "schema-card", "accept",
                "{\"q0\":\"a\",\"q1\":[\"x\"],\"q2\":\"opt\"}");
    }

    @Test
    void unknownAnswerFieldIsRejected() {
        when(dao.findByRequestId(1L, 10L, "schema-card")).thenReturn(negotiated("schema-card", MULTI_SCHEMA));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        BizException error = assertThrows(BizException.class, () -> service.reply(1L, 10L,
                "schema-card", "accept", "{\"q0\":\"a\",\"q1\":[\"x\"],\"nope\":\"x\"}"));

        assertEquals("conversation.elicitation_unknown_answer_field", error.getMessageKey());
        assertEquals("nope", error.getMessageArgs()[0]);
        verify(delivery, never()).submit(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    @Test
    void wrongAnswerTypeIsRejected() {
        when(dao.findByRequestId(1L, 10L, "schema-card"))
                .thenReturn(negotiated("schema-card", "{\"type\":\"object\",\"properties\":"
                        + "{\"q0\":{\"type\":\"string\"},\"flag\":{\"type\":\"boolean\"}},\"required\":[\"q0\"]}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        BizException error = assertThrows(BizException.class, () -> service.reply(1L, 10L,
                "schema-card", "accept", "{\"q0\":\"a\",\"flag\":\"yes\"}"));

        assertEquals("conversation.elicitation_answer_type_invalid", error.getMessageKey());
        assertEquals("flag", error.getMessageArgs()[0]);
        verify(delivery, never()).submit(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    /** Legacy cards have no properties: keep only the "is a JSON object" check; a missing schema must not reject the answer. */
    @Test
    void schemaWithoutPropertiesKeepsObjectOnlyCheck() {
        when(dao.findByRequestId(1L, 10L, "legacy-card"))
                .thenReturn(negotiated("legacy-card", "{\"type\":\"object\"}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        service.reply(1L, 10L, "legacy-card", "accept", "{\"anything\":1}");

        verify(delivery).submit(1L, 10L, "legacy-card", "accept", "{\"anything\":1}");
    }

    /** The frontend degrades inexpressible fields to a JSON text box and returns them expanded; they must not be rejected as unknown fields. */
    @Test
    void degradedJsonFieldKeepsObjectOnlyCheck() {
        when(dao.findByRequestId(1L, 10L, "degraded-card")).thenReturn(negotiated("degraded-card",
                "{\"type\":\"object\",\"properties\":{\"nested\":{\"type\":\"object\"}},\"required\":[\"nested\"]}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        service.reply(1L, 10L, "degraded-card", "accept", "{\"inner\":\"v\"}");

        verify(delivery).submit(1L, 10L, "degraded-card", "accept", "{\"inner\":\"v\"}");
    }

    /** When the persisted schema is not valid JSON there is no constraint to rely on; that must not reject the answer. */
    @Test
    void unparsableSchemaKeepsObjectOnlyCheck() {
        when(dao.findByRequestId(1L, 10L, "broken-card")).thenReturn(negotiated("broken-card", "not-json"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        service.reply(1L, 10L, "broken-card", "accept", "{\"a\":1}");

        verify(delivery).submit(1L, 10L, "broken-card", "accept", "{\"a\":1}");
    }

    /** Arrays without enumerable options degrade to a JSON text box; the returned content no longer maps one-to-one to the declared fields. */
    @Test
    void arrayWithoutOptionsKeepsObjectOnlyCheck() {
        when(dao.findByRequestId(1L, 10L, "free-array"))
                .thenReturn(negotiated("free-array", "{\"type\":\"object\",\"properties\":"
                        + "{\"tags\":{\"type\":\"array\"}},\"required\":[\"tags\"]}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        service.reply(1L, 10L, "free-array", "accept", "{\"x\":1}");

        verify(delivery).submit(1L, 10L, "free-array", "accept", "{\"x\":1}");
    }

    @Test
    void integerAndArrayElementTypesAreEnforced() {
        String schema = "{\"type\":\"object\",\"properties\":{\"age\":{\"type\":\"integer\"},"
                + "\"tags\":{\"type\":\"array\",\"items\":{\"enum\":[\"a\"]}}}}";
        when(dao.findByRequestId(1L, 10L, "typed-card")).thenReturn(negotiated("typed-card", schema));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        BizException nonInteger = assertThrows(BizException.class, () ->
                service.reply(1L, 10L, "typed-card", "accept", "{\"age\":1.5}"));
        assertEquals("conversation.elicitation_answer_type_invalid", nonInteger.getMessageKey());
        BizException nonStringItem = assertThrows(BizException.class, () ->
                service.reply(1L, 10L, "typed-card", "accept", "{\"tags\":[1]}"));
        assertEquals("conversation.elicitation_answer_type_invalid", nonStringItem.getMessageKey());
        service.reply(1L, 10L, "typed-card", "accept", "{\"age\":2,\"tags\":[\"a\"]}");
        verify(delivery).submit(1L, 10L, "typed-card", "accept", "{\"age\":2,\"tags\":[\"a\"]}");
        verify(delivery, never()).submit(eq(1L), eq(10L), eq("typed-card"), eq("accept"), eq("{\"age\":1.5}"));
    }

    @Test
    void blankNullAndEmptyListRequiredValuesAreRejected() {
        when(dao.findByRequestId(1L, 10L, "blank-card")).thenReturn(negotiated("blank-card", MULTI_SCHEMA));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        for (String answer : new String[]{
                "{\"q0\":\"  \",\"q1\":[\"x\"]}",
                "{\"q0\":null,\"q1\":[\"x\"]}",
                "{\"q0\":\"a\",\"q1\":[]}"}) {
            BizException error = assertThrows(BizException.class, () ->
                    service.reply(1L, 10L, "blank-card", "accept", answer));
            assertEquals("conversation.elicitation_required_answers_missing", error.getMessageKey());
        }
        verify(delivery, never()).submit(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    /** A blank schema and empty properties both land in the "no constraint to rely on" branch. */
    @Test
    void blankSchemaAndEmptyPropertiesKeepObjectOnlyCheck() {
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);
        when(dao.findByRequestId(1L, 10L, "blank-schema")).thenReturn(negotiated("blank-schema", " "));
        when(dao.findByRequestId(1L, 10L, "empty-props"))
                .thenReturn(negotiated("empty-props", "{\"type\":\"object\",\"properties\":{}}"));

        service.reply(1L, 10L, "blank-schema", "accept", "{\"x\":1}");
        service.reply(1L, 10L, "empty-props", "accept", "{\"x\":1}");

        verify(delivery).submit(1L, 10L, "blank-schema", "accept", "{\"x\":1}");
        verify(delivery).submit(1L, 10L, "empty-props", "accept", "{\"x\":1}");
    }

    /** When a declared item is not a JSON Schema object, strict validation is likewise impossible (returned content cannot be matched to declared fields). */
    @Test
    void nonObjectPropertyDeclarationKeepsObjectOnlyCheck() {
        when(dao.findByRequestId(1L, 10L, "odd-card"))
                .thenReturn(negotiated("odd-card", "{\"type\":\"object\",\"properties\":{\"q0\":\"oops\"}}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        service.reply(1L, 10L, "odd-card", "accept", "{\"x\":1}");

        verify(delivery).submit(1L, 10L, "odd-card", "accept", "{\"x\":1}");
    }

    /** Legacy multi-choice payloads that put options in items.oneOf must also participate in strict validation. */
    @Test
    void arrayWithOneOfOptionsIsValidated() {
        when(dao.findByRequestId(1L, 10L, "oneof-card")).thenReturn(negotiated("oneof-card",
                "{\"type\":\"object\",\"properties\":{\"tags\":{\"type\":\"array\","
                        + "\"items\":{\"oneOf\":[{\"const\":\"a\"}]}}},\"required\":[\"tags\"]}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        BizException error = assertThrows(BizException.class, () ->
                service.reply(1L, 10L, "oneof-card", "accept", "{\"tags\":\"a\"}"));
        assertEquals("conversation.elicitation_answer_type_invalid", error.getMessageKey());
        service.reply(1L, 10L, "oneof-card", "accept", "{\"tags\":[\"a\"]}");
        verify(delivery).submit(1L, 10L, "oneof-card", "accept", "{\"tags\":[\"a\"]}");
    }

    @Test
    void numberTypeIsEnforced() {
        when(dao.findByRequestId(1L, 10L, "number-card")).thenReturn(negotiated("number-card",
                "{\"type\":\"object\",\"properties\":{\"amount\":{\"type\":\"number\"}}}"));
        var delivery = mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);

        BizException error = assertThrows(BizException.class, () ->
                service.reply(1L, 10L, "number-card", "accept", "{\"amount\":\"1\"}"));
        assertEquals("conversation.elicitation_answer_type_invalid", error.getMessageKey());
        service.reply(1L, 10L, "number-card", "accept", "{\"amount\":1.5}");
        verify(delivery).submit(1L, 10L, "number-card", "accept", "{\"amount\":1.5}");
    }

    @Test
    void legacyPathRejectsPartialAnswerBeforeSettling() {
        var record = pending("schema-legacy", 100L);
        record.setSchemaJson(MULTI_SCHEMA);
        when(dao.findByRequestId(1L, 10L, "schema-legacy")).thenReturn(record);

        BizException error = assertThrows(BizException.class, () ->
                service.reply(1L, 10L, "schema-legacy", "accept", "{\"q0\":\"a\"}"));

        assertEquals("conversation.elicitation_required_answers_missing", error.getMessageKey());
        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
        verifyNoFrameSent();
    }

    private static final String MULTI_SCHEMA = "{\"type\":\"object\",\"properties\":{"
            + "\"q0\":{\"type\":\"string\"},\"q1\":{\"type\":\"array\",\"items\":{\"anyOf\":[{\"const\":\"x\"}]}},"
            + "\"q2\":{\"type\":\"string\"}},\"required\":[\"q0\",\"q1\"]}";

    private AgentConversationElicitationDO negotiated(String requestId, String schemaJson) {
        var record = pending(requestId, 100L);
        record.setAnswerProtocolVersion(1);
        record.setSchemaJson(schemaJson);
        return record;
    }

    @BeforeEach
    void setUp() {
        dao = mock(AgentConversationElicitationDao.class);
        convDao = mock(AgentConversationDao.class);
        transport = mock(ConversationTransport.class);
        runtimePresence = mock(ConversationRuntimePresence.class);
        turnDao = mock(AgentConversationTurnDao.class);
        browserEventPublisher = mock(ConversationBrowserEventPublisher.class);
        service = new ConversationElicitationService(dao, convDao, transport, runtimePresence,
                turnDao);
        service.setBrowserEventPublisher(browserEventPublisher);
        when(convDao.findById(1L, 10L)).thenReturn(conversation());
        when(runtimePresence.isExecutorOnline(9L)).thenReturn(true);
        when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(turn("IN", "PROCESSING"));
        when(turnDao.findByConversationTurnForUpdate(anyLong(),anyLong(),anyLong())).thenAnswer(invocation ->
                turnDao.findByConversationTurn(invocation.getArgument(0),invocation.getArgument(1),invocation.getArgument(2)));
    }

    private AgentConversationTurnDO turn(String direction, String status) {
        AgentConversationTurnDO turn = new AgentConversationTurnDO();
        turn.setId(100L);
        turn.setTenantId(1L);
        turn.setConversationId(10L);
        turn.setDirection(direction);
        turn.setStatus(status);
        return turn;
    }

    private AgentConversationDO conversation() {
        AgentConversationDO conv = new AgentConversationDO();
        conv.setId(10L);
        conv.setTenantId(1L);
        conv.setExecutorId(9L);
        return conv;
    }

    private String openedPayload(String requestId) {
        return "{\"type\":\"acp_elicitation\",\"data\":{\"requestId\":\"" + requestId
                + "\",\"mode\":\"form\",\"message\":\"pick\",\"toolCallId\":\"call_1\","
                + "\"requestedSchema\":{\"type\":\"object\"}}}";
    }

    /**
     * Payload shape of one elicitation carrying multiple questions: the questions live together in the
     * requestedSchema.properties JSON object, and key order is the question order the user should see
     * (the table has no order/seq column).
     */
    private String multiQuestionPayload(String requestId) {
        return "{\"type\":\"acp_elicitation\",\"data\":{\"requestId\":\"" + requestId
                + "\",\"mode\":\"form\",\"message\":\"Please confirm the following questions\","
                + "\"requestedSchema\":{\"type\":\"object\",\"title\":\"Requirement clarification\","
                + "\"properties\":{"
                + "\"verify\":{\"type\":\"string\",\"title\":\"Verification method\"},"
                + "\"collab\":{\"type\":\"string\",\"title\":\"Collaboration mode\"},"
                + "\"deploy\":{\"type\":\"string\",\"title\":\"Deployment environment\"},"
                + "\"scope\":{\"type\":\"string\",\"title\":\"Impact scope\"},"
                + "\"owner\":{\"type\":\"string\",\"title\":\"Owner\"}},"
                + "\"required\":[\"verify\"]}}}";
    }

    /**
     * Assert question key order in the persisted raw text. Deliberately not parsing it back for
     * comparison: the parser's own reordering would mask the problem, and this text in the database is
     * the only order information the refresh / recovery path can get.
     */
    private static void assertQuestionOrder(String schemaJson, String... expected) {
        int previous = -1;
        for (String key : expected) {
            int at = schemaJson.indexOf("\"" + key + "\":");
            assertTrue(at > previous, "Wrong order for question " + key + ": " + schemaJson);
            previous = at;
        }
    }

    private String captureOpenedSchemaJson() {
        ArgumentCaptor<AgentConversationElicitationDO> captor =
                ArgumentCaptor.forClass(AgentConversationElicitationDO.class);
        verify(dao).insertIfAbsent(captor.capture());
        return captor.getValue().getSchemaJson();
    }

    /** The caller's two-step contract: persist state inside the transaction, emit side effects only after commit. */
    private void cancelTurn(ConversationElicitationService target) {
        target.notifyCanceled(target.settlePendingForTurn(1L, 10L, 100L));
    }

    private AgentConversationElicitationDO pending(String requestId, long turnId) {
        AgentConversationElicitationDO record = new AgentConversationElicitationDO();
        record.setTenantId(1L);
        record.setConversationId(10L);
        record.setTurnId(turnId);
        record.setId(turnId);
        record.setRequestId(requestId);
        record.setMode("form");
        record.setStatus("PENDING");
        return record;
    }

    /** S1: an uplink event should persist one PENDING record with the schema stored verbatim. */
    @Test
    void opensPendingRecordFromEvent() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation", openedPayload("req-1"));

        ArgumentCaptor<AgentConversationElicitationDO> captor =
                ArgumentCaptor.forClass(AgentConversationElicitationDO.class);
        verify(dao).insertIfAbsent(captor.capture());
        AgentConversationElicitationDO saved = captor.getValue();
        assertEquals("req-1", saved.getRequestId());
        assertEquals("PENDING", saved.getStatus());
        assertEquals("form", saved.getMode());
        assertEquals("pick", saved.getMessage());
        assertEquals(1L, saved.getTenantId());
        assertEquals(10L, saved.getConversationId());
        assertEquals(100L, saved.getTurnId());
        assertTrue(saved.getSchemaJson().contains("\"type\":\"object\""));
    }

    /**
     * Work item 53308: the multiple questions of one elicitation must be persisted in the order the
     * agent sent them. The table has no order/seq column; the key order of schema_json is the only
     * order source for the refresh / recovery path, and once it is scrambled the user sees scrambled
     * questions.
     */
    @Test
    void persistsMultiQuestionSchemaInSentOrder() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation", multiQuestionPayload("req-1"));

        assertQuestionOrder(captureOpenedSchemaJson(),
                "verify", "collab", "deploy", "scope", "owner");
    }

    /**
     * Key order must also be stable: hash-bucket order varies with the key set and insertion history,
     * so the same payload persisted at different times could get different orders, and the question
     * order the user sees would differ on every refresh.
     */
    @Test
    void persistsSameQuestionOrderOnEveryDelivery() {
        for (int i = 0; i < 20; i++) {
            service.onEvent(1L, 10L, 100L, "acp_elicitation", multiQuestionPayload("req-" + i));
        }

        ArgumentCaptor<AgentConversationElicitationDO> captor =
                ArgumentCaptor.forClass(AgentConversationElicitationDO.class);
        verify(dao, times(20)).insertIfAbsent(captor.capture());
        for (AgentConversationElicitationDO saved : captor.getAllValues()) {
            assertQuestionOrder(saved.getSchemaJson(),
                    "verify", "collab", "deploy", "scope", "owner");
        }
    }

    /** Single-question cards are the existing main path; the order-preserving change must not deform their persisted schema. */
    @Test
    void persistsSingleQuestionSchemaUnchanged() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation",
                "{\"type\":\"acp_elicitation\",\"data\":{\"requestId\":\"req-1\",\"mode\":\"form\","
                        + "\"message\":\"pick\",\"requestedSchema\":{\"type\":\"object\","
                        + "\"properties\":{\"only\":{\"type\":\"string\",\"title\":\"Verification method\"}}}}}");

        String schemaJson = captureOpenedSchemaJson();
        assertQuestionOrder(schemaJson, "only");
        assertTrue(schemaJson.contains("\"type\":\"object\""), schemaJson);
        assertTrue(schemaJson.contains("\"title\":\"Verification method\""), schemaJson);
    }

    /** Fall back to form when mode is missing or blank: the column is NOT NULL, and inserting an empty value would error outright. */
    @Test
    void opensWithDefaultModeWhenRuntimeOmitsIt() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation",
                "{\"data\":{\"requestId\":\"req-1\",\"requestedSchema\":{}}}");
        service.onEvent(1L, 10L, 100L, "acp_elicitation",
                "{\"data\":{\"requestId\":\"req-2\",\"mode\":\"  \"}}");

        ArgumentCaptor<AgentConversationElicitationDO> captor =
                ArgumentCaptor.forClass(AgentConversationElicitationDO.class);
        verify(dao, times(2)).insertIfAbsent(captor.capture());
        assertEquals("form", captor.getAllValues().get(0).getMode());
        assertEquals("form", captor.getAllValues().get(1).getMode());
    }

    /** The message column is VARCHAR(1024) and the Agent's question text length is uncontrolled; it must be truncated or the insert fails outright. */
    @Test
    void truncatesOverlongMessageToFitColumn() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation",
                "{\"data\":{\"requestId\":\"req-1\",\"message\":\"" + "x".repeat(2000) + "\"}}");

        ArgumentCaptor<AgentConversationElicitationDO> captor =
                ArgumentCaptor.forClass(AgentConversationElicitationDO.class);
        verify(dao).insertIfAbsent(captor.capture());
        assertEquals(1024, captor.getValue().getMessage().length());
    }

    /** S2: duplicate arrivals of the same event from shard redelivery must be idempotent. */
    @Test
    void openIsIdempotentAcrossRedelivery() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation", openedPayload("req-1"));
        service.onEvent(1L, 10L, 100L, "acp_elicitation", openedPayload("req-1"));

        // Idempotency is guaranteed by the DAO's INSERT IGNORE + unique key; the service does no extra
        // query, avoiding one more DB round trip on the event hot path.
        verify(dao, times(2)).insertIfAbsent(any());
        verify(dao, never()).findByRequestId(anyLong(), anyLong(), anyString());
    }

    /** S3: the resolved event returned by the executor should push the record to a terminal state. */
    @Test
    void resolvedEventSettlesRecord() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation_resolved",
                "{\"type\":\"acp_elicitation_resolved\",\"data\":{\"requestId\":\"req-1\","
                        + "\"action\":\"accept\"}}");

        // answerJson passes null: the answer was already persisted by reply(); resolved is only the
        // executor's confirmation echo and must not wipe the answer in the database (losing the PENDING
        // transition naturally prevents overwriting).
        verify(dao).settleIfPending(eq(1L), eq(10L), eq("req-1"), eq("ANSWERED"), isNull());
    }

    @Test
    void resolvedEventMapsDeclineAndCancelToTheirOwnTerminalStatus() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation_resolved",
                "{\"data\":{\"requestId\":\"req-1\",\"action\":\"decline\"}}");
        service.onEvent(1L, 10L, 100L, "acp_elicitation_resolved",
                "{\"data\":{\"requestId\":\"req-2\",\"action\":\"cancel\"}}");

        verify(dao).settleIfPending(1L, 10L, "req-1", "DECLINED", null);
        verify(dao).settleIfPending(1L, 10L, "req-2", "CANCELED", null);
    }

    @Test
    void resolvedEventWithUnknownActionIsIgnored() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation_resolved",
                "{\"data\":{\"requestId\":\"req-1\",\"action\":\"weird\"}}");

        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    /** The event hot path must not break the whole event stream over one dirty record; log a warn only. */
    @Test
    void malformedEventPayloadIsToleratedWithoutThrowing() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation", "not json at all");
        service.onEvent(1L, 10L, 100L, "acp_elicitation", "{\"type\":\"acp_elicitation\"}");
        service.onEvent(1L, 10L, 100L, "acp_elicitation", "{\"data\":{\"mode\":\"form\"}}");
        service.onEvent(1L, 10L, 100L, "acp_elicitation", "{\"data\":{\"requestId\":\"  \"}}");
        service.onEvent(1L, 10L, 100L, "acp_elicitation", null);

        verify(dao, never()).insertIfAbsent(any());
        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    /** New event types may appear under the acp_elicitation prefix in the future; let unknown ones pass instead of guessing semantics. */
    @Test
    void unknownElicitationEventTypeIsIgnored() {
        service.onEvent(1L, 10L, 100L, "acp_elicitation_future",
                "{\"data\":{\"requestId\":\"req-1\"}}");

        verify(dao, never()).insertIfAbsent(any());
        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
    }

    /** S4: answer submission persists the answer and dispatches the REPLY frame. */
    @Test
    void replyPersistsAnswerAndDispatchesFrame() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);

        service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}");

        verify(dao).settleIfPending(1L, 10L, "req-1", "ANSWERED", "{\"q0\":\"A\"}");
        verify(transport).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-1"), eq("accept"), eq("{\"q0\":\"A\"}"));
    }

    /** S5: non-PENDING records reject answers and dispatch no frame (otherwise the executor would receive an orphan answer). */
    @Test
    void replyRejectsNonPendingRecord() {
        AgentConversationElicitationDO answered = pending("req-1", 100L);
        answered.setStatus("ANSWERED");
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(answered);

        assertThrows(BizException.class, () -> service.reply(1L, 10L, "req-1", "accept", "{}"));
        verifyNoFrameSent();
    }

    /** S6: reject when the requestId does not belong to this conversation (findByRequestId is scoped by conversationId). */
    @Test
    void replyRejectsUnknownRequest() {
        when(dao.findByRequestId(1L, 10L, "nope")).thenReturn(null);

        assertThrows(BizException.class, () -> service.reply(1L, 10L, "nope", "accept", "{}"));
        verifyNoFrameSent();
    }

    /** S7: reject first when the executor is offline, so the card is not flipped to ANSWERED with nobody receiving the answer. */
    @Test
    void replyRejectsWhenRuntimeOffline() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(runtimePresence.isExecutorOnline(9L)).thenReturn(false);

        IllegalStateException failure = assertThrows(IllegalStateException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));

        assertEquals("RUNTIME_OFFLINE", failure.getMessage());
        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
        verifyNoFrameSent();
    }

    /** The answer-side dual of S11: losing the state transition means the expiry task got there first; no frame may be dispatched. */
    @Test
    void replyRejectsWhenStateTransitionLostToConcurrentSettle() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(0);

        assertThrows(BizException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));
        verifyNoFrameSent();
    }

    /**
     * A delivery failure must compensate the state back to PENDING and throw to the caller: otherwise
     * the card stays ANSWERED, the user gets an error but can never answer again, and the answer is
     * permanently lost.
     */
    @Test
    void replyRestoresPendingWhenDeliveryFails() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);
        org.mockito.Mockito.doThrow(new IllegalStateException("RUNTIME_OFFLINE"))
                .when(transport).sendElicitationReply(any(), anyLong(), anyString(), anyString(), any());

        assertThrows(IllegalStateException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));

        verify(dao).restorePendingIfStatus(1L, 10L, "req-1", "ANSWERED");
    }

    /** After compensating back to PENDING, answering again must actually work, otherwise the compensation is meaningless. */
    @Test
    void replySucceedsOnRetryAfterDeliveryFailureRestoredPending() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);
        when(dao.restorePendingIfStatus(1L, 10L, "req-1", "ANSWERED")).thenReturn(1);
        org.mockito.Mockito.doThrow(new IllegalStateException("RUNTIME_OFFLINE"))
                .doNothing()
                .when(transport).sendElicitationReply(any(), anyLong(), anyString(), anyString(), any());

        assertThrows(IllegalStateException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));
        service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}");

        verify(dao, times(2)).settleIfPending(1L, 10L, "req-1", "ANSWERED", "{\"q0\":\"A\"}");
        verify(transport, times(2)).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-1"), eq("accept"), eq("{\"q0\":\"A\"}"));
    }

    /**
     * Once the turn has ended, the executor-side pending JSON-RPC request is long gone and the answer
     * would fall into a black hole; reject before settling to a terminal state.
     */
    @Test
    void replyRejectsWhenOwningTurnIsNoLongerProcessing() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        for (String status : List.of("SUCCESS", "FAILED", "CANCELED", "QUEUED")) {
            when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(turn("IN", status));
            assertThrows(BizException.class,
                    () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"),
                    "should reject " + status);
        }

        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
        verifyNoFrameSent();
    }

    @Test
    void replyRejectsWhenOwningTurnIsGone() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(null);

        assertThrows(BizException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));

        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
        verifyNoFrameSent();
    }

    @Test
    void replyRejectsUnsupportedAction() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));

        // cancel is a server-internal cancellation linkage action; direct user submissions are not accepted.
        assertThrows(BizException.class, () -> service.reply(1L, 10L, "req-1", "cancel", null));
        assertThrows(BizException.class, () -> service.reply(1L, 10L, "req-1", "", null));
        verifyNoFrameSent();
    }

    /** accept must carry an answer, otherwise the executor would hand an empty form back to the Agent. */
    @Test
    void replyRejectsAcceptWithoutContent() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));

        assertThrows(BizException.class, () -> service.reply(1L, 10L, "req-1", "accept", null));
        assertThrows(BizException.class, () -> service.reply(1L, 10L, "req-1", "accept", "  "));
        verifyNoFrameSent();
    }

    @Test
    void replyRejectsNonObjectContent() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));

        // content must be a JSON object: frame construction puts it under the content key; arrays, bare
        // scalars, literal null and malformed strings all blow up at delivery time, when the card has
        // already been flipped to ANSWERED.
        for (String bad : List.of("[1,2]", "\"just a string\"", "42", "null", "{oops")) {
            assertThrows(BizException.class,
                    () -> service.reply(1L, 10L, "req-1", "accept", bad), "should reject " + bad);
        }
        verifyNoFrameSent();
    }

    /** When the conversation is deleted or never bound to an executor, the answer has nowhere to go; treat it as offline. */
    @Test
    void replyRejectsWhenConversationOrExecutorMissing() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(convDao.findById(1L, 10L)).thenReturn(null);

        assertThrows(IllegalStateException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));

        AgentConversationDO unbound = new AgentConversationDO();
        unbound.setId(10L);
        unbound.setTenantId(1L);
        when(convDao.findById(1L, 10L)).thenReturn(unbound);

        assertThrows(IllegalStateException.class,
                () -> service.reply(1L, 10L, "req-1", "accept", "{\"q0\":\"A\"}"));

        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
        verifyNoFrameSent();
    }

    /** S8: decline carries no answer. */
    @Test
    void declineCarriesNoAnswer() {
        when(dao.findByRequestId(1L, 10L, "req-1")).thenReturn(pending("req-1", 100L));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);

        service.reply(1L, 10L, "req-1", "decline", "{\"q0\":\"ignored\"}");

        verify(dao).settleIfPending(1L, 10L, "req-1", "DECLINED", null);
        verify(transport).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-1"), eq("decline"), isNull());
    }

    /** S9: on turn cancellation every PENDING card must receive cancel; ACP requires pending requests to reach a terminal state. */
    @Test
    void cancelTurnCancelsEveryPendingCard() {
        when(dao.listPendingByTurn(1L, 100L))
                .thenReturn(List.of(pending("req-1", 100L), pending("req-2", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);

        cancelTurn(service);

        verify(dao).settleIfPending(1L, 10L, "req-1", "CANCELED", null);
        verify(dao).settleIfPending(1L, 10L, "req-2", "CANCELED", null);
        verify(transport).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-1"), eq("cancel"), isNull());
        verify(transport).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-2"), eq("cancel"), isNull());
    }

    @Test
    void cancelTurnSkipsCardsLostToConcurrentReply() {
        when(dao.listPendingByTurn(1L, 100L)).thenReturn(List.of(pending("req-1", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(0);

        cancelTurn(service);

        verifyNoFrameSent();
    }

    /** The cancel path must not abandon the remaining cards because one delivery failed: the turn cancellation proceeds right after. */
    @Test
    void cancelTurnContinuesAfterOneDeliveryFailure() {
        when(dao.listPendingByTurn(1L, 100L))
                .thenReturn(List.of(pending("req-1", 100L), pending("req-2", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);
        org.mockito.Mockito.doThrow(new IllegalStateException("ws down"))
                .when(transport).sendElicitationReply(any(), eq(100L), eq("req-1"), anyString(), any());

        cancelTurn(service);

        verify(transport).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-2"), eq("cancel"), isNull());
    }

    @Test
    void cancelTurnIsNoopWhenNothingPending() {
        when(dao.listPendingByTurn(1L, 100L)).thenReturn(List.of());

        cancelTurn(service);

        verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
        verify(convDao, never()).findById(anyLong(), anyLong());
    }

    /**
     * The state transition must be runnable on its own without any non-rollbackable side effects —
     * callers invoke it inside a transaction, and after a rollback the card returns to PENDING; if the
     * cancel frame had already gone to the executor here, a later user answer would be accepted by the
     * server but never delivered.
     */
    @Test
    void settlePendingForTurnWritesStateWithoutSideEffects() {
        when(dao.listPendingByTurn(1L, 100L)).thenReturn(List.of(pending("req-1", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);

        List<AgentConversationElicitationDO> settled = service.settlePendingForTurn(1L, 10L, 100L);

        assertEquals(1, settled.size());
        assertEquals("req-1", settled.get(0).getRequestId());
        verify(dao).settleIfPending(1L, 10L, "req-1", "CANCELED", null);
        verifyNoFrameSent();
        verify(browserEventPublisher, never()).publishServerEvent(anyLong(), anyLong(), anyLong(),
                anyString(), anyString());
    }

    /** Only winners of the state transition enter the return value; otherwise a contradictory action would be sent after commit for an already-answered card. */
    @Test
    void settlePendingForTurnExcludesCardsLostToConcurrentReply() {
        when(dao.listPendingByTurn(1L, 100L))
                .thenReturn(List.of(pending("req-1", 100L), pending("req-2", 100L)));
        when(dao.settleIfPending(1L, 10L, "req-1", "CANCELED", null)).thenReturn(0);
        when(dao.settleIfPending(1L, 10L, "req-2", "CANCELED", null)).thenReturn(1);

        List<AgentConversationElicitationDO> settled = service.settlePendingForTurn(1L, 10L, 100L);

        assertEquals(1, settled.size());
        assertEquals("req-2", settled.get(0).getRequestId());
    }

    @Test
    void legacyExpiryDelegatesToTheSameCoordinatorWithoutAnAnswer() {
        var question = pending("req-1",100L);
        when(dao.listPendingOlderThan(any(Date.class),anyLong(),anyInt())).thenReturn(List.of(question));
        var delivery=mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);
        service.expirePending(new Date(),50);
        verify(delivery).expireQuestion(eq(question),any());
        verifyNoFrameSent();
    }

    @Test
    void fullPageOfUnprovableCandidatesDoesNotStarveLaterDueQuestion() {
        var all=new java.util.ArrayList<AgentConversationElicitationDO>();
        for(long id=1;id<=201;id++) { var q=pending("q"+id,id);q.setId(id);all.add(q); }
        when(dao.listPendingOlderThan(any(),anyLong(),anyInt())).thenAnswer(invocation->all.stream().filter(q->q.getId()>(long)invocation.getArgument(1)).limit((int)invocation.getArgument(2)).toList());
        var delivery=mock(ConversationAnswerDeliveryService.class);
        service.setAnswerDeliveryService(delivery);
        service.expirePending(new Date(),200);service.expirePending(new Date(),200);
        verify(delivery).expireQuestion(eq(all.get(200)),any());
        service.expirePending(new Date(),200);
        verify(delivery,times(2)).expireQuestion(eq(all.getFirst()),any());
        verify(dao,times(2)).listPendingOlderThan(any(),eq(0L),eq(200));
        verify(dao).listPendingOlderThan(any(),eq(200L),eq(200));
    }

    @Test
    void expiryIsNoopWhenNothingStale() {
        when(dao.listPendingOlderThan(any(Date.class),anyLong(),anyInt())).thenReturn(List.of());
        service.expirePending(new Date(),50);
        verify(dao,never()).settleIfPending(anyLong(),anyLong(),anyString(),anyString(),any());
    }

    @Test
    void expiryFailureDoesNotSkipRemainingCandidates() {
        var first=pending("first",100L); var second=pending("second",200L);
        when(dao.listPendingOlderThan(any(),anyLong(),anyInt())).thenReturn(List.of(first,second));
        var delivery=mock(ConversationAnswerDeliveryService.class);
        when(delivery.expireQuestion(eq(first),any())).thenThrow(new IllegalStateException("retry later"));
        service.setAnswerDeliveryService(delivery);
        service.expirePending(new Date(),50);
        verify(delivery).expireQuestion(eq(second),any()); verifyNoFrameSent();
    }

    @Test
    void expiryPushesTruthfulStatusToBrowserWithoutRuntimeAnswer() {
        var expired=pending("req-1",100L); expired.setStatus("EXPIRED");
        service.notifySystemStopped(List.of(expired));
        ArgumentCaptor<String> payload=ArgumentCaptor.forClass(String.class);
        verify(browserEventPublisher).publishCommittedServerEvent(eq(1L),eq(10L),eq(100L),eq("acp_elicitation_resolved"),payload.capture());
        assertTrue(payload.getValue().contains("\"status\":\"EXPIRED\""));
        assertTrue(payload.getValue().contains("\"action\":\"cancel\""));
        verifyNoFrameSent();
    }

    @Test
    void cancelPushesResolvedEventToBrowser() {
        when(dao.listPendingByTurn(1L, 100L)).thenReturn(List.of(pending("req-1", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);

        cancelTurn(service);

        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(browserEventPublisher).publishServerEvent(eq(1L), eq(10L), eq(100L),
                eq("acp_elicitation_resolved"), payload.capture());
        assertTrue(payload.getValue().contains("\"action\":\"cancel\""), payload.getValue());
    }

    /** Losing the state transition means someone else already settled the card; do not push a contradictory terminal state. */
    @Test
    void noBrowserPushWhenTransitionLostToConcurrentWinner() {
        when(dao.listPendingByTurn(1L, 100L)).thenReturn(List.of(pending("req-1", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(0);

        cancelTurn(service);

        verify(browserEventPublisher, never()).publishServerEvent(anyLong(), anyLong(), anyLong(),
                anyString(), anyString());
    }

    /** A browser push failure must not stall the remaining cards or the cancel flow. */
    @Test
    void browserPushFailureDoesNotStopRemainingCards() {
        when(dao.listPendingByTurn(1L, 100L))
                .thenReturn(List.of(pending("req-1", 100L), pending("req-2", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);
        org.mockito.Mockito.doThrow(new IllegalStateException("publisher down"))
                .when(browserEventPublisher).publishServerEvent(anyLong(), anyLong(), anyLong(),
                        anyString(), anyString());

        cancelTurn(service);

        verify(transport).sendElicitationReply(any(AgentConversationDO.class), eq(100L),
                eq("req-2"), eq("cancel"), isNull());
    }

    /** The event service is an optional injection (breaking the circular dependency with ConversationTurnEventService). */
    @Test
    void terminalStateSurvivesWithoutAnEventService() {
        ConversationElicitationService bare = new ConversationElicitationService(dao, convDao,
                transport, runtimePresence, turnDao);
        when(dao.listPendingByTurn(1L, 100L)).thenReturn(List.of(pending("req-1", 100L)));
        when(dao.settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any())).thenReturn(1);

        cancelTurn(bare);

        verify(dao).settleIfPending(1L, 10L, "req-1", "CANCELED", null);
    }

    /** Unresolved cards must be recoverable after a page refresh (the server side of F16). */
    @Test
    void listPendingDelegatesToDao() {
        when(dao.listPendingByConversation(1L, 10L)).thenReturn(List.of(pending("req-1", 100L)));

        List<AgentConversationElicitationDO> rows = service.listPending(1L, 10L);

        assertEquals(1, rows.size());
        assertEquals("req-1", rows.get(0).getRequestId());
    }

    private void verifyNoFrameSent() {
        verify(transport, never()).sendElicitationReply(any(), anyLong(), anyString(),
                anyString(), any());
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"missing", "settled", "action", "blank", "object", "turn", "concurrent"})
    void ownedGuardLocalizesWithoutChangingRawCodeCauseOrWriteOrder(String branch) {
        String requestId = "<b>raw-id</b>";
        AgentConversationElicitationDO card = pending(requestId, 100L);
        if ("settled".equals(branch)) card.setStatus("ANSWERED");
        if (!"missing".equals(branch)) when(dao.findByRequestId(1L, 10L, requestId)).thenReturn(card);
        if ("turn".equals(branch)) when(turnDao.findByConversationTurn(1L, 10L, 100L)).thenReturn(null);
        String action = "action".equals(branch) ? "<raw>" : "accept";
        String answer = "blank".equals(branch) ? " " : "object".equals(branch) ? "[]" : "{}";
        BizException error = assertThrows(BizException.class, () -> service.reply(1L, 10L, requestId, action, answer));
        String raw = switch(branch) {
            case "missing" -> "elicitation not found in this conversation: " + requestId;
            case "settled" -> "elicitation already settled: ANSWERED";
            case "action" -> "unsupported elicitation action: <raw>";
            case "blank" -> "elicitation answer is required";
            case "object" -> "elicitation answer must be a JSON object";
            case "turn" -> "elicitation turn is no longer processing: 100";
            default -> "elicitation was settled concurrently: " + requestId;
        };
        assertEquals(raw, error.getMessage());
        org.junit.jupiter.api.Assertions.assertNull(error.getCause());
        org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.US);
        try {
            var response = new com.aliyun.autowonder.common.web.GlobalExceptionHandler().handleBiz(error);
            assertEquals("missing".equals(branch) ? 200
                    : java.util.Set.of("action", "blank", "object").contains(branch) ? 400 : 409,
                    response.getStatusCodeValue());
            assertEquals(switch(branch) {
                case "missing" -> "Question not found in this conversation: " + requestId;
                case "settled" -> "This question has already been settled: ANSWERED";
                case "action" -> "Unsupported question action: <raw>";
                case "blank" -> "An answer is required.";
                case "object" -> "The answer must be a JSON object.";
                case "turn" -> "The question's turn is no longer processing: 100";
                default -> "This question was settled concurrently: " + requestId;
            }, response.getBody().getMessage());
            org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.SIMPLIFIED_CHINESE);
            assertEquals(switch(branch) {
                case "missing" -> "Question not found in this conversation: " + requestId;
                case "settled" -> "This question has already been settled: ANSWERED";
                case "action" -> "Unsupported question action: <raw>";
                case "blank" -> "An answer is required.";
                case "object" -> "The answer must be a JSON object.";
                case "turn" -> "The question's turn is no longer processing: 100";
                default -> "This question was settled concurrently: " + requestId;
            }, new com.aliyun.autowonder.common.web.GlobalExceptionHandler().handleBiz(error).getBody().getMessage());

        } finally { org.springframework.context.i18n.LocaleContextHolder.resetLocaleContext(); }
        verify(transport, never()).sendElicitationReply(any(), anyLong(), anyString(), anyString(), any());
        if (!"concurrent".equals(branch)) verify(dao, never()).settleIfPending(anyLong(), anyLong(), anyString(), anyString(), any());
    }

}
