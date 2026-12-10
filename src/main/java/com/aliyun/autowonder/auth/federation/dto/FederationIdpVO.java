package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** IdP instance from the platform administrator's perspective. */
@Getter
@Setter
public class FederationIdpVO {
    private Long id;
    private String name;
    private String description;
    /** 1 enabled / 0 disabled: once disabled, none of its connections appear on the login page. */
    private Integer enabled;
    private Long createdBy;
    private Date gmtCreate;
    private Date gmtModified;
}
