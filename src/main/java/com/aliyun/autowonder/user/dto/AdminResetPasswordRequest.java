package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

/** Admin password reset: the frontend guarantees the two entries match; the backend re-checks (including blank values and the length threshold). */
@Getter
@Setter
public class AdminResetPasswordRequest {
    private String newPassword;
    private String confirmPassword;
}
