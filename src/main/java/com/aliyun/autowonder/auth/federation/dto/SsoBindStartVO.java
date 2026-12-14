package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/** IdP authorization URL for the frontend to redirect to on its own (used by the protected binding start flow). */
@Getter
@Setter
public class SsoBindStartVO {
    private String authorizeUrl;

    public SsoBindStartVO() {
    }

    public SsoBindStartVO(String authorizeUrl) {
        this.authorizeUrl = authorizeUrl;
    }
}
