package com.aliyun.autowonder.auth.federation;

import lombok.Getter;
import lombok.Setter;

import java.util.Date;

/** IdP instance: an identity provider entity such as one AD FS deployment or one Entra tenant, with multiple protocol connections underneath. */
@Getter
@Setter
public class FederationIdpDO {
    private Long id;
    private String name;
    private String description;
    private Integer enabled;
    private Long createdBy;
    private Date gmtCreate;
    private Date gmtModified;
}
