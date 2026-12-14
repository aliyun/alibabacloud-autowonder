package com.aliyun.autowonder.user;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.feature.PlatformFeatureSwitchService;
import com.aliyun.autowonder.user.dto.WorkspaceCreationRequestVO;
import com.aliyun.autowonder.user.event.WorkspaceCreationAccessRequestedEvent;
import com.aliyun.autowonder.user.event.WorkspaceCreationPermissionGrantedEvent;
import com.aliyun.autowonder.workspace.WorkspaceCreationDeniedException;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

class WorkspaceCreationPermissionServiceTest {

    private final UserDao userDao = mock(UserDao.class);
    private final PlatformFeatureSwitchService switches = mock(PlatformFeatureSwitchService.class);
    private final WorkspaceCreationRequestDao requestDao = mock(WorkspaceCreationRequestDao.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final WorkspaceCreationPermissionService service =
            new WorkspaceCreationPermissionService(userDao, switches, requestDao, events);

    private static UserDO user(long id, Integer status, boolean admin, boolean granted) {
        UserDO user = new UserDO();
        user.setId(id);
        user.setStatus(status);
        user.setIsAdmin(admin ? 1 : 0);
        user.setWorkspaceCreationGranted(granted ? 1 : 0);
        user.setNickname("nick-" + id);
        user.setEmail("u" + id + "@example.com");
        return user;
    }

    @Test
    void effectivePermissionMatrix() {
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        assertTrue(service.canCreate(user(1L, 0, true, false)), "platform administrators can always create");
        assertTrue(service.canCreate(user(2L, 0, false, true)), "a personal grant allows creating");
        assertFalse(service.canCreate(user(3L, 0, false, false)), "cannot create with the global switch off and no grant");
        assertFalse(service.canCreate(user(4L, 2, false, true)), "pending-review accounts cannot create");
        UserDO deleted = user(5L, 0, false, true);
        deleted.setIsDeleted(1);
        assertFalse(service.canCreate(deleted), "deleted accounts cannot create");

        when(switches.workspaceCreationDefaultAllowed()).thenReturn(true);
        assertTrue(service.canCreate(user(6L, 0, false, false)), "normal accounts can create when the global switch is on");
        // status=1 with no password hash (pure SSO/deactivated) counts as deactivated, same as AuthFilter: even with
        // the global switch on or the platform-admin flag, creation is not allowed, keeping the row-level flag and
        // the "no permission" filter from the same source.
        assertFalse(service.canCreate(user(7L, 1, false, false)), "deactivated accounts without credentials cannot create");
        assertFalse(service.canCreate(user(8L, 1, true, false)), "even a deactivated platform administrator cannot create");
        UserDO legacyWithPassword = user(10L, 1, false, false);
        legacyWithPassword.setPasswordHash("$2a$10$realHash");
        assertTrue(service.canCreate(legacyWithPassword), "legacy accounts that can still log in normally are treated as normal");
        assertFalse(service.canCreate(null));
    }

    @Test
    void assertCanCreateThrowsWithAvailableAdministratorContacts() {
        when(userDao.findById(9L)).thenReturn(user(9L, 0, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        when(userDao.listAvailablePlatformAdmins()).thenReturn(List.of(user(1L, 0, true, false)));

        WorkspaceCreationDeniedException error = assertThrows(
                WorkspaceCreationDeniedException.class, () -> service.assertCanCreate(9L));

        assertEquals("37015", error.getCode());
        assertEquals(1, error.getAdministratorContacts().size());
        assertEquals("nick-1", error.getAdministratorContacts().get(0).getNickname());
    }

    @Test
    void contactsExcludeInactiveAdminsAndFallBackToUsernameWhenNicknameIsBlank() {
        UserDO inactive = user(1L, 1, true, false);
        inactive.setPasswordHash("legacy-hash");
        UserDO unnamed = user(2L, 0, true, false);
        unnamed.setNickname(" ");
        unnamed.setEmail(null);
        unnamed.setUsername("active-admin");
        UserDO named = user(3L, 0, true, false);
        when(userDao.listAvailablePlatformAdmins()).thenReturn(List.of(inactive, unnamed, named));

        var contacts = service.availableAdministratorContacts();

        assertEquals(2, contacts.size());
        assertEquals("active-admin", contacts.get(0).getNickname());
        assertNull(contacts.get(0).getEmail());
        assertEquals(named.getNickname(), contacts.get(1).getNickname());
        assertEquals(named.getEmail(), contacts.get(1).getEmail());
    }

    @Test
    void submitRequestIsIdempotentAndPublishesOnlyForANewRequest() {
        when(userDao.findById(9L)).thenReturn(user(9L, 0, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        when(userDao.listAvailablePlatformAdmins()).thenReturn(List.of(user(1L, 0, true, false)));
        WorkspaceCreationRequestDO pending = new WorkspaceCreationRequestDO();
        pending.setId(50L);
        pending.setUserId(9L);
        pending.setStatus("PENDING");
        when(requestDao.findPendingByUser(9L)).thenReturn(null, pending);

        WorkspaceCreationRequestVO result = service.submitRequest(9L);

        assertTrue(result.isPending());
        assertEquals(50L, result.getRequestId());
        verify(events).publishEvent(any(WorkspaceCreationAccessRequestedEvent.class));

        // A pending request already exists: return it directly without notifying again.
        service.submitRequest(9L);
        verify(events, times(1)).publishEvent(any(WorkspaceCreationAccessRequestedEvent.class));
    }

    @Test
    void concurrentDuplicateInsertFallsBackToTheExistingPendingRequest() {
        when(userDao.findById(9L)).thenReturn(user(9L, 0, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        WorkspaceCreationRequestDO pending = new WorkspaceCreationRequestDO();
        pending.setId(51L);
        pending.setStatus("PENDING");
        when(requestDao.findPendingByUser(9L)).thenReturn(null, pending);
        doThrow(new DuplicateKeyException("uk_user_pending")).when(requestDao).insertPending(9L);

        WorkspaceCreationRequestVO result = service.submitRequest(9L);

        assertEquals(51L, result.getRequestId());
        verify(events, never()).publishEvent(any(WorkspaceCreationAccessRequestedEvent.class));
    }

    @Test
    void grantRejectsGlobalOverrideAndNotifiesApplicantOnlyWhenAPendingRequestClosed() {
        when(userDao.findByIdIncludingDeleted(9L)).thenReturn(user(9L, 0, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(true);
        assertThrows(BizException.class, () -> service.updateGrant(9L, true),
                "refuses to modify the personal grant while the global switch is on");

        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        when(userDao.updateWorkspaceCreationGranted(9L, 1)).thenReturn(1);
        when(requestDao.fulfillPendingByUser(9L)).thenReturn(1, 0);
        service.updateGrant(9L, true);
        verify(events).publishEvent(any(WorkspaceCreationPermissionGrantedEvent.class));

        // Saving the grant again: no pending request was fulfilled, so no further notification.
        service.updateGrant(9L, true);
        verify(events, times(1)).publishEvent(any(WorkspaceCreationPermissionGrantedEvent.class));
    }

    @Test
    void administratorAccountsCannotBeGrantedIndividually() {
        when(userDao.findByIdIncludingDeleted(1L)).thenReturn(user(1L, 0, true, false));
        BizException error = assertThrows(BizException.class, () -> service.updateGrant(1L, false));
        assertEquals("37017", error.getCode());
        verify(userDao, never()).updateWorkspaceCreationGranted(anyLong(), anyInt());
    }

    @Test
    void contactsAreOnlyReturnedForAnExplicitDenialProbe() {
        when(userDao.findById(9L)).thenReturn(user(9L, 0, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        when(userDao.listAvailablePlatformAdmins()).thenReturn(List.of(user(1L, 0, true, false)));

        assertNull(service.requestStatus(9L, false).getAdministratorContacts());
        assertEquals(1, service.requestStatus(9L, true).getAdministratorContacts().size());
        verify(userDao, times(1)).listAvailablePlatformAdmins();
    }

    @Test
    void globalDefaultDelegatesToTheSwitchAndAllowedUsersPassTheGuard() {
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(true);
        assertTrue(service.globalDefaultAllowed());
        when(userDao.findById(9L)).thenReturn(user(9L, 0, false, false));

        service.assertCanCreate(9L);
        verify(userDao, never()).listAvailablePlatformAdmins();
    }

    @Test
    void submittingWhenAlreadyAllowedIsRejectedAsAlreadyGranted() {
        when(userDao.findById(9L)).thenReturn(user(9L, 0, false, true));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);

        BizException error = assertThrows(BizException.class, () -> service.submitRequest(9L));

        assertEquals("37018", error.getCode());
        verify(requestDao, never()).insertPending(anyLong());
    }

    @Test
    void submittingForAnInactiveApplicantIsRejectedAsReadonly() {
        when(userDao.findById(9L)).thenReturn(user(9L, 2, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);

        BizException error = assertThrows(BizException.class, () -> service.submitRequest(9L));

        assertEquals("37017", error.getCode());
    }

    @Test
    void grantingAMissingUserOrAFailedWriteIsRejected() {
        when(userDao.findByIdIncludingDeleted(404L)).thenReturn(null);
        assertEquals("10404", assertThrows(BizException.class,
                () -> service.updateGrant(404L, true)).getCode());

        when(userDao.findByIdIncludingDeleted(9L)).thenReturn(user(9L, 0, false, false));
        when(switches.workspaceCreationDefaultAllowed()).thenReturn(false);
        when(userDao.updateWorkspaceCreationGranted(9L, 1)).thenReturn(0);

        assertEquals("37017", assertThrows(BizException.class,
                () -> service.updateGrant(9L, true)).getCode());
    }
}
