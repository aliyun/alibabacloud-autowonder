package com.aliyun.autowonder.user;

import com.aliyun.autowonder.audit.AuditLogService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.im.UserImIdentityDao;
import com.aliyun.autowonder.workspace.WorkspaceDao;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import com.aliyun.autowonder.workitem.WorkitemDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Date;
import java.util.Objects;

/**
 * The single implementation of account deletion (= deactivation) and restoration: personal-center self-deactivation
 * and platform user-management deletion must go through the same entry point so validation, confirmation and the
 * persisted actions are exactly identical.
 *
 * <p>Deletion is an immediate logical delete: the user row keeps all profile data, the original username/email move
 * into the deleted_* snapshots and release their unique keys, and all of the user's workspace memberships and IM
 * employee IDs are soft-deleted; restoration is the only way back (workspace permissions and employee IDs are not
 * restored automatically).
 */
@Service
public class UserDeletionService {

    private static final Logger LOGGER = LoggerFactory.getLogger(UserDeletionService.class);

    private final UserDao userDao;
    private final WorkitemDao workitemDao;
    private final WorkspaceDao workspaceDao;
    private final WorkspaceMemberDao workspaceMemberDao;
    private final UserImIdentityDao userImIdentityDao;
    private final AuditLogService auditLogService;

    public UserDeletionService(UserDao userDao, WorkitemDao workitemDao, WorkspaceDao workspaceDao,
                               WorkspaceMemberDao workspaceMemberDao, UserImIdentityDao userImIdentityDao,
                               AuditLogService auditLogService) {
        this.userDao = userDao;
        this.workitemDao = workitemDao;
        this.workspaceDao = workspaceDao;
        this.workspaceMemberDao = workspaceMemberDao;
        this.userImIdentityDao = userImIdentityDao;
        this.auditLogService = auditLogService;
    }

    /**
     * @param adminInitiated true for the admin side (platform user management), which additionally forbids deleting
     *                       yourself; false for the personal center, where the user is the operator and
     *                       self-deactivation is allowed.
     */
    @Transactional
    public void delete(Long targetUserId, Long operatorId, String confirmUsername, boolean adminInitiated) {
        UserDO user = requireDeletableUser(targetUserId);
        if (adminInitiated && Objects.equals(targetUserId, operatorId)) {
            throw new BizException(ErrorCode.USER_ADMIN_DELETE_SELF_FORBIDDEN);
        }
        if (confirmUsername == null || !confirmUsername.equals(user.getUsername())) {
            throw new BizException(ErrorCode.DEACTIVATION_CONFIRM_MISMATCH);
        }

        int activeWorkitems = workitemDao.countActiveByAssignee("HUMAN", targetUserId);
        if (activeWorkitems > 0) {
            throw BizException.keyed(ErrorCode.DEACTIVATION_BLOCKED_BY_WORKITEMS,
                    "user.deactivation_unfinished_workitems", new Object[]{activeWorkitems},
                    activeWorkitems + " unfinished Work items exist. Resolve them before requesting account deactivation.");
        }
        if (workspaceMemberDao.isSoleAdminOfAnyWorkspace(targetUserId)) {
            throw new BizException(ErrorCode.DEACTIVATION_BLOCKED_BY_SOLE_ADMIN);
        }
        // Owner transfer is self-service only; deleting an owner would lock the workspace ownership permanently.
        if (workspaceDao.countOwnedByUser(targetUserId) > 0) {
            throw new BizException(ErrorCode.USER_ADMIN_OWNER_BLOCKED);
        }
        if (Integer.valueOf(1).equals(user.getIsAdmin()) && userDao.countSystemAdmins() <= 1) {
            throw new BizException(ErrorCode.USER_ADMIN_SOLE_PLATFORM_ADMIN_BLOCKED);
        }

        // The audit's owning workspace must be resolved before the memberships are soft-deleted.
        Long auditTenantId = UserPlatformAudit.resolveTenantId(
                workspaceMemberDao, targetUserId, operatorId);
        try {
            if (userDao.logicalDeleteUser(targetUserId, new Date(), operatorId) != 1) {
                throw new BizException(ErrorCode.USER_ADMIN_ALREADY_DELETED);
            }
        } catch (DuplicateKeyException e) {
            // Registration already reserves the # namespace; this is the fallback for placeholder-name collisions
            // from legacy/bypass writes: a stable business error instead of a 500, the transaction rolls back, and
            // memberships and employee IDs are never half-deleted.
            throw new BizException(ErrorCode.USER_ADMIN_DELETE_CONFLICT);
        }
        workspaceMemberDao.softDeleteAllByUser(targetUserId, operatorId);
        userImIdentityDao.softDeleteAllByUser(targetUserId, operatorId);
        UserPlatformAudit.record(auditLogService, auditTenantId, operatorId,
                "USER_DELETE", targetUserId, user.getUsername());
        LOGGER.info("User logically deleted id={} operatorId={} adminInitiated={}",
                targetUserId, operatorId, adminInitiated);
    }

