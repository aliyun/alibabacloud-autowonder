package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.agent.AgentEnvironmentVariableRefDO;
import com.aliyun.autowonder.agent.AgentEnvironmentVariableRefDao;
import com.aliyun.autowonder.dispatch.ExecutorProtocolFeatures;
import com.aliyun.autowonder.dispatch.ExecutorSelector;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.*;

class ConversationExecutorRouterTest {
    @Test void designPreparationCanQueueWithoutAnAdvertisedDesignFeature() {
        var refs = mock(AgentEnvironmentVariableRefDao.class);
        var selector = mock(ExecutorSelector.class);
        var router = new ConversationExecutorRouter(refs, selector);
        when(selector.select(3L, 9L, null)).thenReturn(null);
        when(selector.selectQueueOwner(3L, 9L, null)).thenReturn(9L);
        assertEquals(9L, router.selectDesign(1L, 3L, 50L, 9L, false));
    }

    @Test
    void managedPreparationRequiresCompatibleExecutorsOnStartAndReplacement() {
        var refs = mock(AgentEnvironmentVariableRefDao.class);
        var selector = mock(ExecutorSelector.class);
        var router = new ConversationExecutorRouter(refs, selector);
        String feature = ExecutorProtocolFeatures.PRD_DESIGN_HANDOFF_V1;
        when(selector.select(3L, 9L, feature)).thenReturn(10L);
        assertEquals(10L, router.selectDesign(1L, 3L, 50L, 9L, true));

        when(refs.listByVersion(1L, 50L)).thenReturn(List.of(new AgentEnvironmentVariableRefDO()));
        String requirements = feature + "," + ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1;
        when(selector.selectQueueOwner(3L, null, requirements, 9L)).thenReturn(11L);
        assertEquals(11L, router.selectDesignPreparationReplacement(1L, 3L, 50L, 9L, true));
    }
    @Test
    void managedDesignStaysOnItsOwnerAndStillHonorsBoundEnvironmentVariables() {
        var refs = mock(AgentEnvironmentVariableRefDao.class);
        var selector = mock(ExecutorSelector.class);
        var router = new ConversationExecutorRouter(refs, selector);
        when(refs.listByVersion(1L, 50L)).thenReturn(List.of(new AgentEnvironmentVariableRefDO()));
        router.selectDesignOwner(1L, 3L, 50L, 9L);
        router.canQueueDesignOnOwner(1L, 3L, 50L, 9L);
        String features = ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1;
        verify(selector).selectStrict(3L, 9L, features);
        verify(selector).canQueueOnOwner(3L, 9L, features);
        verify(selector, never()).select(anyLong(), any(), anyString());
    }
    @Test
    void ownerQueueProbeKeepsRouteAndVersionFeatureRequirements() {
        var refs = mock(AgentEnvironmentVariableRefDao.class);
        var selector = mock(ExecutorSelector.class);
        var router = new ConversationExecutorRouter(refs, selector);
        router.canQueueOnOwner(1L, 3L, 50L, 9L, false);
        verify(selector).canQueueOnOwner(3L, 9L, null);
        router.canQueueOnOwner(1L, 3L, 50L, 9L, true);
        verify(selector).canQueueOnOwner(3L, 9L, ConversationProtocolFeatures.TURN_EVENT);
        when(refs.listByVersion(1L, 50L)).thenReturn(List.of(new AgentEnvironmentVariableRefDO()));
        router.canQueueOnOwner(1L, 3L, 50L, 9L, false);
        verify(selector).canQueueOnOwner(3L, 9L, ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1);
        router.canQueueOnOwner(1L, 3L, 50L, 9L, true);
        verify(selector).canQueueOnOwner(3L, 9L, ConversationProtocolFeatures.TURN_EVENT + ","
                + ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1);
    }

    @Test
    void platformSelectionRequiresEventsAndAllBoundEnvironmentFeatures() {
        var refs=mock(AgentEnvironmentVariableRefDao.class);var selector=mock(ExecutorSelector.class);
        var router=new ConversationExecutorRouter(refs,selector);
        when(refs.listByVersion(1L,50L)).thenReturn(List.of());
        router.selectPlatform(1L,3L,50L,9L);
        verify(selector).select(3L,9L,ConversationProtocolFeatures.TURN_EVENT);
        when(refs.listByVersion(1L,50L)).thenReturn(List.of(new AgentEnvironmentVariableRefDO()));
        router.selectPlatform(1L,3L,50L,9L);
        verify(selector).select(3L,9L,ConversationProtocolFeatures.TURN_EVENT+","+ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1);
    }

    @Test
    void envBoundVersionUsesFeatureAwareSelectionAndCanFallbackFromPreferred() {
        AgentEnvironmentVariableRefDao refs = mock(AgentEnvironmentVariableRefDao.class);
        ExecutorSelector selector = mock(ExecutorSelector.class);
        AgentEnvironmentVariableRefDO ref = new AgentEnvironmentVariableRefDO();
        when(refs.listByVersion(1L, 50L)).thenReturn(List.of(ref));
        when(selector.select(3L, 9L, ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1))
                .thenReturn(10L);

        ConversationExecutorRouter router = new ConversationExecutorRouter(refs, selector);

        assertEquals(10L, router.select(1L, 3L, 50L, 9L));
        verify(selector).select(3L, 9L, ExecutorProtocolFeatures.AGENT_ENVIRONMENT_VARIABLES_V1);
    }

    @Test
    void unboundVersionKeepsLegacySelection() {
        AgentEnvironmentVariableRefDao refs = mock(AgentEnvironmentVariableRefDao.class);
        ExecutorSelector selector = mock(ExecutorSelector.class);
        when(refs.listByVersion(1L, 50L)).thenReturn(List.of());
        when(selector.select(3L, 9L)).thenReturn(9L);

        assertEquals(9L, new ConversationExecutorRouter(refs, selector)
                .select(1L, 3L, 50L, 9L));
    }
}
