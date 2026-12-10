package com.aliyun.autowonder.auth.federation;

import java.util.Map;

/** Protocol-agnostic view of a callback request: raw parameters (first value taken) and the externally reachable URL of this callback. */
public record FederationCallbackContext(String callbackUrl, Map<String, String> parameters) {
    public FederationCallbackContext {
        parameters = parameters == null ? Map.of() : Map.copyOf(parameters);
    }

    public String parameter(String name) {
        return parameters.get(name);
    }
}
