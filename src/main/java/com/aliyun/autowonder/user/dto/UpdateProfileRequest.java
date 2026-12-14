package com.aliyun.autowonder.user.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class UpdateProfileRequest {
    private String nickname;
    private String email;
    private String phone;
    /** One-time verification proof carried when changing the email; not required when the email is unchanged. */
    private String emailVerificationProof;
}
