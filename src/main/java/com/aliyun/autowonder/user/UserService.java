package com.aliyun.autowonder.user;

import com.aliyun.autowonder.access.SystemAdminService;
import com.aliyun.autowonder.auth.jwt.JwtProperties;
import com.aliyun.autowonder.auth.jwt.JwtService;
import com.aliyun.autowonder.auth.jwt.TokenPayload;
import com.aliyun.autowonder.auth.session.SessionIssuanceService;
import com.aliyun.autowonder.auth.session.SessionService;
import com.aliyun.autowonder.common.crypto.PasswordEncoderUtil;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.email.EmailVerificationPolicyService;
import com.aliyun.autowonder.email.EmailVerificationService;
import com.aliyun.autowonder.feature.PlatformFeatureSwitchService;
import com.aliyun.autowonder.user.dto.ChangePasswordRequest;
import com.aliyun.autowonder.user.dto.LoginRequest;
import com.aliyun.autowonder.user.dto.LoginResponse;
import com.aliyun.autowonder.user.dto.LogoutRequest;
import com.aliyun.autowonder.user.dto.RegisterRequest;
import com.aliyun.autowonder.user.dto.RegisterResponse;
import com.aliyun.autowonder.user.dto.UpdateProfileRequest;
import com.aliyun.autowonder.user.dto.UserVO;
import com.aliyun.autowonder.user.dto.UserProfileVO;
import com.aliyun.autowonder.user.event.UserRegistrationReviewRequestedEvent;
import com.aliyun.autowonder.workspace.WorkspaceMemberDO;
import com.aliyun.autowonder.workspace.WorkspaceMemberDao;
import com.aliyun.autowonder.workspace.WorkspaceDao;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Date;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class UserService {
    private static final Pattern EMAIL_PATTERN =
            Pattern.compile("^[A-Za-z0-9+_.-]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+$");
    private static final Pattern PHONE_PATTERN = Pattern.compile("^\\+?[0-9][0-9 -]*$");
    /**
     * Reserved namespace for logical-deletion tombstone usernames ({@code #deleted-{id}}); registration is forbidden here.
     * uk_username inherits the database default collation (case/accent-insensitive), so comparing only the
     * {@code #deleted-} literal would not stop equivalent variants like {@code #DELETED-{id}} or {@code #déleted-{id}};
     * the entire {@code #} prefix is therefore reserved.
     */
    public static final String RESERVED_USERNAME_PREFIX = "#";
    /** Minimum password length, consistent with the frontend. */
    private static final int MIN_PASSWORD_LENGTH = 6;

    private final UserDao userDao;
    private final JwtService jwtService;
    private final SessionService sessionService;
    private final JwtProperties jwtProperties;
    private final WorkspaceMemberDao workspaceMemberDao;
    private final WorkspaceDao workspaceDao;
    private final SystemAdminService systemAdminService;
    private final SessionIssuanceService sessionIssuanceService;
    private final PlatformFeatureSwitchService featureSwitchService;
    private final WorkspaceCreationPermissionService workspaceCreationPermissionService;
    private final ApplicationEventPublisher eventPublisher;

    /**
     * Optional email-verification dependencies: the existing constructor signature is preserved and Spring injects
     * these at runtime; when absent, treat verification as disabled.
     */
    @Autowired(required = false)
    private EmailVerificationPolicyService emailVerificationPolicyService;
    @Autowired(required = false)
    private EmailVerificationService emailVerificationService;

    public UserService(UserDao userDao, JwtService jwtService,
                       SessionService sessionService, JwtProperties jwtProperties,
                       WorkspaceMemberDao workspaceMemberDao, WorkspaceDao workspaceDao,
                       SystemAdminService systemAdminService,
                       SessionIssuanceService sessionIssuanceService,
                       PlatformFeatureSwitchService featureSwitchService,
                       WorkspaceCreationPermissionService workspaceCreationPermissionService,
                       ApplicationEventPublisher eventPublisher) {
        this.userDao = userDao;
        this.jwtService = jwtService;
        this.sessionService = sessionService;
        this.jwtProperties = jwtProperties;
        this.workspaceMemberDao = workspaceMemberDao;
        this.workspaceDao = workspaceDao;
        this.systemAdminService = systemAdminService;
        this.sessionIssuanceService = sessionIssuanceService;
        this.featureSwitchService = featureSwitchService;
        this.workspaceCreationPermissionService = workspaceCreationPermissionService;
        this.eventPublisher = eventPublisher;
    }

    /**
     * Self-service registration: the review switch is read once inside the transaction and decides whether the
     * account is written as pending review or normal. With the switch off the original post-registration redirect
     * is kept; existing pending accounts are never rewritten when the switch changes.
     */
    @Transactional
    public RegisterResponse register(RegisterRequest req) {
        if (req.getUsername() == null || req.getUsername().isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.username_required", null,
                    "Username is required.");
        }
        // Logical deletion rewrites the username to #deleted-{id} to free the unique key; tombstone names must be
        // unreachable from registration, or a same-name placeholder row would make a later deletion collide with uk_username.
        if (req.getUsername().startsWith(RESERVED_USERNAME_PREFIX)) {
            throw new BizException(ErrorCode.USER_ADMIN_USERNAME_RESERVED);
        }
        if (userDao.findByUsername(req.getUsername()) != null) {
            throw BizException.keyed(ErrorCode.CONFLICT, "user.username_exists", null,
                    "Username already exists.");
        }
        boolean reviewRequired = featureSwitchService.registrationReviewEnabled();
        boolean emailVerificationOn = emailVerificationPolicyService != null
                && emailVerificationPolicyService.verificationEnabled();
        String email = trimToNull(req.getEmail());
        if (email != null && emailVerificationPolicyService != null
                && !emailVerificationPolicyService.isEmailCompliant(email)) {
            throw new BizException(ErrorCode.EMAIL_SUFFIX_NOT_ALLOWED);
        }
        if (emailVerificationOn && (email == null || emailVerificationService == null)) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.email_required", null,
                    "Email is required");
        }
        UserDO user = new UserDO();
        user.setUsername(req.getUsername());
        user.setEmail(email);
        user.setVerificationInvalidated(0);
        if (emailVerificationOn) {
            // Registration verifies the email first: the verification proof is consumed after a successful insert,
            // so a failed insert does not burn the proof.
            Date verifiedAt = new Date();
            user.setVerifiedEmail(email);
            user.setVerifiedAt(verifiedAt);
            user.setFirstVerifiedAt(verifiedAt);
        }
        user.setNickname(req.getNickname());
        user.setPasswordHash(PasswordEncoderUtil.encode(req.getPassword()));
        user.setStatus(reviewRequired
                ? UserAccountStates.STATUS_PENDING_REVIEW
                : UserAccountStates.STATUS_NORMAL);
        try {
            userDao.insert(user);
        } catch (DuplicateKeyException e) {
            throw BizException.keyed(ErrorCode.CONFLICT, "user.email_in_use", null,
                    "Email is already in use.");
        }
        if (emailVerificationOn) {
            // Consume the registration verification proof within the same transaction semantics: an invalid proof
            // rolls back account creation.
            emailVerificationService.consumeRegisterProof(req.getEmailVerificationProof(), email);
        }
        // New-install initialization: the first active user registered on a platform that has
        // no admin yet becomes the platform admin. Pending registrations never become admins.
        if (!reviewRequired) {
            systemAdminService.ensureSystemAdmin();
        }

        RegisterResponse response = RegisterResponse.from(toUserVO(user));
        if (reviewRequired) {
            response.setReviewRequired(true);
            response.setAdministratorContacts(workspaceCreationPermissionService.availableAdministratorContacts());
            // After commit, listeners send the platform in-app notification in each recipient's language; a single
            // failure does not affect the registration result.
            eventPublisher.publishEvent(new UserRegistrationReviewRequestedEvent(
                    user.getId(), user.getNickname(), user.getUsername()));
        }
        return response;
    }

    public LoginResponse login(LoginRequest req) {
        UserDO user = userDao.findByUsername(req.getUsername());
        // A pure-SSO account carries no password hash at all; it simply cannot pass password login.
        if (user == null || user.getPasswordHash() == null
                || !PasswordEncoderUtil.matches(req.getPassword(), user.getPasswordHash())) {
            throw BizException.keyed(ErrorCode.UNAUTHORIZED, "user.credentials_incorrect", null,
                    "Incorrect username or password.");
        }
        if (UserAccountStates.isLegacyDeactivated(user)) {
            throw new BizException(ErrorCode.DEACTIVATION_ACCOUNT_DISABLED);
        }
        // With correct credentials a pending account gets no session — only the review hint and administrator
        // contacts; wrong credentials keep the original error.
        if (UserAccountStates.isPendingReview(user)) {
            throw new RegistrationReviewPendingException(
                    workspaceCreationPermissionService.availableAdministratorContacts());
        }
        return sessionIssuanceService.issue(user);
    }

    public void logout(LogoutRequest req) {
        if (req != null && req.getRefreshToken() != null) {
            sessionService.revokeRefresh(req.getRefreshToken());
        }
    }

    /** Background polling and auto-reconnect only reissue the access token; they do not extend the session expiry. */
    public String refreshAccessToken(String refreshToken, Long workspaceId) {
        return refreshAccessToken(refreshToken, workspaceId, false);
    }

    public String refreshAccessToken(String refreshToken, Long workspaceId, boolean userActivity) {
        if (refreshToken == null || refreshToken.isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.refresh_token_required", null,
                    "refreshToken is required.");
        }
        Long userId = sessionService.getUserIdByRefresh(refreshToken);
        if (userId == null) {
            throw BizException.keyed(ErrorCode.UNAUTHORIZED, "user.refresh_token_expired", null,
                    "Refresh token is invalid or expired.");
        }
        // Pending or deleted accounts cannot reissue an access token even if they still hold a refresh token.
        UserDO sessionUser = userDao.findById(userId);
        if (sessionUser == null) {
            throw BizException.keyed(ErrorCode.UNAUTHORIZED, "user.refresh_token_expired", null,
                    "Refresh token is invalid or expired.");
        }
        if (UserAccountStates.isPendingReview(sessionUser)) {
            throw new RegistrationReviewPendingException(
                    workspaceCreationPermissionService.availableAdministratorContacts());
        }
        if (UserAccountStates.isLegacyDeactivated(sessionUser)) {
            throw new BizException(ErrorCode.DEACTIVATION_ACCOUNT_DISABLED);
        }
        if (userActivity && sessionService.extendRefreshSession(
                refreshToken, (int) jwtProperties.getRefreshTtlSeconds())
                == SessionService.RenewalOutcome.SESSION_MISSING) {
            // Signed out or revoked after reading the session but before extending it: never sign a new access
            // token for an invalidated session.
            throw BizException.keyed(ErrorCode.UNAUTHORIZED, "user.refresh_token_expired", null,
                    "Refresh token is invalid or expired.");
        }
        // Email-verification gate: the refresh token cannot bypass it; restricted accounts must complete verification first.
        if (emailVerificationPolicyService != null) {
            emailVerificationPolicyService.requireUsable(sessionUser);
        }
        String jti = UUID.randomUUID().toString();
        return jwtService.signAccess(
                new TokenPayload(userId, resolveWorkspaceClaim(userId, workspaceId), jti));
    }

    // AuthFilter reads the workspace claim back into the request context, so signing it as null
    // detaches the session from its workspace and every workspace-scoped call fails 11001.
    // The claim is re-validated instead of trusted: the caller declares, the server decides.
    private Long resolveWorkspaceClaim(Long userId, Long workspaceId) {
        if (workspaceId == null) {
            return null;
        }
        if (workspaceDao.countUsable(workspaceId) == 0) {
            throw new BizException(ErrorCode.ORG_DELETED_OR_DISABLED);
        }
        WorkspaceMemberDO member = workspaceMemberDao.findByWorkspaceAndUser(workspaceId, userId);
        if (member == null
                || !Integer.valueOf(0).equals(member.getStatus())
                || !Integer.valueOf(0).equals(member.getIsDeleted())) {
            return null;
        }
        return workspaceId;
    }

    public void changePassword(Long userId, ChangePasswordRequest req) {
        if (req.getOldPassword() == null || req.getOldPassword().isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.old_password_required", null,
                    "Old password is required.");
        }
        if (req.getNewPassword() == null || req.getNewPassword().isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.new_password_required", null,
                    "New password is required.");
        }
        UserDO user = userDao.findById(userId);
        if (user == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null,
                    "User does not exist.");
        }
        if (user.getPasswordHash() == null
                || !PasswordEncoderUtil.matches(req.getOldPassword(), user.getPasswordHash())) {
            throw BizException.keyed(ErrorCode.UNAUTHORIZED, "user.old_password_incorrect", null,
                    "Incorrect old password.");
        }
        userDao.updatePasswordHash(userId, PasswordEncoderUtil.encode(req.getNewPassword()));
    }

    public UserProfileVO getProfile(Long userId) {
        UserDO user = userDao.findById(userId);
        if (user == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null,
                    "User does not exist.");
        }
        return toProfileVO(user);
    }

    /**
     * Admin password reset: no old-password check, but the password-strength threshold matches registration
     * (at least {@value #MIN_PASSWORD_LENGTH} characters). The account-state guard (deleted/deactivated accounts
     * are read-only) is enforced uniformly by the caller UserAdminService.
     */
    public void resetPassword(Long targetUserId, String newPassword) {
        if (newPassword == null || newPassword.isBlank()) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.new_password_required", null,
                    "New password is required.");
        }
        if (newPassword.length() < MIN_PASSWORD_LENGTH) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.new_password_too_short",
                    new Object[]{MIN_PASSWORD_LENGTH},
                    "New password must be at least " + MIN_PASSWORD_LENGTH + " characters");
        }
        if (userDao.updatePasswordHash(targetUserId, PasswordEncoderUtil.encode(newPassword)) != 1) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null,
                    "User does not exist.");
        }
    }

    public UserProfileVO updateProfile(Long userId, UpdateProfileRequest req) {
        return updateProfile(userId, req, false);
    }

    private UserProfileVO updateProfile(Long userId, UpdateProfileRequest req, boolean adminInitiated) {
        if (req == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.request_required", null,
                    "Request is required.");
        }
        String nickname = trimToNull(req.getNickname());
        if (nickname == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.nickname_required", null,
                    "Nickname is required.");
        }
        if (nickname.length() > 64) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.nickname_too_long", new Object[]{64},
                    "Nickname must not exceed 64 characters.");
        }
        String email = trimToNull(req.getEmail());
        if (email != null) {
            if (email.length() > 128) {
                throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.email_too_long", new Object[]{128},
                    "Email must not exceed 128 characters.");
            }
            if (!EMAIL_PATTERN.matcher(email).matches()) {
                throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.email_invalid", null,
                    "Invalid email format.");
            }
        }
        String phone = trimToNull(req.getPhone());
        if (phone != null) {
            if (phone.length() > 32) {
                throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.phone_too_long", new Object[]{32},
                    "Contact information must not exceed 32 characters.");
            }
            if (!PHONE_PATTERN.matcher(phone).matches()) {
                throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.phone_invalid", null,
                    "Contact information supports only digits, spaces and hyphens, with an optional + international dialing prefix.");
            }
        }
        UserDO existing = userDao.findById(userId);
        if (existing == null) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "user.not_found", null,
                    "User does not exist.");
        }
        boolean verificationOn = emailVerificationPolicyService != null
                && emailVerificationPolicyService.verificationEnabled();
        String currentEmail = trimToNull(existing.getEmail());
        boolean emailChanged = !Objects.equals(currentEmail, email);
        if (!emailChanged) {
            // In-place verification when the current email was unverified: once the code check passes and save is
            // clicked it must be persisted, keeping the original first-verification time; without a proof the
            // unverified state is kept.
            String proof = req.getEmailVerificationProof();
            boolean proofProvided = proof != null && !proof.isBlank();
            if (verificationOn && !adminInitiated && email != null && proofProvided) {
                if (emailVerificationService == null) {
                    throw new BizException(ErrorCode.EMAIL_VERIFICATION_DISABLED);
                }
                // The suffix policy may change while the proof is still valid; re-check against the current policy
                // before consuming it.
                if (emailVerificationPolicyService != null
                        && !emailVerificationPolicyService.isEmailCompliant(email)) {
                    throw new BizException(ErrorCode.EMAIL_SUFFIX_NOT_ALLOWED);
                }
                emailVerificationService.consumeProfileProof(userId, email, proof);
                Date now = new Date();
                Date firstVerifiedAt = existing.getFirstVerifiedAt() == null
                        ? now : existing.getFirstVerifiedAt();
                try {
                    userDao.updateProfileWithEmail(userId, nickname, email, phone,
                            email, now, firstVerifiedAt, 0);
                } catch (DuplicateKeyException e) {
                    throw BizException.keyed(ErrorCode.CONFLICT, "user.email_in_use", null,
                            "Email is already in use.");
                }
                return getProfile(userId);
            }
            userDao.updateProfile(userId, nickname, email, phone);
            return getProfile(userId);
        }

        // Even with email verification off, the suffix whitelist still constrains email changes.
        if (email != null && emailVerificationPolicyService != null
                && !emailVerificationPolicyService.isEmailCompliant(email)) {
            throw new BizException(ErrorCode.EMAIL_SUFFIX_NOT_ALLOWED);
        }
        if (verificationOn && email == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "user.email_required", null,
                    "Email is required");
        }

        String verifiedEmail = null;
        Date verifiedAt = null;
        Date firstVerifiedAt = existing.getFirstVerifiedAt();
        int invalidated = 1;
        if (verificationOn && !adminInitiated) {
            // Regular profile: the new email is atomically replaced only after successful verification and clicking
            // save; the proof is bound to the user, the purpose and the target email.
            if (emailVerificationService == null) {
                throw new BizException(ErrorCode.EMAIL_VERIFICATION_DISABLED);
            }
            emailVerificationService.consumeProfileProof(userId, email, req.getEmailVerificationProof());
            Date now = new Date();
            verifiedEmail = email;
            verifiedAt = now;
            if (firstVerifiedAt == null) {
                firstVerifiedAt = now;
            }
            invalidated = 0;
        }
        try {
            userDao.updateProfileWithEmail(userId, nickname, email, phone,
                    verifiedEmail, verifiedAt, firstVerifiedAt, invalidated);
        } catch (DuplicateKeyException e) {
            throw BizException.keyed(ErrorCode.CONFLICT, "user.email_in_use", null,
                    "Email is already in use.");
        }
        return getProfile(userId);
    }

    /** Admin email change: no proof from the user is required, but the new email is immediately marked unverified for the user to verify themselves. */
    public UserProfileVO updateProfileByAdmin(Long userId, UpdateProfileRequest req) {
        return updateProfile(userId, req, true);
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private UserProfileVO toProfileVO(UserDO user) {
        UserProfileVO vo = new UserProfileVO();
        vo.setId(user.getId());
        vo.setUsername(user.getUsername());
        vo.setNickname(user.getNickname());
        vo.setEmail(user.getEmail());
        vo.setPhone(user.getPhone());
        vo.setCanCreateWorkspace(workspaceCreationPermissionService.canCreate(user));
        boolean verified = emailVerificationPolicyService != null
                ? emailVerificationPolicyService.isEmailVerified(user)
                : user.getVerifiedEmail() != null
                    && user.getEmail() != null
                    && user.getVerifiedEmail().trim().equalsIgnoreCase(user.getEmail().trim());
        vo.setEmailVerified(verified);
        vo.setEmailVerifiedAt(verified ? user.getVerifiedAt() : null);
        return vo;
    }

    private UserVO toUserVO(UserDO user) {
        UserVO vo = new UserVO();
        vo.setId(user.getId());
        vo.setUsername(user.getUsername());
        vo.setNickname(user.getNickname());
        vo.setEmail(user.getEmail());
        vo.setIsAdmin(Integer.valueOf(1).equals(user.getIsAdmin()));
        return vo;
    }
}
