package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.agent.*;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.im.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WeComBindingServiceTest {
    final WeComBindingDao dao = mock(WeComBindingDao.class);
    final AgentDao agents = mock(AgentDao.class);
    final PlatformImChannelConfigService configs = mock(PlatformImChannelConfigService.class);
    final WeComBindingService service = new WeComBindingService(dao, agents, configs);
    private WeComBinding row() {
        var row = new WeComBinding(); row.setId(1L); row.setTenantId(2L); row.setAgentId(3L);
        row.setPlatformConfigId(4L); row.setGroupId("group-1"); row.setRouteVersion(5L); row.setVersion(6); row.setStatus("ENABLED"); return row;
    }
    private void agent(long tenantId) { var agent = new AgentDO(); agent.setId(3L); agent.setTenantId(tenantId); agentsStub(agent); }
    private void agentsStub(AgentDO agent) { when(agents.findById(3L)).thenReturn(agent); }
    @Test void rejectsAnotherWorkspacesAgentAndStaleEdits() {
        agent(99L);
        assertThrows(BizException.class, () -> service.save(2L, 10L, null, new WeComBindingService.Request("group-1",3L,"ENABLED",null)));
        verify(dao, never()).insert(any());
        when(dao.find(2L, 1L, true)).thenReturn(row());
        assertThrows(BizException.class, () -> service.save(2L, 10L, 1L, new WeComBindingService.Request("group-1",3L,"ENABLED",4)));
        verify(dao, never()).update(any());
    }
    @Test void reservesGroupsGloballyAndRequiresSelectedReadyPlatformBot() {
        agent(2L); var config = new PlatformImChannelConfigDO(); config.setId(4L);
        when(configs.findGroupChat("WECOM")).thenReturn(config); when(configs.isGroupChatReady("WECOM")).thenReturn(true);
        when(dao.findGroup(4L, "group-1")).thenReturn(row());
        assertThrows(BizException.class, () -> service.save(2L,10L,null,new WeComBindingService.Request("group-1",3L,"ENABLED",null)));
        verify(configs).requireSelected("WECOM"); verify(dao, never()).insert(any());
    }
    @Test void changesRouteOnlyWhenTheTargetOrEnabledStateChanges() {
        agent(2L); var row = row(); when(dao.find(2L,1L,true)).thenReturn(row); when(dao.update(any())).thenReturn(1);
        var saved = service.save(2L,10L,1L,new WeComBindingService.Request("group-2",3L,"ENABLED",6));
        assertEquals(6L,saved.getRouteVersion()); assertEquals(7,saved.getVersion());
        saved = service.save(2L,10L,1L,new WeComBindingService.Request("group-2",3L,"ENABLED",7));
        assertEquals(6L,saved.getRouteVersion()); assertEquals(8,saved.getVersion());
    }
}
