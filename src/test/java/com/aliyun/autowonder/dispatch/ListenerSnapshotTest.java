package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.sdlc.SdlcStepDO;
import com.aliyun.autowonder.sdlc.SdlcStepDao;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerSnapshotTest {
    private SdlcStepDO step(long id,String kind) {
        var step=new SdlcStepDO();
        step.setId(id);
        step.setTenantId(1L);
        step.setSdlcId(7L);
        step.setKind(kind);
        step.setName("Step "+id);
        step.setCode("step_"+id);
        return step;
    }

    @Test void aBindingFreezesItsVersionWithoutSplittingTheWorkflow() {
        var dao=mock(SdlcStepDao.class);
        var build=step(10,"agent");
        build.setGatePolicyJson("""
                {"listenerBindings":[{"templateRef":{"templateKey":"build","templateVersion":3}}]}
                """);
        when(dao.findById(10L)).thenReturn(build);
        when(dao.listForExecution(1L,7L)).thenReturn(List.of(build,step(12,"agent")));
        var flow=new JSONObject(SdlcSnapshotBuilder.build(1,10L,dao));
        build.setGatePolicyJson("{}");
        assertEquals("LISTENER_SCRIPT_V2",flow.getString("listenerProtocol"));
        assertEquals(2,flow.getJSONArray("steps").size());
        assertEquals(3,flow.getJSONArray("steps").getJSONObject(0).getJSONObject("gatePolicy")
                .getJSONArray("listenerBindings").getJSONObject(0).getJSONObject("templateRef").getIntValue("templateVersion"));
        assertTrue(flow.getJSONObject("outputContract").getBooleanValue("reviewerHandoffRequired"));
    }

    @Test void existingStepsKeepTheOriginalWorkflowShape() {
        var dao=mock(SdlcStepDao.class);
        var build=step(10,"agent");
        when(dao.findById(10L)).thenReturn(build);
        when(dao.listForExecution(1L,7L)).thenReturn(List.of(build,step(11,"agent")));
        var workflow=new JSONObject(SdlcSnapshotBuilder.build(1,10L,dao));
        assertEquals(2,workflow.getJSONArray("steps").size());
        assertFalse(workflow.containsKey("listenerPlan"));
        assertFalse(workflow.containsKey("listenerProtocol"));
        assertTrue(workflow.getJSONObject("outputContract").getBooleanValue("reviewerHandoffRequired"));
    }
}
