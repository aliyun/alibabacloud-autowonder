package com.aliyun.autowonder.user;

import lombok.Getter;
import lombok.Setter;
import java.util.Date;

@Getter
@Setter
public class UserDO {
    private Long id;
    private String username;
    private String email;
    /** Snapshot of the email at the last successful verification; a mismatch with email means unverified. */
    private String verifiedEmail;
    private Date verifiedAt;
    /** Time of the first successful verification; distinguishes a new account's first verification from legacy accounts. */
    private Date firstVerifiedAt;
    /** 0 valid / 1 marked as needing re-verification by the suffix policy etc.; re-adding the suffix does not restore it automatically. */
    private Integer verificationInvalidated;
    private String passwordHash;
    private String nickname;
    private String avatarUrl;
    private String phone;
    private Integer status;
    private Integer isAdmin;
    private Date deactivatedAt;
    private Date coolingOffExpiresAt;
    private Date deactivationRevokedAt;
    private Date lastLoginAt;
    private Date gmtCreate;
    private Date gmtModified;
    private Integer isDeleted;
    private String deletedUsername;
    private String deletedEmail;
    private Date deletedAt;
    private Long deletedBy;
    /** Platform-level personal workspace-creation grant bit; default 0 = not individually granted. */
    private Integer workspaceCreationGranted;
}
