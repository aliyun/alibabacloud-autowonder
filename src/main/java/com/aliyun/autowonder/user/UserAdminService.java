package com.aliyun.autowonder.user;

import com.aliyun.autowonder.access.WorkspaceAccessLevel;
import com.aliyun.autowonder.audit.AuditLogService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.im.UserImIdentityService;
import com.aliyun.autowonder.im.dto.UserImIdentityVO;
import com.aliyun.autowonder.notification.NotifyEvent;
import com.aliyun.autowonder.notification.NotifyService;
import com.aliyun.autowonder.user.dto.AdminResetPasswordRequest;
import com.aliyun.autowonder.user.dto.UpdateProfileRequest;
import com.aliyun.autowonder.user.dto.UserAdminListVO;
import com.aliyun.autowonder.user.dto.UserAdminUserVO;
import com.aliyun.autowonder.user.dto.UserAdminWorkspaceVO;
import com.aliyun.autowonder.user.dto.UserWorkspaceAddRequest;
import com.aliyun.autowonder.workspace.WorkspaceDO;
import com.aliyun.autowonder.workspace.WorkspaceDao;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import com.aliyun.autowonder.workspace.WorkspaceMembershipDO;
import com.aliyun.autowonder.workspace.WorkspaceRoleDO;
import com.aliyun.autowonder.workspace.WorkspaceRoleService;
import com.aliyun.autowonder.workspace.WorkspaceService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

/**
 * Business orchestration for platform administration "user management": read-only list/detail views, profile and
 * password management, deletion/restoration (delegated to {@link UserDeletionService}), workspace permissions and
 * IM employee-ID management.
 *
 * <p>Endpoint authorization (requireSystemAdmin) is enforced uniformly by {@code UserAdminController}; all
 * workspace-permission changes are delegated to {@link WorkspaceService}, inheriting the workspace-side
 * constraints (owner protection, row locks, audit).
 */
@Service
public class UserAdminService {

    private static final Logger LOGGER = LoggerFactory.getLogger(UserAdminService.class);
    private static final int PAGE_SIZE_MAX = 100;
    private static final DateTimeFormatter RESET_TIME_FORMAT =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");
    private static final String PASSWORD_RESET_TYPE = "PASSWORD_RESET_BY_ADMIN";

    private final UserDao userDao;
    private final UserService userService;
    private final UserDeletionService userDeletionService;
    private final WorkspaceDao workspaceDao;
    private final WorkspaceMemberDao workspaceMemberDao;
    private final WorkspaceService workspaceService;
    private final WorkspaceRoleService workspaceRoleService;
    private final UserImIdentityService userImIdentityService;
    private final NotifyService notifyService;
    private final AuditLogService auditLogService;
    private final WorkspaceCreationPermissionService workspaceCreationPermissionService;

    public UserAdminService(UserDao userDao, UserService userService,
                            UserDeletionService userDeletionService,
                            WorkspaceDao workspaceDao, WorkspaceMemberDao workspaceMemberDao,
                            WorkspaceService workspaceService, WorkspaceRoleService workspaceRoleService,
                            UserImIdentityService userImIdentityService,
                            NotifyService notifyService, AuditLogService auditLogService,
                            WorkspaceCreationPermissionService workspaceCreationPermissionService) {
        this.userDao = userDao;
        this.userService = userService;
        this.userDeletionService = userDeletionService;
        this.workspaceDao = workspaceDao;
        this.workspaceMemberDao = workspaceMemberDao;
        this.workspaceService = workspaceService;
        this.workspaceRoleService = workspaceRoleService;
        this.userImIdentityService = userImIdentityService;
        this.notifyService = notifyService;
        this.auditLogService = auditLogService;
        this.workspaceCreationPermissionService = workspaceCreationPermissionService;
    }

