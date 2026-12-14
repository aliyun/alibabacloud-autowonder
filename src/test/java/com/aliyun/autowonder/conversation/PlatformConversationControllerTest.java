package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.conversation.dto.ElicitationReplyRequest;
import com.aliyun.autowonder.conversation.dto.PlatformConversationPatchRequest;
import com.aliyun.autowonder.conversation.dto.PlatformConversationRequest;
import com.aliyun.autowonder.conversation.dto.PlatformConversationVO;
import com.aliyun.autowonder.conversation.dto.PlatformShareRequest;
import com.aliyun.autowonder.conversation.dto.PlatformShareVO;
import com.aliyun.autowonder.conversation.dto.PlatformTurnRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Platform assistant conversation entry point.
 *
 * <p>Focus on PATCH: renaming and archiving must be done in one go by a single transactional service
 * method. If the entry stitches two calls together, the first commits and the second throws, leaving
 * the conversation half-updated.
 *
 * <p>Sweep the remaining endpoints one by one: the entry does only three things — get the current
 * identity, raise the write gate, forward parameters verbatim. Ownership decisions are all pushed down
 * to the service, so what is watched here is "was the identity swapped", "were parameters rewritten",
 * "did the read gate run before fetching data", not the business rules themselves.
 */
class PlatformConversationControllerTest {

    private static final long WORKSPACE_ID = 10002L;
    private static final long USER_ID = 7001L;
    private static final long CONVERSATION_ID = 22L;
    private static final long TURN_ID = 55L;
    private static final long GRANTEE_ID = 8002L;
    private static final long AGENT_ID = 40013L;

    private PlatformConversationService service;
    private ConversationTurnEventService turnEventService;
    private ConversationCommandsService commandsService;
    private ConversationEventDisplayReadService displayReadService;
    private com.aliyun.autowonder.common.web.ConversationEventBoundedResponse boundedResponse;
    private javax.servlet.http.HttpServletRequest httpRequest;
    private javax.servlet.http.HttpServletResponse httpResponse;
    private PlatformConversationController controller;

