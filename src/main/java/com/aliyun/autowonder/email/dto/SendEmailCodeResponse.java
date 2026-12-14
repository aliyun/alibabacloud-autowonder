package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** Code-send response: never returns the code itself, only the challenge id and timestamps. */
@Getter
@Setter
public class SendEmailCodeResponse {
    private String challengeId;
    private Date resendAt;
    private Date expiresAt;
}
