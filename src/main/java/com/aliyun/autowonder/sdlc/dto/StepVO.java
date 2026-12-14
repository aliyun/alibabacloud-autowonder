package com.aliyun.autowonder.sdlc.dto;

import com.aliyun.autowonder.json.JSONArray;
import com.aliyun.autowonder.json.JSONObject;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class StepVO {
    private Long id;
    private Long sdlcId;
    private Integer stepOrder;
    private String name;
    private String kind;
    private String instructionMd;
    private String checklistJson;
    private String gatePolicyJson;
    private JSONArray listenerBindings;
    private JSONObject listenerConfig;
    /** Parent workflow revision returned by a versioned step mutation. */
    private Integer version;
    private String status;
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
