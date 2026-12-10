package com.aliyun.autowonder.auth.federation.dto;

import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class UpdateIdpRequest {
    private String name;
    private String description;
    /** null means keep the status quo. */
    private Integer enabled;
}
