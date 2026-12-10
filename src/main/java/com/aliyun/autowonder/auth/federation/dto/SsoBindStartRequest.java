package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/** Protected cross-IdP binding start request: adds an external identity for the current signed-in user. */
@Getter
@Setter
public class SsoBindStartRequest {
    private Long providerId;
}
