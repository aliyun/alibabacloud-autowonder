package com.aliyun.autowonder.email.dto;

import lombok.Getter;
import lombok.Setter;

/** Saves the draft; an empty password means keeping the saved secret. */
@Getter
@Setter
public class UpdateMailSettingsRequest {
    private String host;
    private Integer port;
    private String security;
    private String fromAddress;
    private String fromName;
    private String authMode;
    private String username;
    private String password;
    private Integer expectedVersion;
}
