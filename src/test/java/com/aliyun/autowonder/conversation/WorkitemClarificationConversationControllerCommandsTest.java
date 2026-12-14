package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.access.RequireWorkspaceAccess;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.common.result.Result;
import com.aliyun.autowonder.context.AutoWonderContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.web.bind.annotation.PostMapping;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

class WorkitemClarificationConversationControllerCommandsTest {

    private WorkitemClarificationConversationService service;
    private ConversationTurnEventService turnEventService;
    private ConversationCommandsService commandsService;
    private WorkitemClarificationConversationController controller;

    @BeforeEach
    void setUp() {
        service = mock(WorkitemClarificationConversationService.class);
        turnEventService = mock(ConversationTurnEventService.class);
        commandsService = mock(ConversationCommandsService.class);
        controller = new WorkitemClarificationConversationController(service, turnEventService,
                commandsService, mock(ClarificationAttachmentService.class),
                mock(ConversationEventDisplayReadService.class),
                mock(com.aliyun.autowonder.common.web.ConversationEventBoundedResponse.class));
        AutoWonderContext.get().setCurrentWorkspaceId(1L);
    }

    @AfterEach
    void clearContext() {
        AutoWonderContext.destroy();
    }

    /** Opening a conversation triggers the commands probe: validate conversation ownership first, then delegate to commandsService.refresh. */
    @Test
    void refreshCommandsVerifiesOwnershipThenDelegates() {
        Result<Void> result = controller.refreshCommands(100L, 42L);

        InOrder order = inOrder(service, commandsService);
        order.verify(service).verifyConversationBelongsToWorkitem(1L, 100L, 42L);
        order.verify(commandsService).refresh(1L, 42L);
        assertTrue(result.isSuccess());
        assertNull(result.getData());
    }

    /** A conversation that does not belong to this work item must be rejected before triggering the probe; never launch probes for someone else's conversation. */
    @Test
    void refreshCommandsRejectsConversationFromAnotherWorkitem() {
        doThrow(new IllegalArgumentException("conversation does not belong to this workitem"))
                .when(service).verifyConversationBelongsToWorkitem(1L, 99999L, 42L);

        assertThrows(IllegalArgumentException.class,
                () -> controller.refreshCommands(99999L, 42L));
        verify(commandsService, never()).refresh(anyLong(), anyLong());
    }

    /**
     * The probe only reads capabilities and does not change conversation data, so it inherits the
     * class-level READ_ONLY: the method must not carry READ_WRITE, otherwise read-only members could
     * not open the command list.
     */
    @Test
    void refreshCommandsInheritsReadOnlyAccessAndUsesSlashPath() throws NoSuchMethodException {
        RequireWorkspaceAccess methodAccess = WorkitemClarificationConversationController.class
                .getMethod("refreshCommands", Long.class, Long.class)
                .getAnnotation(RequireWorkspaceAccess.class);
        assertNull(methodAccess);

        RequireWorkspaceAccess classAccess = WorkitemClarificationConversationController.class
                .getAnnotation(RequireWorkspaceAccess.class);
        assertNotNull(classAccess);
        assertEquals(WorkspaceAccessLevel.READ_ONLY, classAccess.value());

        PostMapping mapping = WorkitemClarificationConversationController.class
                .getMethod("refreshCommands", Long.class, Long.class)
                .getAnnotation(PostMapping.class);
        assertNotNull(mapping);
        assertArrayEquals(new String[] {"/{conversationId}/commands/refresh"}, mapping.value());
    }
}
