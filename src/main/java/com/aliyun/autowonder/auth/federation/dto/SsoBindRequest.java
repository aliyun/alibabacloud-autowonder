package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/** First-time binding: claim the currently verified enterprise identity with the username and password of an existing AutoWonder account. */
@Getter
@Setter
public class SsoBindRequest {
    private String ticket;
    private String username;
    private String password;
}
