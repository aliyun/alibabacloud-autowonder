package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

/**
 * One enabled connection visible on the login page: the login page renders entries solely from this list
 * and does not recognize vendors; adding an IdP or a second connection of the same protocol requires no
 * frontend changes.
 */
@Getter
@Setter
public class SsoProviderVO {
    private Long providerId;
    private String name;
    private String protocol;
    /** Name of the owning IdP instance, used only for display grouping (e.g. "AD FS production"). */
    private String idpName;
}
