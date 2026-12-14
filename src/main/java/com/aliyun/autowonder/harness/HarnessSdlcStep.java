package com.aliyun.autowonder.harness;

import java.util.List;

/** An SDLC step in the template, with fields aligned to {@code CreateStepRequest}. */
public record HarnessSdlcStep(int order, String code, String name, String kind, String instruction,
        String checklistJson, String gatePolicyJson, boolean required, Integer timeoutSeconds,
        Integer retryBudget, String handlerType, String handlerRoleRef, String statusOnEnterCode,
        String onSuccess, String onFail) {
}
