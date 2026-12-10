package com.aliyun.autowonder.auth.federation;

import java.util.Map;

/** Result of starting a login: the IdP redirect URL plus verification material to store server-side with the state. */
public record AuthorizationRedirect(String url, Map<String, String> stateAttributes) {
    public AuthorizationRedirect {
        stateAttributes = stateAttributes == null ? Map.of() : Map.copyOf(stateAttributes);
    }
}
