package com.aliyun.autowonder.im.notification;

import com.aliyun.autowonder.branding.PlatformBrandingService;
import com.aliyun.autowonder.workspace.WorkspaceDO;
import com.aliyun.autowonder.workspace.WorkspaceDao;
import com.aliyun.autowonder.statemachine.StatusNodeDO;
import com.aliyun.autowonder.statemachine.StatusNodeDao;
import com.aliyun.autowonder.workitem.WorkitemDO;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.*;

class ImNotificationMessageContextResolverTest {

    @Test
    void resolvesActualWorkspaceStatusAndBrandingDomain() {
        WorkspaceDao workspaceDao = mock(WorkspaceDao.class);
        WorkitemDao workitemDao = mock(WorkitemDao.class);
        StatusNodeDao statusNodeDao = mock(StatusNodeDao.class);
        PlatformBrandingService brandingService = mock(PlatformBrandingService.class);
        ImNotificationMessageContextResolver resolver =
                new ImNotificationMessageContextResolver(workspaceDao, workitemDao, statusNodeDao, brandingService);
        WorkspaceDO workspace = new WorkspaceDO();
        workspace.setId(7L);
        workspace.setName("AutoWonder Self-iteration");
        WorkitemDO workitem = new WorkitemDO();
        workitem.setId(42L);
        workitem.setStatusNodeId(88L);
        StatusNodeDO status = new StatusNodeDO();
        status.setName("Awaiting my decision");
        when(workspaceDao.findById(7L)).thenReturn(workspace);
        when(workitemDao.findById(42L)).thenReturn(workitem);
        when(statusNodeDao.findById(88L)).thenReturn(status);
        when(brandingService.effectivePublicBaseUrl()).thenReturn("https://wonder.example.com");

        ImNotificationMessageContext context = resolver.resolve(task());

        assertEquals("AutoWonder Self-iteration", context.workspaceName());
        assertEquals("Awaiting my decision", context.statusName());
        assertEquals("https://wonder.example.com", context.baseUrl());
        assertEquals(7L, context.tenantId());
    }

    @Test
    void fallsBackSafelyWhenDataIsMissing() {
        WorkspaceDao workspaceDao = mock(WorkspaceDao.class);
        WorkitemDao workitemDao = mock(WorkitemDao.class);
        StatusNodeDao statusNodeDao = mock(StatusNodeDao.class);
        PlatformBrandingService brandingService = mock(PlatformBrandingService.class);
        ImNotificationMessageContextResolver resolver =
                new ImNotificationMessageContextResolver(workspaceDao, workitemDao, statusNodeDao, brandingService);
        when(brandingService.effectivePublicBaseUrl()).thenReturn("https://private.example.com");

        ImNotificationMessageContext context = resolver.resolve(task());

        assertEquals(PlatformBrandingService.DEFAULT_PLATFORM_NAME, context.workspaceName());
        assertEquals("Assigned", context.statusName());
        assertEquals("https://private.example.com", context.baseUrl());
        assertEquals(7L, context.tenantId());
    }

    @Test
    void baseUrlFollowsBrandingChangesWithoutDerivingFromTheBrandingViewObject() {
        WorkspaceDao workspaceDao = mock(WorkspaceDao.class);
        WorkitemDao workitemDao = mock(WorkitemDao.class);
        StatusNodeDao statusNodeDao = mock(StatusNodeDao.class);
        PlatformBrandingService brandingService = mock(PlatformBrandingService.class);
        ImNotificationMessageContextResolver resolver =
                new ImNotificationMessageContextResolver(workspaceDao, workitemDao, statusNodeDao, brandingService);

        when(brandingService.effectivePublicBaseUrl()).thenReturn("https://wonder.example.com");
        assertEquals("https://wonder.example.com", resolver.resolve(task()).baseUrl());

        when(brandingService.effectivePublicBaseUrl()).thenReturn("https://private.example.com");
        assertEquals("https://private.example.com", resolver.resolve(task()).baseUrl());

        // Domain resolution happens only in PlatformBrandingService: the resolver no longer reads the VO's domain field to derive it itself
        verify(brandingService, never()).publicConfig();
    }

    @Test
    void missingNodeSourceStatusRendersAssignedInTaskLocaleButAuthoredCollisionStaysRaw() throws Exception {
        var workitems = mock(WorkitemDao.class); var nodes = mock(StatusNodeDao.class);
        var branding = mock(PlatformBrandingService.class);
        when(branding.effectivePublicBaseUrl()).thenReturn("https://example.com");
        var resolver = new ImNotificationMessageContextResolver(mock(WorkspaceDao.class), workitems, nodes, branding);
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var task = mapper.readValue("{\"workitemId\":42,\"recipientLocale\":\"en-US\"}", ImNotificationTask.class);
        var context = resolver.resolve(task);
        assertEquals("Assigned", context.statusName());
        verify(workitems).findById(42L); verifyNoInteractions(nodes);
        assertTrue(new ImNotificationFormatter().format(context, task).contains("**Status**: Assigned"));
        var workitem = new WorkitemDO(); workitem.setStatusNodeId(88L);
        var node = new StatusNodeDO(); node.setName(" Assigned ");
        when(workitems.findById(42L)).thenReturn(workitem); when(nodes.findById(88L)).thenReturn(node);
        assertTrue(new ImNotificationFormatter().format(resolver.resolve(task), task).contains("**Status**: Assigned"));
    }

    private static ImNotificationTask task() {
        return new ImNotificationTask(
                "notification-key-1",
                100L,
                7L,
                42L,
                9L,
                "USER",
                3L,
                "Zhang San",
                "rid-1",
                "Production release approval");
    }
}
