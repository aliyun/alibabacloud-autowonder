package com.aliyun.autowonder.email.dto;

import com.aliyun.autowonder.user.dto.LoginResponse;
import lombok.Getter;
import lombok.Setter;

/**
 * Verification response: registration/profile returns a one-time proof; the restricted page returns a re-issued normal session.
 * The two are mutually exclusive; the unused side is null.
 */
@Getter
@Setter
public class VerifyEmailCodeResponse {
    private String proof;
    private LoginResponse session;
}
