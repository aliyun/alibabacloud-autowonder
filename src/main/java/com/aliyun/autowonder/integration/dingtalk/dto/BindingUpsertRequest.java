package com.aliyun.autowonder.integration.dingtalk.dto;

import lombok.Data;

@Data
public class BindingUpsertRequest {
    private String bindingMode;
    private String groupId;
    private Integer version;
    private String appKey;
    private String appSecret; // plaintext, only on submit; leaving it blank on edit means no change
    private String robotCode;
    private Long agentId;
    private String transportMode;
    private String streamEnv;
    private String callbackToken;
    private String baseUrl;
    private String regionId;
    private String status;
}