    public UserAdminListVO page(String keyword, String status, String type, Boolean canCreateWorkspace,
                                int page, int size) {
        int pageNum = Math.max(page, 1);
        int pageSize = Math.min(Math.max(size, 1), PAGE_SIZE_MAX);
        String kw = trimToNull(keyword);
        String statusFilter = normalizeStatus(status);
        String typeFilter = normalizeType(type);
        boolean defaultAllowed = workspaceCreationPermissionService.globalDefaultAllowed();

        UserAdminListVO result = new UserAdminListVO();
        result.setPageNum(pageNum);
        result.setPageSize(pageSize);
        // The all-users total is shown fixed and never follows the filters; the filtered total is the paginator's own count.
        result.setTotalAll(userDao.countAllUsers());
        result.setTotal(userDao.countUsersForAdmin(kw, statusFilter, typeFilter,
                canCreateWorkspace, defaultAllowed));
        for (UserDO user : userDao.searchUsersForAdmin(kw, statusFilter, typeFilter,
                canCreateWorkspace, defaultAllowed, (pageNum - 1) * pageSize, pageSize)) {
            result.getList().add(toVO(user, defaultAllowed));
        }
        return result;
    }

    public UserAdminUserVO detail(Long targetUserId) {
        UserDO user = userDao.findByIdIncludingDeleted(targetUserId);
        if (user == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null, "User does not exist.");
        }
        return toVO(user, workspaceCreationPermissionService.globalDefaultAllowed());
    }

    /** Edit nickname/email/phone: same validation as the personal center, but an admin email change does not require the user's own verification code and the new email is marked unverified. */
    public UserAdminUserVO updateProfile(Long targetUserId, UpdateProfileRequest req, Long operatorId) {
        UserDO target = requireActiveUser(targetUserId);
        userService.updateProfileByAdmin(targetUserId, req);
        audit(operatorId, "USER_PROFILE_UPDATE", target);
        return detail(targetUserId);
    }

    /** Reset the login password: no old-password check, the backend re-verifies that the two inputs match; on success the target user is notified via in-app message + IM (the content never contains the password). */
    public void resetPassword(Long targetUserId, AdminResetPasswordRequest req, Long operatorId) {
        UserDO target = requireActiveUser(targetUserId);
        String newPassword = req == null ? null : req.getNewPassword();
        String confirmPassword = req == null ? null : req.getConfirmPassword();
        if (!Objects.equals(newPassword, confirmPassword)) {
            throw new BizException(ErrorCode.USER_ADMIN_PASSWORD_MISMATCH);
        }
        userService.resetPassword(targetUserId, newPassword);
        notifyPasswordReset(target);
        audit(operatorId, "USER_PASSWORD_RESET", target);
        LOGGER.info("User password reset by admin targetId={} operatorId={}", targetUserId, operatorId);
    }

    /** Admin-side deletion: the same implementation as personal-center self-deactivation, additionally forbidding deleting yourself. */
    public void delete(Long targetUserId, String confirmUsername, Long operatorId) {
        userDeletionService.delete(targetUserId, operatorId, confirmUsername, true);
    }

    public void restore(Long targetUserId, Long operatorId) {
        userDeletionService.restore(targetUserId, operatorId);
    }

    /**
     * Registration review: approval moves to normal state; rejection reuses logical deletion and releases the
     * username/email. Only non-deleted pending-review records can transition, and among concurrent operations
     * only the first successful one takes effect.
     */
    public UserAdminUserVO reviewRegistration(Long targetUserId, String decision, Long operatorId) {
        String normalized = decision == null ? "" : decision.trim().toUpperCase(Locale.ROOT);
        UserDO target = requireExistingUser(targetUserId);
        if ("APPROVE".equals(normalized)) {
            if (userDao.approvePendingReview(targetUserId) != 1) {
                throw new BizException(ErrorCode.USER_REGISTRATION_REVIEW_ALREADY_HANDLED);
            }
            audit(operatorId, "USER_REGISTRATION_APPROVE", target);
            LOGGER.info("Registration approved targetId={} operatorId={}", targetUserId, operatorId);
        } else if ("REJECT".equals(normalized)) {
            userDeletionService.rejectPendingRegistration(targetUserId, operatorId);
        } else {
            throw new BizException(ErrorCode.USER_REGISTRATION_REVIEW_DECISION_INVALID);
        }
        return detail(targetUserId);
    }

    /** Platform-level personal workspace-creation grant: rejected while the global switch is on; platform administrators can always create and cannot be modified. */
    public UserAdminUserVO updateWorkspaceCreationPermission(Long targetUserId, Boolean allowed,
                                                            Long operatorId) {
        // A missing field must not be treated as a revocation: require an explicit allowed boolean.
        if (allowed == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID,
                    "user.workspace_creation_allowed_required", null, "The allowed field is required.");
        }
        boolean grant = allowed;
        UserDO updated = workspaceCreationPermissionService.updateGrant(targetUserId, grant);
        audit(operatorId, grant ? "USER_WORKSPACE_CREATION_GRANT" : "USER_WORKSPACE_CREATION_REVOKE", updated);
        LOGGER.info("Workspace creation permission changed targetId={} allowed={} operatorId={}",
                targetUserId, grant, operatorId);
        return detail(targetUserId);
    }

    public List<UserAdminWorkspaceVO> listWorkspaces(Long targetUserId) {
        requireExistingUser(targetUserId);
        List<UserAdminWorkspaceVO> result = new ArrayList<>();
        // A deleted user's memberships were cleaned up with the deletion, so the list is naturally empty.
        for (WorkspaceMembershipDO membership : workspaceDao.listMembershipsByUser(targetUserId)) {
            UserAdminWorkspaceVO vo = new UserAdminWorkspaceVO();
            vo.setWorkspaceId(membership.getId());
            vo.setName(membership.getName());
            vo.setAccessLevel(membership.getAccessLevel());
            vo.setIsOwner(Objects.equals(membership.getOwnerId(), targetUserId));
            vo.setJoinedAt(membership.getJoinedAt());
            result.add(vo);
        }
        return result;
    }

    /** Add to a workspace: read-only by default; the level is resolved to a built-in role and handed to the workspace-side addMember (which can revive a historically soft-deleted membership). */
    public List<UserAdminWorkspaceVO> addWorkspace(Long targetUserId, UserWorkspaceAddRequest req,
                                                   Long operatorId) {
        requireActiveUser(targetUserId);
        if (req == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.request_required", null,
                    "Request is required.");
        }
        requireWorkspace(req.getWorkspaceId());
        WorkspaceAccessLevel level = parseLevelOrDefault(req.getAccessLevel());
        WorkspaceRoleDO role = workspaceRoleService.builtIn(req.getWorkspaceId(), level);
        workspaceService.addMember(req.getWorkspaceId(), targetUserId, role.getId(), operatorId);
        return listWorkspaces(targetUserId);
    }

    /** Adjust the workspace level: the level is resolved to a built-in role and goes through the workspace-side member role change; a blank level is invalid. */
    public List<UserAdminWorkspaceVO> updateWorkspaceLevel(Long targetUserId, Long workspaceId,
                                                           String requestedLevel, Long operatorId) {
        requireActiveUser(targetUserId);
        requireWorkspace(workspaceId);
        if (requestedLevel == null || requestedLevel.isBlank()) {
            throw new BizException(ErrorCode.WORKSPACE_ACCESS_LEVEL_INVALID);
        }
        WorkspaceAccessLevel level = parseLevel(requestedLevel);
        WorkspaceRoleDO role = workspaceRoleService.builtIn(workspaceId, level);
        workspaceService.updateMemberRole(workspaceId, targetUserId, role.getId(), operatorId);
        return listWorkspaces(targetUserId);
    }

    public List<UserAdminWorkspaceVO> removeWorkspace(Long targetUserId, Long workspaceId,
                                                      Long operatorId) {
        requireActiveUser(targetUserId);
        requireWorkspace(workspaceId);
        workspaceService.removeMember(workspaceId, targetUserId, operatorId);
        return listWorkspaces(targetUserId);
    }

    public List<UserImIdentityVO> listImIdentities(Long targetUserId) {
        requireExistingUser(targetUserId);
        return userImIdentityService.list(targetUserId);
    }

    /** Set/clear the employee ID: the persisted creator/modifier record the actual operator (the admin), and an audit entry is written. */
    public UserImIdentityVO updateImIdentity(Long targetUserId, String provider, String externalUserId,
                                             Long operatorId) {
        UserDO target = requireActiveUser(targetUserId);
        UserImIdentityVO result = userImIdentityService.update(targetUserId, provider, externalUserId, operatorId);
        UserPlatformAudit.record(auditLogService, auditTenantId(targetUserId, operatorId), operatorId,
                "USER_IM_IDENTITY_CHANGED", targetUserId, UserAccountStates.displayName(target));
        LOGGER.info("User IM identity changed by admin targetId={} provider={} operatorId={}",
                targetUserId, provider, operatorId);
        return result;
    }

    public void sendTestIm(Long targetUserId, String provider, Long operatorId) {
        requireActiveUser(targetUserId);
        userImIdentityService.sendTest(targetUserId, provider);
        LOGGER.info("User IM identity test sent by admin targetId={} provider={} operatorId={}",
                targetUserId, provider, operatorId);
    }

    private UserDO requireExistingUser(Long targetUserId) {
        UserDO user = userDao.findByIdIncludingDeleted(targetUserId);
        if (user == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null, "User does not exist.");
        }
        return user;
    }

    /** Mutations are only open to normal users: deleted/legacy-deactivated accounts are always read-only. */
    private UserDO requireActiveUser(Long targetUserId) {
        UserDO user = requireExistingUser(targetUserId);
        if (!UserAccountStates.NORMAL.equals(UserAccountStates.statusOf(user))) {
            throw new BizException(ErrorCode.USER_ADMIN_READONLY);
        }
        return user;
    }

    private void requireWorkspace(Long workspaceId) {
        WorkspaceDO workspace = workspaceId == null ? null : workspaceDao.findById(workspaceId);
        if (workspace == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "workspace.not_found", null, "Workspace does not exist.");
        }
    }

    /**
     * The notification's owning workspace is the target user's earliest joined active workspace (requirement §8.1);
     * with no active workspace no in-app message is produced. A notification failure does not roll back the
     * completed password change; it only logs an error.
     */
    private void notifyPasswordReset(UserDO target) {
        Long tenantId = workspaceMemberDao.findEarliestActiveWorkspaceId(target.getId());
        if (tenantId == null) {
            LOGGER.info("Password reset notification skipped: no active workspace userId={}", target.getId());
            return;
        }
        String resetTime = LocalDateTime.now().format(RESET_TIME_FORMAT);
        NotifyEvent event = new NotifyEvent();
        event.setTenantId(tenantId);
        event.setType(PASSWORD_RESET_TYPE);
        event.setTitle("Your password has been reset");
        event.setTitleKey("notification.password_reset_by_admin.title");
        event.setContent("Your account password was reset by a platform administrator at " + resetTime
                + ". Sign in with the new password; if this was not you, contact a platform administrator immediately");
        event.setContentKey("notification.password_reset_by_admin.content");
        event.setContentArgs(new Object[]{resetTime});
        event.setRefType("USER");
        event.setRefId(target.getId());
        event.setRecipientIds(List.of(target.getId()));
        try {
            notifyService.notify(event);
        } catch (RuntimeException e) {
            LOGGER.error("Password reset notification failed userId={}", target.getId(), e);
        }
    }

    private void audit(Long operatorId, String action, UserDO target) {
        UserPlatformAudit.record(auditLogService, auditTenantId(target.getId(), operatorId), operatorId,
                action, target.getId(), UserAccountStates.displayName(target));
    }

    private Long auditTenantId(Long targetUserId, Long operatorId) {
        return UserPlatformAudit.resolveTenantId(workspaceMemberDao, targetUserId, operatorId);
    }

    /** The list page computes the global switch once and passes it down, avoiding N+1 queries from reading the switch per row. */
    private UserAdminUserVO toVO(UserDO user, boolean defaultAllowed) {
        String status = UserAccountStates.statusOf(user);
        UserAdminUserVO vo = new UserAdminUserVO();
        vo.setId(user.getId());
        vo.setUsername(UserAccountStates.isDeleted(user) ? user.getDeletedUsername() : user.getUsername());
        vo.setNickname(user.getNickname());
        vo.setEmail(UserAccountStates.isDeleted(user) ? user.getDeletedEmail() : user.getEmail());
        vo.setPhone(user.getPhone());
        vo.setStatus(status);
        vo.setIsAdmin(Integer.valueOf(1).equals(user.getIsAdmin()));
        vo.setCreatedAt(user.getGmtCreate());
        vo.setLastLoginAt(user.getLastLoginAt());
        vo.setEditable(UserAccountStates.NORMAL.equals(status));
        vo.setRestorable(UserAccountStates.DELETED.equals(status));
        boolean active = UserAccountStates.NORMAL.equals(status);
        boolean admin = Integer.valueOf(1).equals(user.getIsAdmin());
        vo.setCanCreateWorkspace(workspaceCreationPermissionService.canCreate(user, defaultAllowed));
        vo.setWorkspaceCreationEditable(active && !admin && !defaultAllowed);
        vo.setWorkspaceCreationGlobalDefaultAllowed(defaultAllowed);
        vo.setWorkspaceCreationAdminLocked(admin);
        if (UserAccountStates.DELETED.equals(status)) {
            vo.setDeletedAt(user.getDeletedAt());
            vo.setDeletedById(user.getDeletedBy());
            vo.setDeletedByName(deletedByName(user.getDeletedBy()));
        }
        return vo;
    }

    /** The deletion operator is displayed via the unified resolution rules of requirement §5 (self-deactivation shows the user themselves). */
    private String deletedByName(Long deletedBy) {
        if (deletedBy == null) {
            return null;
        }
        return UserAccountStates.displayName(userDao.findByIdIncludingDeleted(deletedBy));
    }

    private static String normalizeStatus(String status) {
        String normalized = normalizeFilter(status);
        if (normalized == null) {
            return null;
        }
        if (UserAccountStates.NORMAL.equals(normalized)
                || UserAccountStates.PENDING_REVIEW.equals(normalized)
                || UserAccountStates.DEACTIVATED.equals(normalized)
                || UserAccountStates.DELETED.equals(normalized)) {
            return normalized;
        }
        throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.filter_invalid", null, "Invalid filter value");
    }

    private static String normalizeType(String type) {
        String normalized = normalizeFilter(type);
        if (normalized == null || "ADMIN".equals(normalized) || "USER".equals(normalized)) {
            return normalized;
        }
        throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.filter_invalid", null, "Invalid filter value");
    }

    /** ALL and a blank value are equivalent to no filter. */
    private static String normalizeFilter(String value) {
        String trimmed = trimToNull(value);
        if (trimmed == null || "ALL".equalsIgnoreCase(trimmed)) {
            return null;
        }
        return trimmed.toUpperCase(Locale.ROOT);
    }

    private static WorkspaceAccessLevel parseLevelOrDefault(String requested) {
        return requested == null || requested.isBlank()
                ? WorkspaceAccessLevel.READ_ONLY : parseLevel(requested);
    }

    private static WorkspaceAccessLevel parseLevel(String requested) {
        try {
            return WorkspaceAccessLevel.valueOf(requested.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw new BizException(ErrorCode.WORKSPACE_ACCESS_LEVEL_INVALID);
        }
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
