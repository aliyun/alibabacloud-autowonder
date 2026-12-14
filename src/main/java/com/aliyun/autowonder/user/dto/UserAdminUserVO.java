package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/**
 * Shared view for platform user-management list rows and details. For deleted users, username/email have been
 * replaced with the pre-deletion snapshots ({@code deleted_username} / {@code deleted_email}); the frontend need
 * not know about the snapshot fields.
 */
@Getter
@Setter
public class UserAdminUserVO {
    private Long id;
    /** Display username: for deleted users, the pre-deletion original-name snapshot. */
    private String username;
    private String nickname;
    /** Display email: for deleted users, the original-email snapshot; stays null when the original value was empty. */
    private String email;
    private String phone;
    /** NORMAL / DEACTIVATED / DELETED (consistent with UserAccountStates). */
    private String status;
    private Boolean isAdmin;
    private Date createdAt;
    private Date lastLoginAt;
    private Date deletedAt;
    private Long deletedById;
    /** Display name of the deleting operator (non-null only for deleted users; self-deactivation means the user themselves). */
    private String deletedByName;
    /** Only normal users can have their profile edited / password reset / be deleted / have workspace permissions and employee ID managed. */
    private Boolean editable;
    private Boolean restorable;
    /** Whether the user can actually create workspaces right now (normal account AND (platform admin / global on / personal grant)). */
    private Boolean canCreateWorkspace;
    /** Whether the personal-grant switch is operable: not operable when the global switch is on, for platform admins, or for pending-review/deleted accounts. */
    private Boolean workspaceCreationEditable;
    private Boolean workspaceCreationGlobalDefaultAllowed;
    private Boolean workspaceCreationAdminLocked;
}
