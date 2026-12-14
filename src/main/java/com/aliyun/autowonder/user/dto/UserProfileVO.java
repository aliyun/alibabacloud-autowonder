package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

@Getter
@Setter
public class UserProfileVO {
    private Long id;
    private String username;
    private String nickname;
    private String email;
    private String phone;
    /** Read-only: whether the current logged-in user can create workspaces (the server validates again at the end). */
    private boolean canCreateWorkspace;
    /** Whether the current email has completed ownership verification (from the verified_email snapshot and the suffix policy). */
    private boolean emailVerified;
    private Date emailVerifiedAt;
}
