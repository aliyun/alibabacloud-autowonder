package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class RegisterRequest {
    private String username;
    private String password;
    private String email;
    private String nickname;
    /** Required when email verification is on: a one-time verification proof for registration, bound to the target email. */
    private String emailVerificationProof;
}
