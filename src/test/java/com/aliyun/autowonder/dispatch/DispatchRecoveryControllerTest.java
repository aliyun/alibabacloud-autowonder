package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerService;
import com.aliyun.autowonder.websocket.PresenceManager;
import java.util.List;
import java.util.Map;
import org.springframework.test.util.ReflectionTestUtils;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

class DispatchRecoveryControllerTest {

    @AfterEach
    void clearContext() {
        AutoWonderContext.destroy();
    }

    @Test
    void recoveryReturnsRegistrationGapsWithoutOverwritingDeliveryStatus() {
        var controller = new DispatchRecoveryController(mock(DispatchService.class), mock(PresenceManager.class),
                mock(DispatchPauseService.class));
        var recovery = mock(DispatchRecoveryService.class);
        var listeners = mock(ListenerService.class);
        ReflectionTestUtils.setField(controller, "recoveryService", recovery);
        ReflectionTestUtils.setField(controller, "listenerService", listeners);
        AutoWonderContext.get().setCurrentWorkspaceId(100L);
        when(recovery.state(100L, 200L)).thenReturn(Map.of("closed", false));
        var issues = List.of(Map.of("code", "REGISTRATION_PENDING"));
        when(listeners.recovery(100L, 200L)).thenReturn(new JSONObject().fluentPut("closed", true)
                .fluentPut("listenerRunRefs", List.of()).fluentPut("registrationIssues", issues));
        assertEquals(Map.of("closed", false, "listenerRunRefs", List.of(), "registrationIssues", issues),
                controller.recovery(200L).getData());
    }

    @Test
    void continueRejectsScheduledRunBeforeExecutorPresenceCheck() {
        DispatchService dispatchService = mock(DispatchService.class);
        PresenceManager presence = mock(PresenceManager.class);
        DispatchDO scheduled = new DispatchDO();
        scheduled.setId(55L);
        scheduled.setTenantId(100L);
        scheduled.setSourceType(ExecutionSourceType.SCHEDULED_TASK_RUN.name());
        scheduled.setWorkitemId(200L);
        scheduled.setExecutorId(7L);
        scheduled.setStatus(DispatchStatus.RUNNING);
        when(dispatchService.loadForTenant(55L)).thenReturn(scheduled);
        AutoWonderContext.get().setCurrentWorkspaceId(100L);
        AutoWonderContext.get().setUserId(9L);
        DispatchRecoveryController controller = new DispatchRecoveryController(
                dispatchService, presence, mock(DispatchPauseService.class));

        assertThrows(BizException.class, () -> controller.continueDispatch(200L, 55L));

        verifyNoInteractions(presence);
        verify(dispatchService, never()).continueDispatch(anyLong(), anyLong(), anyLong(), anyLong());
    }

    @Test
    void ownedRecoveryValidationKeepsConflictDiagnosticAndCodeInEnglish() {
        var controller = new DispatchRecoveryController(mock(DispatchService.class), mock(PresenceManager.class), mock(DispatchPauseService.class));
        var ex = assertThrows(BizException.class, () -> controller.control(1L, new DispatchRecoveryController.ControlRequest(null, 0L, false)));
        org.junit.jupiter.api.Assertions.assertEquals("action required", ex.getMessage());
        var previous = org.springframework.context.i18n.LocaleContextHolder.getLocaleContext();
        try {
            org.springframework.context.i18n.LocaleContextHolder.setLocale(java.util.Locale.US);
            org.junit.jupiter.api.Assertions.assertEquals("Choose a recovery action.", com.aliyun.autowonder.common.result.Result.fail(ex).getMessage());
        } finally { org.springframework.context.i18n.LocaleContextHolder.setLocaleContext(previous); }
    }

}
