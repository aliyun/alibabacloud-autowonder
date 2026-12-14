package com.aliyun.autowonder.sdlc;

import com.aliyun.autowonder.agent.AgentDao;
import com.aliyun.autowonder.agent.AgentVersionDao;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.i18n.SystemMessages;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.listener.ListenerService;
import com.aliyun.autowonder.sdlc.dto.CreateStepRequest;
import com.aliyun.autowonder.sdlc.dto.ReorderRequest;
import com.aliyun.autowonder.sdlc.dto.StepVO;
import com.aliyun.autowonder.sdlc.dto.UpdateStepRequest;
import com.aliyun.autowonder.statemachine.StatusNodeDao;
import com.aliyun.autowonder.workitem.WorkitemDao;
import java.util.List;
import java.util.Locale;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SdlcListenerBindingTest {
    private static final String POLICY = """
            {"requiredEvidence":[{"kind":"DELIVERY"}],"humanApprovalRequired":true,
             "evidenceDeclarations":[{"key":"delivery","kind":"CHECK","cardinality":"one",
             "requiredFields":["externalId"],"when":{"confirmed":true},"onMissing":"report"}]}
            """;
    private static final String BINDING = """
            {"bindingKey":"follow","templateRef":{"templateKey":"tracker","templateVersion":3},
             "targets":{"from":"evidence","key":"delivery","each":true,"keyFields":["externalId"]},
             "parameterBindings":{"id":{"field":"externalId"}},"onEvent":{"done":{"action":"stop_target"}}}
            """;
    private static final String WAIT = """
            {"templateRef":{"templateKey":"check","templateVersion":2},
             "target":{"from":"previous_evidence","key":"delivery"},
             "parameterBindings":{"id":{"field":"externalId"}},
             "onEvent":{"passed":{"action":"continue"},"failed":{"action":"return","stepCode":"produce"}},
             "onTimeout":{"action":"request_human_review"}}
            """;
    private final SdlcDao parents = mock(SdlcDao.class);
    private final SdlcStepDao steps = mock(SdlcStepDao.class);
    private final ListenerService listeners = mock(ListenerService.class);
    private final SdlcService service = new SdlcService(parents, steps, mock(StatusNodeDao.class),
            mock(WorkitemDao.class), mock(AgentVersionDao.class), mock(AgentDao.class));
    private final SdlcDO flow = new SdlcDO();
    private final SdlcStepDO producer = new SdlcStepDO();

    @BeforeEach
    void setup() {
        ReflectionTestUtils.setField(service, "listenerService", listeners);
        flow.setId(5L);
        flow.setTenantId(50L);
        flow.setVersion(4);
        flow.setStatus("DRAFT");
        producer.setId(23L);
        producer.setSdlcId(5L);
        producer.setTenantId(50L);
        producer.setStepOrder(1);
        producer.setKind("task");
        producer.setCode("produce");
        producer.setGatePolicyJson(POLICY);
        when(parents.findByIdForUpdate(5L, 50L)).thenReturn(flow);
        when(parents.findById(5L)).thenReturn(flow);
        when(steps.listBySdlcForUpdate(5L, 50L)).thenReturn(List.of(producer));
        when(steps.listBySdlc(5L)).thenReturn(List.of(producer));
        when(steps.findById(23L)).thenReturn(producer);
        when(steps.update(any())).thenReturn(1);
        when(parents.update(eq(5L), eq(50L), any(), any(), any(), any(), eq(4), eq(9L))).thenReturn(1);
        when(listeners.once(eq(50L), eq(9L), anyString(), anyString(), any(), any(), any()))
                .thenAnswer(call -> ((Supplier<?>) call.getArgument(6)).get());
    }

    @Test
    void bindingRoundTripsSeparatelyFromGateOmissionPreservesAndEmptyRemoves() {
        var request = update("bind");
        request.setListenerBindings(JSON.parseArray("[" + BINDING + "]"));
        StepVO result = service.updateStep(5, 23, request, 50, 9);
        assertEquals(5, result.getVersion());
        var gate = JSON.parseObject(producer.getGatePolicyJson());
        assertEquals("follow", gate.getJSONArray("listenerBindings").getJSONObject(0).getString("bindingKey"));
        assertEquals(JSON.parseObject(POLICY), JSON.parseObject(result.getGatePolicyJson()));
        assertEquals(gate.getJSONArray("listenerBindings"), service.get(5).getSteps().get(0).getListenerBindings());
        verify(listeners).validateStep(50, gate, "task", null);
        verify(parents).update(eq(5L), eq(50L), any(), any(), any(), any(), eq(4), eq(9L));

        var edit = update("edit");
        edit.setGatePolicyJson(POLICY.replace("Required\":true", "Required\":false"));
        assertEquals(request.getListenerBindings(), service.updateStep(5, 23, edit, 50, 9).getListenerBindings());
        var remove = update("remove");
        remove.setListenerBindings(JSON.parseArray("[]"));
        service.updateStep(5, 23, remove, 50, 9);
        assertEquals(JSON.parseObject(edit.getGatePolicyJson()), JSON.parseObject(producer.getGatePolicyJson()));
    }

    private UpdateStepRequest update(String key) {
        var request = new UpdateStepRequest();
        request.setExpectedVersion(4);
        request.setIdempotencyKey(key);
        return request;
    }

    @Test
    void bindingRejectsStaleVersionsAndDirectGateInjectionWithoutWriting() {
        var stale = update("stale");
        stale.setExpectedVersion(3);
        stale.setListenerBindings(JSON.parseArray("[" + BINDING + "]"));
        var conflict = assertThrows(BizException.class, () -> service.updateStep(5, 23, stale, 50, 9));
        assertEquals("VERSION_CONFLICT", conflict.getCode());
        for (String field : List.of("listenerBindings", "listenerConfig")) {
            var edit = new UpdateStepRequest();
            edit.setGatePolicyJson(new JSONObject().fluentPut(field, List.of()).toJSONString());
            var error = assertThrows(BizException.class, () -> service.updateStep(5, 23, edit, 50, 9));
            String en = SystemMessages.render(error.getMessageKey(), error.getMessageArgs(), error.getMessage(), Locale.US);
            String zh = SystemMessages.render(error.getMessageKey(), error.getMessageArgs(), error.getMessage(), Locale.CHINA);
            assertNotEquals(en, zh);
            assertTrue(en.contains("gatePolicyJson"));
        }
        verify(steps, never()).update(any());
    }

    @Test
    void waitingStepUsesOnlyDeclaredFieldsAndUniqueEarlierReturnCodes() {
        var add = new CreateStepRequest();
        add.setExpectedVersion(4);
        add.setIdempotencyKey("wait");
        add.setStepOrder(2);
        add.setKind("active_listener");
        add.setCode("watch");
        add.setTimeoutSeconds(60);
        for (String invalid : List.of(WAIT.replace("delivery", "missing"), WAIT.replace("produce", "watch"),
                WAIT.replace("externalId", "unknownField"), WAIT.replace("previous_evidence", "evidence"))) {
            add.setListenerConfig(JSON.parseObject(invalid));
            assertThrows(BizException.class, () -> service.addStep(5, add, 50, 9), invalid);
        }
        producer.setGatePolicyJson(POLICY.replace("one", "many"));
        add.setListenerConfig(JSON.parseObject(WAIT));
        assertThrows(BizException.class, () -> service.addStep(5, add, 50, 9));
        verify(steps, never()).insert(any());
        producer.setGatePolicyJson(POLICY);
        var waitStep = service.addStep(5, add, 50, 9);
        assertEquals(add.getListenerConfig(), waitStep.getListenerConfig());
        assertEquals(5, waitStep.getVersion());
    }

    @Test
    void enabledListeningFlowsRejectStepMutationsEvenWhenListenerFieldsAreOmitted() {
        producer.setGatePolicyJson(JSON.parseObject(POLICY)
                .fluentPut("listenerBindings", List.of(JSON.parseObject(BINDING))).toJSONString());
        flow.setStatus("ENABLED");
        var reorder = new ReorderRequest();
        reorder.setStepIds(List.of(23L));
        assertThrows(BizException.class, () -> service.updateStep(5, 23, update("edit"), 50, 9));
        assertThrows(BizException.class, () -> service.deleteStep(5, 23, 50, 9));
        assertThrows(BizException.class, () -> service.reorderSteps(5, reorder, 50, 9));
        assertThrows(BizException.class, () -> service.addStep(5, new CreateStepRequest(), 50, 9));
        verify(steps, never()).update(any());
        verify(steps, never()).insert(any());
    }

    @Test
    void enableRechecksCurrentVersionAndListenerAuthorizationBeforePublishing() {
        var gate = JSON.parseObject(POLICY).fluentPut("listenerBindings", List.of(JSON.parseObject(BINDING)));
        producer.setGatePolicyJson(gate.toJSONString());
        doThrow(new BizException(com.aliyun.autowonder.common.error.ErrorCode.NO_PERMISSION))
                .when(listeners).validateStep(50, gate, "task", null);
        assertThrows(BizException.class, () -> service.enable(5, null, 50, 9));
        assertThrows(BizException.class, () -> service.enable(5, null, 50, 9, 3, "stale"));
        assertThrows(BizException.class, () -> service.enable(5, null, 50, 9, 4, "enable"));
        verify(listeners).validateStep(50, gate, "task", null);
        verify(parents, never()).updateStatus(any(), any(), any(), any(), any(), any());
    }
}
