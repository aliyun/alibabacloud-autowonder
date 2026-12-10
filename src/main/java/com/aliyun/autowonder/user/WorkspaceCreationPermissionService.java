package com.aliyun.autowonder.user;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.feature.PlatformFeatureSwitchService;
import com.aliyun.autowonder.user.dto.AdministratorContactVO;
import com.aliyun.autowonder.user.dto.WorkspaceCreationRequestVO;
import com.aliyun.autowonder.user.event.WorkspaceCreationAccessRequestedEvent;
import com.aliyun.autowonder.user.event.WorkspaceCreationPermissionGrantedEvent;
import com.aliyun.autowonder.workspace.WorkspaceCreationDeniedException;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;

/**
 * The single implementation of platform-level workspace-creation permission checks and requests.
 *
 * <p>Effective permission = a normal account (not deleted, not pending review, not legacy-deactivated) AND
 * (platform admin / global switch on / personal grant). Workspace roles play no part in this decision.
 */
@Service
public class WorkspaceCreationPermissionService {

    private final UserDao userDao;
    private final PlatformFeatureSwitchService featureSwitchService;
    private final WorkspaceCreationRequestDao requestDao;
    private final ApplicationEventPublisher eventPublisher;

    public WorkspaceCreationPermissionService(UserDao userDao,
                                              PlatformFeatureSwitchService featureSwitchService,
                                              WorkspaceCreationRequestDao requestDao,
                                              ApplicationEventPublisher eventPublisher) {
        this.userDao = userDao;
        this.featureSwitchService = featureSwitchService;
        this.requestDao = requestDao;
        this.eventPublisher = eventPublisher;
    }

    public boolean canCreate(UserDO user) {
        return canCreate(user, featureSwitchService.workspaceCreationDefaultAllowed());
    }

    /** Bulk lists read the global switch once and reuse this overload, avoiding a per-row switch query. */
    public boolean canCreate(UserDO user, boolean defaultAllowed) {
        if (user == null || !UserAccountStates.isActive(user)) {
            return false;
        }
        return Integer.valueOf(1).equals(user.getIsAdmin())
                || defaultAllowed
                || Integer.valueOf(1).equals(user.getWorkspaceCreationGranted());
    }

    public boolean canCreate(long userId) {
        return canCreate(userDao.findById(userId));
    }

    public boolean globalDefaultAllowed() {
        return featureSwitchService.workspaceCreationDefaultAllowed();
    }

    /** Contacts show only accounts in normal state from the admin list; the username is used when the nickname is empty. */
    public List<AdministratorContactVO> availableAdministratorContacts() {
        List<AdministratorContactVO> contacts = new ArrayList<>();
        for (UserDO admin : userDao.listAvailablePlatformAdmins()) {
            if (Integer.valueOf(UserAccountStates.STATUS_NORMAL).equals(admin.getStatus())) {
                contacts.add(new AdministratorContactVO(UserAccountStates.displayName(admin), admin.getEmail()));
            }
        }
        return contacts;
    }

    /**
     * Server-side check before creating a workspace: even if the permission is revoked after the page was opened,
     * or the API is called directly, the request is rejected before any initialization side effects.
     */
    public void assertCanCreate(long userId) {
        if (!canCreate(userId)) {
            throw new WorkspaceCreationDeniedException(availableAdministratorContacts());
        }
    }

    /**
     * Capability and pending-request state. Contacts are returned only on an explicit denial probe
     * (includeContacts=true) without permission; ordinary capability queries do not return them, keeping the
     * exposure of controlled contacts minimal.
     */
    public WorkspaceCreationRequestVO requestStatus(long userId, boolean includeContacts) {
        boolean allowed = canCreate(userId);
        WorkspaceCreationRequestVO vo = new WorkspaceCreationRequestVO();
        vo.setCanCreate(allowed);
        WorkspaceCreationRequestDO pending = requestDao.findPendingByUser(userId);
        vo.setPending(pending != null);
        vo.setRequestId(pending == null ? null : pending.getId());
        vo.setAdministratorContacts(!allowed && includeContacts ? availableAdministratorContacts() : null);
        return vo;
    }

    /**
     * Submits a request with the current logged-in user as the applicant; idempotent for the same unhandled
     * request — repeated submissions do not notify administrators again.
     */
    @Transactional
    public WorkspaceCreationRequestVO submitRequest(long userId) {
        if (canCreate(userId)) {
            throw new BizException(ErrorCode.WORKSPACE_CREATION_REQUEST_ALREADY_GRANTED);
        }
        WorkspaceCreationRequestDO existing = requestDao.findPendingByUser(userId);
        if (existing != null) {
            return toVO(existing);
        }
        UserDO applicant = userDao.findById(userId);
        if (applicant == null || !UserAccountStates.isActive(applicant)) {
            throw new BizException(ErrorCode.WORKSPACE_CREATION_PERMISSION_READONLY);
        }
        try {
            requestDao.insertPending(userId);
        } catch (DuplicateKeyException concurrent) {
            // Concurrent submission: the unique key allows only one pending request; the later arrival idempotently returns the existing request without notifying again.
            return toVO(requestDao.findPendingByUser(userId));
        }
        WorkspaceCreationRequestDO created = requestDao.findPendingByUser(userId);
        List<Long> admins = new ArrayList<>();
        for (UserDO admin : userDao.listAvailablePlatformAdmins()) {
            if (admin.getId() != null) {
                admins.add(admin.getId());
            }
        }
        eventPublisher.publishEvent(new WorkspaceCreationAccessRequestedEvent(
                created == null ? 0L : created.getId(), userId,
                applicant.getNickname(), applicant.getUsername(), admins));
        return created == null ? requestStatus(userId, false) : toVO(created);
    }

    /**
     * Individual grant/revocation by an administrator. While the global switch is on the API refuses changes;
     * platform admins can always create and cannot be modified. Granting fulfills the pending request in the same
     * transaction, and the applicant is notified once after commit only if a request was actually fulfilled.
     */
    @Transactional
    public UserDO updateGrant(long targetUserId, boolean allowed) {
        UserDO target = userDao.findByIdIncludingDeleted(targetUserId);
        if (target == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null, "User does not exist.");
        }
        if (!UserAccountStates.isActive(target) || Integer.valueOf(1).equals(target.getIsAdmin())) {
            throw new BizException(ErrorCode.WORKSPACE_CREATION_PERMISSION_READONLY);
        }
        if (featureSwitchService.workspaceCreationDefaultAllowed()) {
            throw new BizException(ErrorCode.WORKSPACE_CREATION_PERMISSION_GLOBAL_OVERRIDE);
        }
        if (userDao.updateWorkspaceCreationGranted(targetUserId, allowed ? 1 : 0) != 1) {
            throw new BizException(ErrorCode.WORKSPACE_CREATION_PERMISSION_READONLY);
        }
        if (allowed && requestDao.fulfillPendingByUser(targetUserId) > 0) {
            eventPublisher.publishEvent(new WorkspaceCreationPermissionGrantedEvent(targetUserId));
        }
        target.setWorkspaceCreationGranted(allowed ? 1 : 0);
        return target;
    }

    private WorkspaceCreationRequestVO toVO(WorkspaceCreationRequestDO request) {
        WorkspaceCreationRequestVO vo = new WorkspaceCreationRequestVO();
        vo.setCanCreate(false);
        vo.setPending(request != null && "PENDING".equals(request.getStatus()));
        vo.setRequestId(request == null ? null : request.getId());
        return vo;
    }
}