    /** Relation cleanup after logical deletion: workspace memberships and IM employee IDs are all soft-deleted (restoration does not bring them back automatically). */
    private void releaseUserRelations(Long targetUserId, Long operatorId) {
        workspaceMemberDao.softDeleteAllByUser(targetUserId, operatorId);
        userImIdentityDao.softDeleteAllByUser(targetUserId, operatorId);
    }

    /**
     * Reject a registration request: reuses logical deletion's identity release and relation cleanup, but only
     * non-deleted pending-review records may transition, and when racing concurrent approve/reject/regular deletes
     * only the first successful one counts.
     */
    @Transactional
    public void rejectPendingRegistration(Long targetUserId, Long operatorId) {
        UserDO user = userDao.findByIdIncludingDeleted(targetUserId);
        if (user == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null, "User does not exist.");
        }
        if (!UserAccountStates.isPendingReview(user)) {
            throw new BizException(ErrorCode.USER_REGISTRATION_REVIEW_ALREADY_HANDLED);
        }
        Long auditTenantId = UserPlatformAudit.resolveTenantId(
                workspaceMemberDao, targetUserId, operatorId);
        if (userDao.logicalDeletePendingReview(targetUserId, new Date(), operatorId) != 1) {
            throw new BizException(ErrorCode.USER_REGISTRATION_REVIEW_ALREADY_HANDLED);
        }
        releaseUserRelations(targetUserId, operatorId);
        UserPlatformAudit.record(auditLogService, auditTenantId, operatorId,
                "USER_REGISTRATION_REJECT", targetUserId, user.getUsername());
        LOGGER.info("Registration rejected targetId={} operatorId={}", targetUserId, operatorId);
    }

    /** Platform administrators only (the controller already authorized); legacy-deactivated users cannot be restored. */
    @Transactional
    public void restore(Long targetUserId, Long operatorId) {
        UserDO user = userDao.findByIdIncludingDeleted(targetUserId);
        if (user == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null, "User does not exist.");
        }
        if (!UserAccountStates.isDeleted(user)) {
            throw new BizException(ErrorCode.USER_ADMIN_NOT_DELETED);
        }
        // A missing snapshot can only come from manual writes outside this feature; the username cannot be restored
        // then, so reject as a conflict.
        if (user.getDeletedUsername() == null || user.getDeletedUsername().isBlank()) {
            throw new BizException(ErrorCode.USER_ADMIN_RESTORE_CONFLICT);
        }
        // Compare only against other active users: snapshots of deleted users never conflict with each other.
        if (userDao.findByUsername(user.getDeletedUsername()) != null) {
            throw new BizException(ErrorCode.USER_ADMIN_RESTORE_CONFLICT);
        }
        if (user.getDeletedEmail() != null && userDao.findActiveByEmail(user.getDeletedEmail()) != null) {
            throw new BizException(ErrorCode.USER_ADMIN_RESTORE_CONFLICT);
        }

        Long auditTenantId = UserPlatformAudit.resolveTenantId(
                workspaceMemberDao, targetUserId, operatorId);
        try {
            if (userDao.restoreUser(targetUserId) != 1) {
                throw new BizException(ErrorCode.USER_ADMIN_NOT_DELETED);
            }
        } catch (DuplicateKeyException e) {
            // Concurrent unique-key collision: someone claimed the same username/email between the check and the write.
            throw new BizException(ErrorCode.USER_ADMIN_RESTORE_CONFLICT);
        }
        UserPlatformAudit.record(auditLogService, auditTenantId, operatorId,
                "USER_RESTORE", targetUserId, user.getDeletedUsername());
        LOGGER.info("User restored id={} operatorId={}", targetUserId, operatorId);
    }

    private UserDO requireDeletableUser(Long targetUserId) {
        UserDO user = userDao.findById(targetUserId);
        if (user == null) {
            UserDO existing = userDao.findByIdIncludingDeleted(targetUserId);
            if (existing != null) {
                throw new BizException(ErrorCode.USER_ADMIN_ALREADY_DELETED);
            }
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null, "User does not exist.");
        }
        if (UserAccountStates.isLegacyDeactivated(user)) {
            throw new BizException(ErrorCode.USER_ADMIN_READONLY);
        }
        return user;
    }
}
