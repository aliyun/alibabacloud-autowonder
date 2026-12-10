package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.auth.session.SessionIssuanceService;
import com.aliyun.autowonder.branding.PlatformBrandingService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.user.dto.LoginResponse;
import org.springframework.stereotype.Service;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/**
 * Federation login orchestration: start (generate state and persist the one-time state) → callback
 * (adapter verification + create/read binding, auto-provision an account when needed) → exchange for an
 * AW session. Protocol details live in the adapters, binding semantics in {@link FederatedIdentityService},
 * and session issuance is shared with password login via {@link SessionIssuanceService}; this class only
 * wires the flow together.
 */
@Service
public class FederationLoginService {
    static final String CALLBACK_PATH_PREFIX = "/api/auth/sso/";
    static final String FRONTEND_COMPLETE_PATH = "/sso/complete";

    private static final int RANDOM_BYTES = 32;
    private static final int AUTO_PROVISION_ENABLED = 1;
    private static final int BIND_EXISTING_ENABLED = 1;

    private final FederationRegistryService registryService;
    private final FederatedIdentityService identityService;
    private final FederationStateStore stateStore;
    private final UserDao userDao;
    private final SessionIssuanceService sessionIssuanceService;
    private final PlatformBrandingService brandingService;
    private final FederationProperties properties;
    private final SsoAccountProvisioningService provisioningService;
    private final SsoIdentityAttributeSyncService attributeSyncService;
    private final SecureRandom random = new SecureRandom();

    public FederationLoginService(FederationRegistryService registryService,
                                  FederatedIdentityService identityService,
                                  FederationStateStore stateStore,
                                  UserDao userDao,
                                  SessionIssuanceService sessionIssuanceService,
                                  PlatformBrandingService brandingService,
                                  FederationProperties properties,
                                  SsoAccountProvisioningService provisioningService,
                                  SsoIdentityAttributeSyncService attributeSyncService) {
        this.registryService = registryService;
        this.identityService = identityService;
        this.stateStore = stateStore;
        this.userDao = userDao;
        this.sessionIssuanceService = sessionIssuanceService;
        this.brandingService = brandingService;
        this.properties = properties;
        this.provisioningService = provisioningService;
        this.attributeSyncService = attributeSyncService;
    }

    /** Login entry: returns the IdP authorization URL; the browser redirects to it directly. */
    public String startLogin(Long providerId) {
        return startLogin(providerId, null);
    }

    /** Login entry (with a same-site return target): the target is validated immediately after the caller passes it in and persisted with the state. */
    public String startLogin(Long providerId, String returnPath) {
        return start(providerId, FederationLoginState.Purpose.LOGIN, null, returnPath);
    }

    /** Protected binding start: targets the current signed-in user; the callback creates a new binding instead of logging in. */
    public String startBinding(Long userId, Long providerId) {
        return start(providerId, FederationLoginState.Purpose.BINDING, userId, null);
    }

    /**
     * Callback landing: consume the state once (verify provider ownership) → adapter verifies the assertion →
     * if bound, issue a LOGIN ticket; if unbound and the connection enables auto-provisioning, create the
     * account first and then issue a LOGIN ticket, otherwise issue a BINDING ticket; in binding mode,
     * complete the binding directly. The return value is the relative URL of the frontend completion page.
     */
    public String handleCallback(Long providerId, Map<String, String> parameters) {
        String state = parameters == null ? null : parameters.get("state");
        FederationLoginState loginState = stateStore.consumeLoginState(state);
        if (loginState == null || !Objects.equals(loginState.getProviderId(), providerId)) {
            throw new BizException(ErrorCode.FEDERATION_STATE_INVALID);
        }
        FederationConnectionDO connection = registryService.requireEnabledConnection(providerId);
        ExternalIdentity identity = registryService.adapterFor(protocolOf(connection))
                .verifyCallback(connection,
                        new FederationCallbackContext(loginState.getRedirectUri(), parameters),
                        stateAttributes(loginState));
        String returnPath = AuthReturnPath.sanitize(loginState.getReturnPath());
        if (loginState.getPurpose() == FederationLoginState.Purpose.BINDING) {
            identityService.createBinding(identity, loginState.getBindUserId());
            // Manual binding also syncs the Feishu identity by the same rules; the core binding transaction is already complete.
            attributeSyncService.syncFeishu(loginState.getBindUserId(), connection, identity);
            return completeUrl("?bound=1", returnPath);
        }
        FederatedIdentityDO binding = identityService.findBinding(identity);
        boolean created = false;
        if (binding == null && (autoProvisionEnabled(connection) || bindExistingByUsernameEnabled(connection))) {
            SsoAccountProvisioningService.ProvisionOutcome outcome = provisionAccount(identity, connection);
            binding = outcome.binding();
            created = outcome.created();
        }
        if (binding == null) {
            return completeUrl("?bind="
                    + issueTicket(identity, FederationTicket.Purpose.BINDING, null, returnPath), returnPath);
        }
        if (!created) {
            // Binding records of deleted accounts may still linger: before any login side effects, confirm the
            // account still exists and can sign in; otherwise refreshing the login time and syncing the profile
            // would reactivate associated identities of soft-deleted accounts.
            FederatedIdentityService.requireActiveUser(userDao.findById(binding.getUserId()));
            identityService.touchLogin(binding, identity);
            // Existing accounts (original binding or matched by username) get nickname/email filled in per the mapping; the username and binding key are never rewritten automatically.
            attributeSyncService.syncProfile(binding.getUserId(), identity);
        }
        // Sync attributes only after the provisioning/binding transaction commits; a sync failure does not block login.
        attributeSyncService.syncFeishu(binding.getUserId(), connection, identity);
        return completeUrl("?ticket="
                + issueTicket(identity, FederationTicket.Purpose.LOGIN, binding.getUserId(), returnPath),
                returnPath);
    }

