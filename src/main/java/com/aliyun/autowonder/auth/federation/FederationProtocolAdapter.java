package com.aliyun.autowonder.auth.federation;

import java.util.Map;

/**
 * Protocol adapter: encapsulates a connection's protocol details outside the registry and outputs only
 * the unified external identity. Throws a BizException with a 35xxx error code when verification fails.
 */
public interface FederationProtocolAdapter {
    FederationProtocol protocol();

    AuthorizationRedirect buildAuthorizationRedirect(FederationConnectionDO connection,
                                                      String callbackUrl, String state);

    ExternalIdentity verifyCallback(FederationConnectionDO connection,
                                    FederationCallbackContext context,
                                    Map<String, String> stateAttributes);
}
