package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.access.WorkspaceAccessAspect;
import com.aliyun.autowonder.access.WorkspaceAccessDeniedException;
import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.access.WorkspaceDomainReadOnlyException;
import com.aliyun.autowonder.context.AutoWonderContext;
import com.aliyun.autowonder.dispatch.ListenerRunController;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.skill.ListenerTemplateController;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ListenerControllerTest {
    @AfterEach
    void clear() {
        AutoWonderContext.destroy();
    }

    @Test
    void listenerEndpointsEnforceRoleAndDeriveIdentityFromSession() {
        var domain = mock(ListenerService.class);
        var templates = guarded(new ListenerTemplateController(domain));
        var runs = guarded(new ListenerRunController(domain));
        var context = AutoWonderContext.get();
        context.setUserId(9L);
        context.setCurrentWorkspaceId(50L);
        context.setWorkspaceAccessLevel(WorkspaceAccessLevel.READ_ONLY);
        when(domain.available(50)).thenReturn(true);
        assertTrue(templates.capabilities().getData().getBooleanValue("available"));
        assertThrows(WorkspaceAccessDeniedException.class, () -> runs.control(new JSONObject()));
        assertThrows(WorkspaceAccessDeniedException.class, () -> templates.preview(new JSONObject()));
        assertThrows(WorkspaceAccessDeniedException.class, () -> templates.deploy(new JSONObject()));
        var rejected = runs.get(new JSONObject().fluentPut("workspaceId", 77L));
        assertFalse(rejected.isSuccess());
        assertEquals("INVALID_ARGUMENT", rejected.getCode());
        assertEquals("arguments", rejected.getData().getString("field"));
        verify(domain, never()).execute(anyLong(), anyLong(), anyString(), any());
        context.setWorkspaceAccessLevel(WorkspaceAccessLevel.READ_WRITE);
        var member = new WorkspaceMemberDO();
        member.setReadOnlyDomains("[\"SKILL\",\"DISPATCH\"]");
        context.setWorkspaceMember(member);
        assertThrows(WorkspaceDomainReadOnlyException.class, () -> templates.register(new JSONObject()));
        assertThrows(WorkspaceDomainReadOnlyException.class, () -> runs.control(new JSONObject()));
        assertThrows(WorkspaceDomainReadOnlyException.class, () -> templates.deploy(new JSONObject()));
        var query = new JSONObject().fluentPut("listenerRunId", "lr-1");
        when(domain.execute(50, 9, "get_listener_run", query))
                .thenReturn(new JSONObject().fluentPut("state", "ACTIVE"));
        assertEquals("ACTIVE", runs.get(query).getData().getString("state"));
    }

    private <T> T guarded(T controller) {
        var factory = new AspectJProxyFactory(controller);
        factory.addAspect(new WorkspaceAccessAspect());
        return factory.getProxy();
    }
}