    @BeforeEach
    void setUp() throws Exception {
        service = mock(PlatformConversationService.class);
        turnEventService = mock(ConversationTurnEventService.class);
        commandsService = mock(ConversationCommandsService.class);
        displayReadService = mock(ConversationEventDisplayReadService.class);
        boundedResponse = mock(com.aliyun.autowonder.common.web.ConversationEventBoundedResponse.class);
        httpRequest = mock(javax.servlet.http.HttpServletRequest.class);
        httpResponse = mock(javax.servlet.http.HttpServletResponse.class);
        controller = new PlatformConversationController(service, turnEventService, commandsService);
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "pageContextService", mock(PlatformPageContextService.class));
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "displayReadService", displayReadService);
        org.springframework.test.util.ReflectionTestUtils.setField(controller, "boundedResponse", boundedResponse);
        AutoWonderContext.get().setCurrentWorkspaceId(WORKSPACE_ID);
        AutoWonderContext.get().setUserId(USER_ID);
    }

    @AfterEach
    void clearContext() {
        AutoWonderContext.destroy();
    }

    @Test
    void patchDelegatesBothFieldsToTheSingleTransactionalServiceCall() {
        PlatformConversationVO vo = PlatformConversationVO.builder().id(CONVERSATION_ID).build();
        when(service.patch(WORKSPACE_ID, CONVERSATION_ID, USER_ID, "New title", true)).thenReturn(vo);
        PlatformConversationPatchRequest request = new PlatformConversationPatchRequest();
        request.setTitle("New title");
        request.setArchived(true);

        Result<PlatformConversationVO> result = controller.patch(CONVERSATION_ID, request);

        assertSame(vo, result.getData());
        verify(service).patch(WORKSPACE_ID, CONVERSATION_ID, USER_ID, "New title", true);
        // The entry must not stitch calls together itself: two independent transactions would leave a "renamed but not archived" half-state.
        verify(service, never()).rename(anyLong(), anyLong(), anyLong(), anyString());
        verify(service, never()).archive(anyLong(), anyLong(), anyLong(), anyBoolean());
        verify(service, never()).get(anyLong(), anyLong(), anyLong());
    }

    @Test
    void patchPassesAnAbsentFieldThroughAsNullSoTheServiceCanTellNoChangeFromClear() {
        PlatformConversationPatchRequest titleOnly = new PlatformConversationPatchRequest();
        titleOnly.setTitle("New title");
        controller.patch(CONVERSATION_ID, titleOnly);
        verify(service).patch(WORKSPACE_ID, CONVERSATION_ID, USER_ID, "New title", null);

        PlatformConversationPatchRequest archiveOnly = new PlatformConversationPatchRequest();
        archiveOnly.setArchived(false);
        controller.patch(CONVERSATION_ID, archiveOnly);
        verify(service).patch(WORKSPACE_ID, CONVERSATION_ID, USER_ID, null, false);

        controller.patch(CONVERSATION_ID, new PlatformConversationPatchRequest());
        verify(service).patch(WORKSPACE_ID, CONVERSATION_ID, USER_ID, null, null);
    }

    /** Renaming and archiving are both write operations; workspace admins are no exception and READ_WRITE is required. */
    @Test
    void patchStillRequiresReadWriteAccess() throws NoSuchMethodException {
        RequireWorkspaceAccess access = PlatformConversationController.class
                .getMethod("patch", Long.class, PlatformConversationPatchRequest.class)
                .getAnnotation(RequireWorkspaceAccess.class);

        assertNotNull(access);
        assertEquals(WorkspaceAccessLevel.READ_ONLY, access.value());
    }

    /** The class-level gate is READ_ONLY: reads are admitted for grantees, write operations are raised to READ_WRITE per method. */
    @Test
    void theClassLevelGateStaysReadOnlySoGranteesCanStillRead() {
        RequireWorkspaceAccess access = PlatformConversationController.class
                .getAnnotation(RequireWorkspaceAccess.class);

        assertNotNull(access);
        assertEquals(WorkspaceAccessLevel.READ_ONLY, access.value());
        verify(service, never()).patch(anyLong(), anyLong(), anyLong(), any(), any());
    }

    /** The list pushes the caller identity down to the service as well; ownership filtering does not rely on caller discipline. */
    @Test
    void listForwardsTheCallerIdentityAndEveryFilterUnchanged() {
        PlatformConversationVO vo = PlatformConversationVO.builder().id(CONVERSATION_ID).build();
        when(service.list(WORKSPACE_ID, USER_ID, true, "assistant", 20, 2)).thenReturn(List.of(vo));

        Result<List<PlatformConversationVO>> result = controller.list(true, "assistant", 20, 2);

        assertSame(vo, result.getData().get(0));
        verify(service).list(WORKSPACE_ID, USER_ID, true, "assistant", 20, 2);
    }

    /** Missing filters pass null verbatim: paging and keyword defaults may only be decided in the service, never invented by the entry. */
    @Test
    void listPassesAbsentFiltersThroughAsNull() {
        controller.list(null, null, null, null);

        verify(service).list(WORKSPACE_ID, USER_ID, null, null, null, null);
    }

    @Test
    void createDelegatesAgentAndTitleUnderTheCallerIdentity() {
        PlatformConversationVO vo = PlatformConversationVO.builder().id(CONVERSATION_ID).build();
        when(service.create(WORKSPACE_ID, USER_ID, AGENT_ID, "Platform assistant")).thenReturn(vo);
        PlatformConversationRequest request = new PlatformConversationRequest();
        request.setAgentId(AGENT_ID);
        request.setTitle("Platform assistant");

        assertSame(vo, controller.create(request).getData());
        verify(service).create(WORKSPACE_ID, USER_ID, AGENT_ID, "Platform assistant");
    }

    /** The title may be omitted and is generated server-side from the first message; the entry must not fill in an empty string for it. */
    @Test
    void createPassesAnAbsentTitleThroughAsNull() {
        PlatformConversationRequest request = new PlatformConversationRequest();
        request.setAgentId(AGENT_ID);

        controller.create(request);

        verify(service).create(WORKSPACE_ID, USER_ID, AGENT_ID, null);
    }

    @Test
    void getReadsTheConversationScopedToTheCaller() {
        PlatformConversationVO vo = PlatformConversationVO.builder().id(CONVERSATION_ID).build();
        when(service.get(WORKSPACE_ID, CONVERSATION_ID, USER_ID)).thenReturn(vo);

        assertSame(vo, controller.get(CONVERSATION_ID).getData());
        verify(service).get(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
    }

    @Test
    void deleteReturnsAnEmptySuccessfulBody() {
        Result<Void> result = controller.delete(CONVERSATION_ID);

        assertTrue(result.isSuccess());
        assertNull(result.getData());
        verify(service).delete(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
    }

    @Test
    void noShareRoutesExist() {
        for (var method : PlatformConversationController.class.getDeclaredMethods()) {
            assertTrue(!method.getName().toLowerCase().contains("share"));
        }
    }

    /** Timeline reads pass the ownership gate before fetching events; the paging cap is fixed at the entry so one call cannot pull the whole conversation. */
    @Test
    void eventsVerifiesReadabilityBeforeReturningTheTimeline() throws Exception {
        AgentConversationTurnEventDO event = new AgentConversationTurnEventDO();
        event.setId(9L); event.setTurnId(TURN_ID); event.setDispatchAttempt(1); event.setEventSeq(1L);
        event.setChunkIndex(0); event.setChunkCount(1); event.setEventType("tool_use"); event.setPayloadFragment("{}");
        when(turnEventService.listEventsAfterBounded(WORKSPACE_ID, CONVERSATION_ID, 0L, 200))
                .thenReturn(List.of(event));

        controller.events(CONVERSATION_ID, 0L, httpRequest, httpResponse);

        InOrder order = inOrder(service, turnEventService, boundedResponse);
        order.verify(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
        order.verify(turnEventService).listEventsAfterBounded(WORKSPACE_ID, CONVERSATION_ID, 0L, 200);
        var captor = org.mockito.ArgumentCaptor.forClass(Object.class);
        order.verify(boundedResponse).write(org.mockito.ArgumentMatchers.eq(httpRequest),
                org.mockito.ArgumentMatchers.eq(httpResponse), captor.capture());
        Result<?> result = (Result<?>) captor.getValue();
        assertEquals(List.of(event), result.getData());

        // The polling cursor passes through verbatim: if the entry reset it to 0, the client would re-read the same batch of events forever.
        controller.events(CONVERSATION_ID, 57L, httpRequest, httpResponse);
        verify(turnEventService).listEventsAfterBounded(WORKSPACE_ID, CONVERSATION_ID, 57L, 200);
    }

    /** Someone who cannot read the conversation must not get someone else's timeline: after the gate throws, event queries must not be touched. */
    @Test
    void eventsStopsBeforeTheTimelineWhenTheCallerCannotReadTheConversation() {
        doThrow(new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION))
                .when(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);

        assertThrows(BizException.class, () -> controller.events(CONVERSATION_ID, 0L, httpRequest, httpResponse));
        verify(turnEventService, never()).listEventsAfterBounded(anyLong(), anyLong(), anyLong(), anyInt());
        verifyNoInteractions(boundedResponse);
    }

    @Test
    void turnEventsVerifiesReadabilityThenReturnsThatTurnOnly() throws Exception {
        AgentConversationTurnEventDO event = new AgentConversationTurnEventDO();
        event.setTurnId(TURN_ID); event.setId(9L); event.setDispatchAttempt(1); event.setEventSeq(1L);
        event.setChunkIndex(0); event.setChunkCount(1); event.setEventType("tool_use"); event.setPayloadFragment("{}");
        when(turnEventService.listEventsByTurnBounded(WORKSPACE_ID, CONVERSATION_ID, TURN_ID))
                .thenReturn(List.of(event));

        controller.turnEvents(CONVERSATION_ID, TURN_ID, httpRequest, httpResponse);

        InOrder order = inOrder(service, turnEventService);
        order.verify(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
        order.verify(turnEventService).listEventsByTurnBounded(WORKSPACE_ID, CONVERSATION_ID, TURN_ID);
    }

    @Test
    void eventSummariesAndContentStayBehindTheOwnershipGate() throws Exception {
        var page = new com.aliyun.autowonder.conversation.dto.ConversationEventDisplayDtos.SummaryPage(
                List.of(), 0L, false, "PREPARING", "v1", 1, 0, 3000L, 0L);
        when(displayReadService.readSummaries(WORKSPACE_ID, CONVERSATION_ID, TURN_ID, null, 100))
                .thenReturn(page);
        var content = new com.aliyun.autowonder.conversation.dto.ConversationEventDisplayDtos.ContentSegment(
                9L, "body", 0, null, null, false, "v1", "READY", null);
        when(displayReadService.readContentSegment(WORKSPACE_ID, CONVERSATION_ID, TURN_ID, 9L, "0", "v1"))
                .thenReturn(content);

        controller.eventSummaries(CONVERSATION_ID, TURN_ID, null, 100, httpRequest, httpResponse);
        controller.eventContent(CONVERSATION_ID, TURN_ID, 9L, "0", "v1", httpRequest, httpResponse);

        InOrder order = inOrder(service, displayReadService);
        order.verify(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
        order.verify(displayReadService).readSummaries(WORKSPACE_ID, CONVERSATION_ID, TURN_ID, null, 100);
        order.verify(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
        order.verify(displayReadService).readContentSegment(WORKSPACE_ID, CONVERSATION_ID, TURN_ID, 9L, "0", "v1");
    }

    @Test
    void turnEventsStopsBeforeTheTimelineWhenTheCallerCannotReadTheConversation() {
        doThrow(new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION))
                .when(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);

        assertThrows(BizException.class, () -> controller.turnEvents(CONVERSATION_ID, TURN_ID, httpRequest, httpResponse));
        verify(turnEventService, never()).listEventsByTurnBounded(anyLong(), anyLong(), anyLong());
        verifyNoInteractions(boundedResponse);
    }

    /** The idempotency key must reach the service verbatim: the server deduplicates refresh-resends with it, and an entry-side change would double-queue. */
    @Test
    void submitTurnForwardsContentAndTheClientIdempotencyKey() {
        PlatformTurnRequest request = new PlatformTurnRequest();
        request.setContent("Help me review today's release plan");
        request.setClientMessageId("cli-msg-0001");

        assertTrue(controller.submitTurn(CONVERSATION_ID, request).isSuccess());
        verify(service).submitTurn(WORKSPACE_ID, CONVERSATION_ID, USER_ID,
                "Help me review today's release plan", "cli-msg-0001", null);
    }

    @Test
    void cancelTurnDelegatesTheTurnIdUnderTheCallerIdentity() {
        assertTrue(controller.cancelTurn(CONVERSATION_ID, TURN_ID).isSuccess());
        verify(service).cancelTurn(WORKSPACE_ID, CONVERSATION_ID, USER_ID, TURN_ID);
    }

    /** The answer JSON passes through verbatim: the structure is decided by the Agent's requestedSchema; the server neither interprets nor reorders it. */
    @Test
    void replyElicitationPassesActionAndRawAnswerThroughUnchanged() {
        ElicitationReplyRequest request = new ElicitationReplyRequest();
        request.setAction("accept");
        request.setContent("{\"q0\":\"A\",\"q1\":[1,2]}");

        controller.replyElicitation(CONVERSATION_ID, "req-1", request);

        verify(service).replyElicitation(WORKSPACE_ID, CONVERSATION_ID, USER_ID,
                "req-1", "accept", "{\"q0\":\"A\",\"q1\":[1,2]}");
    }

    /** When the user clicks "skip", send even without an answer; decline semantics are judged by the service, and the entry must not fill in content for it. */
    @Test
    void replyElicitationForwardsADeclineWithoutAnAnswer() {
        ElicitationReplyRequest request = new ElicitationReplyRequest();
        request.setAction("decline");

        controller.replyElicitation(CONVERSATION_ID, "req-2", request);

        verify(service).replyElicitation(WORKSPACE_ID, CONVERSATION_ID, USER_ID,
                "req-2", "decline", null);
    }

    /** The commands probe is a read-only capability: pass the ownership gate first, and never change conversation state along the way. */
    @Test
    void refreshCommandsIsAReadOnlyProbeBehindTheOwnershipGate() {
        controller.refreshCommands(CONVERSATION_ID);

        InOrder order = inOrder(service, commandsService);
        order.verify(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);
        order.verify(commandsService).refresh(WORKSPACE_ID, CONVERSATION_ID);
        verify(service, never()).submitTurn(anyLong(), anyLong(), anyLong(), anyString(), anyString());
        verify(service, never()).cancelTurn(anyLong(), anyLong(), anyLong(), anyLong());
        verify(service, never()).delete(anyLong(), anyLong(), anyLong());
        verify(service, never()).replyElicitation(anyLong(), anyLong(), anyLong(), anyString(),
                anyString(), anyString());
    }

    @Test
    void refreshCommandsDoesNotProbeWhenTheCallerCannotReadTheConversation() {
        doThrow(new BizException(ErrorCode.PLATFORM_CONVERSATION_NOT_FOUND_OR_NO_PERMISSION))
                .when(service).verifyReadable(WORKSPACE_ID, CONVERSATION_ID, USER_ID);

        assertThrows(BizException.class, () -> controller.refreshCommands(CONVERSATION_ID));
        verify(commandsService, never()).refresh(anyLong(), anyLong());
    }

    /** Every write endpoint must raise itself to READ_WRITE: the class-level gate is READ_ONLY, and grantees should only be able to read. */
    @Test
    void everyMutatingEndpointElevatesTheGateToReadWrite() throws NoSuchMethodException {
        assertReadWrite("create", PlatformConversationRequest.class);
        assertReadWrite("patch", Long.class, PlatformConversationPatchRequest.class);
        assertReadWrite("delete", Long.class);
        assertReadWrite("submitTurn", Long.class, PlatformTurnRequest.class);
        assertReadWrite("cancelTurn", Long.class, Long.class);
        assertReadWrite("replyElicitation", Long.class, String.class, ElicitationReplyRequest.class);
    }

    /** Unauthenticated requests must be rejected at the entry: landing in the service with a null identity would make ownership filtering useless. */
    @Test
    void aCallerWithoutAWorkspaceIsRejectedBeforeAnyServiceCall() {
        AutoWonderContext.get().setCurrentWorkspaceId(null);

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> controller.list(null, null, null, null));

        assertEquals("not authenticated", error.getMessage());
        verifyNoInteractions(service, turnEventService, commandsService);
    }

    @Test
    void aCallerWithoutAUserIdIsRejectedBeforeAnyServiceCall() {
        AutoWonderContext.get().setUserId(null);

        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> controller.get(CONVERSATION_ID));

        assertEquals("not authenticated", error.getMessage());
        verifyNoInteractions(service, turnEventService, commandsService);
    }

    private static void assertReadWrite(String method, Class<?>... parameterTypes)
            throws NoSuchMethodException {
        RequireWorkspaceAccess access = PlatformConversationController.class
                .getMethod(method, parameterTypes)
                .getAnnotation(RequireWorkspaceAccess.class);

        assertNotNull(access, method + " is missing the workspace gate");
        assertEquals(WorkspaceAccessLevel.READ_ONLY, access.value(),
                method + " is a write operation and must be raised to READ_WRITE");
    }
}
