package com.aliyun.autowonder.dispatch;

import com.aliyun.autowonder.common.error.BizException;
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

    @Test void waitCutsOffExecutionAndUsesTheFrozenPlanForBothRoutes() {
        var dao=mock(SdlcStepDao.class);
        var build=step(10,"agent");
        var wait=step(11,"active_listener");
        var publish=step(12,"agent");
        publish.setInstructionMd("frozen");
        when(dao.findById(10L)).thenReturn(build);
        when(dao.listForExecution(1L,7L)).thenReturn(List.of(build,wait,publish));
        // Dispatch resumes from the serialized snapshot, where the wire codec omits null fields.
        var snapshot = new JSONObject(SdlcSnapshotBuilder.build(1,10L,dao));
        var workflow = JSONObject.parseObject(snapshot.toJSONString());
        assertEquals(1,workflow.getJSONArray("steps").size());
        assertEquals("11",workflow.getJSONObject("listenerWait").getString("id"));
        assertFalse(workflow.getJSONObject("outputContract").getBooleanValue("reviewerHandoffRequired"));
        assertThrows(BizException.class,()->SdlcSnapshotBuilder.resume(workflow,11L));
        publish.setInstructionMd("new");
        var continued=new JSONObject(SdlcSnapshotBuilder.resume(workflow,12L));
        assertEquals("frozen",continued.getJSONArray("steps").getJSONObject(0).getString("instruction"));
        assertFalse(continued.containsKey("listenerWait"));
        var returned=new JSONObject(SdlcSnapshotBuilder.resume(workflow,10L));
        assertEquals(workflow.getJSONObject("listenerWait"),returned.getJSONObject("listenerWait"));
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
