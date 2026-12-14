package com.aliyun.autowonder.integration.dingtalk.dto;

import lombok.Data;
import java.util.Date;

@Data
public class BindingView {
    private Long id;
    private String bindingMode;
    private Long platformConfigId;
    private String groupId;
    private Long routeVersion;
    private Integer version;
    private String appKey;
    private String appSecretMasked; // masked; the plaintext is never returned
    private String robotCode;
    private Long agentId;
    private String transportMode;
    private String streamEnv;
    private String streamStatus;
    private String streamError;
    private Long streamStatusUpdatedAt;
    private String baseUrl;
    private String regionId;
    private String status;
    private Date lastSuccessAt;
    private String lastError;
    private String callbackUrl; // callback URL hint (includes the token)
}
