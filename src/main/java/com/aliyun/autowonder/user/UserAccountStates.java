package com.aliyun.autowonder.user;

/**
 * The single implementation of account-state determination and display-name resolution.
 *
 * <p>State definitions (consistent with the platform user-management list and detail views):
 * <ul>
 *   <li>{@link #NORMAL} normal user (not logically deleted, not legacy-anonymized)</li>
 *   <li>{@link #PENDING_REVIEW} self-service registration pending review ({@code status = 2}, not logically deleted)</li>
 *   <li>{@link #DELETED} logically deleted (data retained, read-only, restorable); the username is released as
 *       {@code #deleted-{id}} and the original name is kept in {@code deleted_username}</li>
 *   <li>{@link #DEACTIVATED} legacy deactivated/canceled ({@code status = 1} with no usable credentials: the password
 *       is the {@code DEACTIVATED} sentinel or empty; pure SSO accounts have no password hash). Matches the
 *       {@code AuthFilter} deactivation definition; never restorable, read-only</li>
 * </ul>
 *
 * <p>Database {@code user.status} values: 0 normal, 1 deactivated/canceled, 2 pending review.
 *
 * <p>Display-name rules (requirement §5, the single platform-wide implementation): deleted users show the
 * {@code deleted_username} snapshot directly, without any label; for everyone else the nickname takes priority,
 * falling back to the username when empty.
 */
public final class UserAccountStates {

    public static final String NORMAL = "NORMAL";
    public static final String PENDING_REVIEW = "PENDING_REVIEW";
    public static final String DEACTIVATED = "DEACTIVATED";
    public static final String DELETED = "DELETED";

    /** user.status: 0 normal. */
    public static final int STATUS_NORMAL = 0;
    /** user.status: 2 self-service registration pending review. */
    public static final int STATUS_PENDING_REVIEW = 2;

    /** Password sentinel for historically anonymized users, used to identify legacy "deactivated" accounts. */
    public static final String LEGACY_DEACTIVATED_HASH = "DEACTIVATED";

    private UserAccountStates() {
    }

    public static boolean isDeleted(UserDO user) {
        return user != null && Integer.valueOf(1).equals(user.getIsDeleted());
    }

    /**
     * status = 1 with no usable credentials means deactivated: the historical anonymization sentinel, or a pure
     * SSO/passwordless account (empty password_hash). Matches the {@code AuthFilter} rule that rejects status=1
     * with an empty or sentinel hash, so the same account never gets different verdicts in login interception,
     * the row-level canCreateWorkspace flag and list filtering.
     */
    public static boolean isLegacyDeactivated(UserDO user) {
        return user != null
                && Integer.valueOf(1).equals(user.getStatus())
                && (user.getPasswordHash() == null
                    || LEGACY_DEACTIVATED_HASH.equals(user.getPasswordHash()));
    }

    public static boolean isPendingReview(UserDO user) {
        return user != null
                && !isDeleted(user)
                && Integer.valueOf(STATUS_PENDING_REVIEW).equals(user.getStatus());
    }

    /** A valid account that can log in and use the platform normally: not deleted, not pending review, not legacy-deactivated. */
    public static boolean isActive(UserDO user) {
        return NORMAL.equals(statusOf(user));
    }

    /** Determined from local {@link UserDO} fields alone; no extra queries needed. */
    public static String statusOf(UserDO user) {
        if (isDeleted(user)) {
            return DELETED;
        }
        if (isPendingReview(user)) {
            return PENDING_REVIEW;
        }
        return isLegacyDeactivated(user) ? DEACTIVATED : NORMAL;
    }

    /** Deleted users show the original-name snapshot; normal/legacy-deactivated users prefer the nickname, falling back to the username when empty. */
    public static String displayName(UserDO user) {
        if (user == null) {
            return null;
        }
        if (isDeleted(user)) {
            return user.getDeletedUsername();
        }
        String nickname = user.getNickname();
        return nickname == null || nickname.isBlank() ? user.getUsername() : nickname;
    }
}
