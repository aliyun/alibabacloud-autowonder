package com.aliyun.autowonder.sdlc.dto;

import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class CreateStepRequest {
    private Integer stepOrder;
    private String name;
    private String kind;
    private String instructionMd;
    private String checklistJson;
    private String gatePolicyJson;
    private JSONArray listenerBindings;
    private JSONObject listenerConfig;
    private Integer expectedVersion;
    private String idempotencyKey;
    private Boolean required;
    private Integer timeoutSeconds;
    private Integer retryBudget;
    private String code;
    private String handlerType;
    private String handlerRoleRef;
    private String statusOnEnterCode;
    private String onSuccess;
    private String onFail;
}
