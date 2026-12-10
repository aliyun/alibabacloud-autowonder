package com.aliyun.autowonder.user;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Collection;
import java.util.List;

@Mapper
public interface UserDao {
    int insert(UserDO user);

    UserDO findByUsername(@Param("username") String username);

    List<UserDO> findByUsernameOrNickname(@Param("name") String name);

    UserDO findById(@Param("id") Long id);

    /** Row-locks the target account: SSO same-name auto-binding serializes concurrent first logins before establishing the identity binding. */
    UserDO lockById(@Param("id") Long id);

    List<UserDO> listByIds(@Param("ids") Collection<Long> ids);

    Long findFirstActiveUserId();

    long countSystemAdmins();

    /** Completion marker for the one-shot platform-admin init migration (platform_admin_init row). */
    boolean isPlatformAdminInitDone();

    /** Idempotent INSERT of the one-shot migration completion marker. */
    int markPlatformAdminInitDone();

    /** Idempotent: the {@code is_admin = 0} guard makes a repeat call a no-op. */
    int markSystemAdmin(@Param("id") Long id);

    /** Idempotent: the {@code is_admin = 1} guard makes a repeat call a no-op. */
    int revokeSystemAdmin(@Param("id") Long id);

    List<UserDO> listSystemAdmins();

    List<UserDO> searchSystemAdminCandidates(@Param("keyword") String keyword,
                                             @Param("limit") int limit);

    List<UserDO> searchWorkspaceCandidates(@Param("tenantId") Long tenantId,
                                      @Param("keyword") String keyword,
                                      @Param("limit") int limit);

    int updatePasswordHash(@Param("id") Long id, @Param("passwordHash") String passwordHash);

    /** Updates only the self-service basic-profile columns; email uniqueness stays with uk_email. */
    int updateProfile(@Param("id") Long id,
                      @Param("nickname") String nickname,
                      @Param("email") String email,
                      @Param("phone") String phone);

    /** SSO profile sync: overwrites only the nickname; does not clear other columns. */
    int updateNickname(@Param("id") Long id, @Param("nickname") String nickname);

    /** SSO profile sync: overwrites only the email; uk_email conflicts are caught and skipped by the caller. */
    int updateEmail(@Param("id") Long id, @Param("email") String email);

    /**
     * The email change and its verification evidence are persisted in a single UPDATE: successful verification
     * writes verified_email/verified_at; changing the email while unverified or while verification is off clears
     * the evidence and sets the invalidated flag.
     */
    int updateProfileWithEmail(@Param("id") Long id,
                               @Param("nickname") String nickname,
                               @Param("email") String email,
                               @Param("phone") String phone,
                               @Param("verifiedEmail") String verifiedEmail,
                               @Param("verifiedAt") java.util.Date verifiedAt,
                               @Param("firstVerifiedAt") java.util.Date firstVerifiedAt,
                               @Param("verificationInvalidated") int verificationInvalidated);

    /** Explicit completion action on the restricted verification page: atomically updates the email and verification state. */
    int updateEmailWithVerification(@Param("id") Long id,
                                    @Param("email") String email,
                                    @Param("verifiedEmail") String verifiedEmail,
                                    @Param("verifiedAt") java.util.Date verifiedAt,
                                    @Param("firstVerifiedAt") java.util.Date firstVerifiedAt);

    /** Suffix policy change: revokes verification validity but keeps the snapshot for auditing. */
    int invalidateEmailVerification(@Param("id") Long id);

    /** Suffix policy recomputation scope: all non-deleted accounts. */
    List<UserDO> listUsersForVerificationPolicy();

    /** Forced-verification notification scope: accounts in normal state whose email is unverified. */
    List<UserDO> listUnverifiedActiveUsers();

    UserDO findActiveByEmail(@Param("email") String email);

    // ---- Platform user management (platform-admin domain; includes deleted users) ----

    /** Total number of all users (including deleted); shown fixed on the list page, unaffected by filters. */
    long countAllUsers();

    /** Admin list paginated query: full set including deleted; keyword fuzzy-matches username/nickname/email/phone and the pre-deletion original-name snapshot. */
    List<UserDO> searchUsersForAdmin(@Param("keyword") String keyword,
                                     @Param("status") String status,
                                     @Param("type") String type,
                                     @Param("canCreateWorkspace") Boolean canCreateWorkspace,
                                     @Param("workspaceCreationDefaultAllowed") boolean workspaceCreationDefaultAllowed,
                                     @Param("offset") int offset,
                                     @Param("limit") int size);

    long countUsersForAdmin(@Param("keyword") String keyword,
                            @Param("status") String status,
                            @Param("type") String type,
                            @Param("canCreateWorkspace") Boolean canCreateWorkspace,
                            @Param("workspaceCreationDefaultAllowed") boolean workspaceCreationDefaultAllowed);

    /** Display-only: can find deleted users for name resolution of legacy data; authorization/validation paths keep using findById. */
    UserDO findByIdIncludingDeleted(@Param("id") Long id);

    List<UserDO> listByIdsIncludingDeleted(@Param("ids") Collection<Long> ids);

    /**
     * Logical deletion: the original username/email go into the deleted_* snapshots and the unique keys are freed
     * (username rewritten, email set to NULL); all fields are written in one atomic UPDATE. Nickname/avatar/phone/
     * password/status are left untouched.
     */
    int logicalDeleteUser(@Param("id") Long id,
                          @Param("deletedAt") java.util.Date deletedAt,
                          @Param("deletedBy") Long deletedBy);

    /** Restore: recovers username/email from the snapshots and clears the deletion markers; the is_deleted = 1 guard ensures only deleted users can be restored. */
    int restoreUser(@Param("id") Long id);

    // ---- Self-service registration review and platform-level workspace-creation permission ----

    /** Available platform administrators: not deleted, normal, carrying the platform-admin flag (the single definition for notifications and the contact list). */
    List<UserDO> listAvailablePlatformAdmins();

    /** Approve review: only non-deleted pending-review records can transition; 0 rows means it was already handled concurrently. */
    int approvePendingReview(@Param("id") Long id);

    /**
     * Reject review: reuses logical deletion but adds a status = 2 guard, so among concurrent
     * approve/reject/regular-delete operations only the first successful one takes effect.
     */
    int logicalDeletePendingReview(@Param("id") Long id,
                                   @Param("deletedAt") java.util.Date deletedAt,
                                   @Param("deletedBy") Long deletedBy);

    /** Personal workspace-creation grant bit; only normal accounts can be changed, 0 rows means the account is no longer editable. */
    int updateWorkspaceCreationGranted(@Param("id") Long id, @Param("granted") int granted);
}