    /** Exchange a one-time LOGIN ticket for an AW session (exactly the same session as password login issues). */
    public LoginResponse completeLogin(String ticket) {
        FederationTicket data = stateStore.consumeTicket(ticket);
        if (data == null || data.getPurpose() != FederationTicket.Purpose.LOGIN) {
            throw new BizException(ErrorCode.FEDERATION_STATE_INVALID);
        }
        // Disable policy: if the connection/IdP is disabled after the ticket was issued, unfinished logins expire immediately; already-issued AW sessions are unaffected.
        registryService.requireEnabledConnectionState(data.getProviderId());
        UserDO user = data.getUserId() == null ? null : userDao.findById(data.getUserId());
        FederatedIdentityService.requireActiveUser(user);
        return sessionIssuanceService.issue(user);
    }

    /** The callback URL is fixed per connection: SAML uses /acs (HTTP-POST binding), OIDC uses /callback (authorization code). */
    public String callbackUrl(FederationConnectionDO connection) {
        String suffix = protocolOf(connection) == FederationProtocol.SAML2 ? "/acs" : "/callback";
        return brandingService.effectivePublicBaseUrl() + CALLBACK_PATH_PREFIX + connection.getId() + suffix;
    }

    private SsoAccountProvisioningService.ProvisionOutcome provisionAccount(
            ExternalIdentity identity, FederationConnectionDO connection) {
        try {
            return provisioningService.provision(identity, connection);
        } catch (SsoAccountProvisioningService.ProvisionRaceException e) {
            // Concurrent first logins: the losing side has rolled back entirely, so read the binding created by the winner instead.
            FederatedIdentityDO raced = identityService.findBinding(identity);
            if (raced == null) {
                throw new BizException(ErrorCode.FEDERATION_IDENTITY_CONFLICT);
            }
            return new SsoAccountProvisioningService.ProvisionOutcome(raced, false);
        }
    }

    private static boolean autoProvisionEnabled(FederationConnectionDO connection) {
        return Integer.valueOf(AUTO_PROVISION_ENABLED).equals(connection.getAutoProvision());
    }

    private static boolean bindExistingByUsernameEnabled(FederationConnectionDO connection) {
        return Integer.valueOf(BIND_EXISTING_ENABLED).equals(connection.getBindExistingByUsername());
    }

    private static String completeUrl(String query, String returnPath) {
        String path = FRONTEND_COMPLETE_PATH + query;
        if (returnPath == null) {
            return path;
        }
        return path + "&next=" + URLEncoder.encode(returnPath, StandardCharsets.UTF_8);
    }

    private String start(Long providerId, FederationLoginState.Purpose purpose, Long bindUserId,
                         String returnPath) {
        FederationConnectionDO connection = registryService.requireEnabledConnection(providerId);
        String callbackUrl = callbackUrl(connection);
        String state = randomToken();
        AuthorizationRedirect redirect = registryService.adapterFor(protocolOf(connection))
                .buildAuthorizationRedirect(connection, callbackUrl, state);
        FederationLoginState data = new FederationLoginState();
        data.setPurpose(purpose);
        data.setBindUserId(bindUserId);
        data.setProviderId(connection.getId());
        data.setRedirectUri(callbackUrl);
        data.setReturnPath(AuthReturnPath.sanitize(returnPath));
        data.setRequestId(redirect.stateAttributes().get("requestId"));
        data.setNonce(redirect.stateAttributes().get("nonce"));
        data.setCodeVerifier(redirect.stateAttributes().get("codeVerifier"));
        stateStore.saveLoginState(state, data, properties.getLoginStateTtlSeconds());
        return redirect.url();
    }

    private String issueTicket(ExternalIdentity identity, FederationTicket.Purpose purpose,
                               Long userId, String returnPath) {
        FederationConnectionDO connection = registryService.requireConnection(identity.providerId());
        FederationTicket ticket = new FederationTicket();
        ticket.setPurpose(purpose);
        ticket.setProviderId(identity.providerId());
        ticket.setProviderName(connection == null ? null : connection.getName());
        ticket.setIssuer(identity.issuer());
        ticket.setSubject(identity.subject());
        ticket.setDisplayName(identity.displayName());
        ticket.setEmail(identity.email());
        ticket.setFeishuUserId(identity.feishuUserId());
        ticket.setReturnPath(returnPath);
        ticket.setUserId(userId);
        String value = randomToken();
        stateStore.saveTicket(value, ticket, properties.getTicketTtlSeconds());
        return value;
    }

    private static Map<String, String> stateAttributes(FederationLoginState loginState) {
        Map<String, String> attributes = new LinkedHashMap<>();
        attributes.put("requestId", loginState.getRequestId());
        attributes.put("nonce", loginState.getNonce());
        attributes.put("codeVerifier", loginState.getCodeVerifier());
        attributes.put("redirectUri", loginState.getRedirectUri());
        return attributes;
    }

    private static FederationProtocol protocolOf(FederationConnectionDO connection) {
        return FederationProtocol.parse(connection.getProtocol());
    }

    private String randomToken() {
        byte[] bytes = new byte[RANDOM_BYTES];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
