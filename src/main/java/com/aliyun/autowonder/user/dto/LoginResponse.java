package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

@Getter
@Setter
public class LoginResponse {
    private Long userId;
    private String accessToken;
    private String refreshToken;
    private UserVO user;
    /** null for a normal session; EMAIL_VERIFICATION when the email must be verified first, in which case only restricted credentials are issued. */
    private String sessionPurpose;
    /** 15-minute restricted verification credential; cannot be refreshed into a normal session. */
    private String restrictedToken;
    private Date restrictedExpiresAt;

    public LoginResponse(Long userId, String accessToken, String refreshToken, UserVO user) {
        this.userId = userId;
        this.accessToken = accessToken;
        this.refreshToken = refreshToken;
        this.user = user;
    }
}
