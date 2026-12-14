package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.auth.federation.dto.CreateConnectionRequest;
import com.aliyun.autowonder.auth.federation.dto.CreateIdpRequest;
import com.aliyun.autowonder.auth.federation.dto.FederationConnectionVO;
import com.aliyun.autowonder.auth.federation.dto.FederationIdpVO;
import com.aliyun.autowonder.auth.federation.dto.FederationOverviewVO;
import com.aliyun.autowonder.auth.federation.dto.SsoProviderVO;
import com.aliyun.autowonder.auth.federation.dto.UpdateConnectionRequest;
import com.aliyun.autowonder.auth.federation.dto.UpdateIdpRequest;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.security.crypto.SecretCrypto;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Connection registry: both the single entry for login/binding flows to read connection configuration
 * (including secret decryption) and the configuration CRUD entry for platform administrators.
 * Protocol branches exist only in the adapters; this class does not recognize vendors.
 */
@Service
public class FederationRegistryService {
    private static final int ENABLED = 1;
    private static final int DISABLED = 0;
    private static final int MAX_NAME_LENGTH = 64;
    private static final int MAX_CLAIM_LENGTH = 128;

    private final FederationIdpDao idpDao;
    private final FederationConnectionDao connectionDao;
    private final FederatedIdentityDao identityDao;
    private final SecretCrypto secretCrypto;
    private final List<FederationProtocolAdapter> adapters;
    private final PlatformAuthConfigService authConfigService;

    public FederationRegistryService(FederationIdpDao idpDao, FederationConnectionDao connectionDao,
                                     FederatedIdentityDao identityDao, SecretCrypto secretCrypto,
                                     List<FederationProtocolAdapter> adapters,
                                     PlatformAuthConfigService authConfigService) {
        this.idpDao = idpDao;
        this.connectionDao = connectionDao;
        this.identityDao = identityDao;
        this.secretCrypto = secretCrypto;
        this.adapters = adapters;
        this.authConfigService = authConfigService;
    }

    public FederationProtocolAdapter adapterFor(FederationProtocol protocol) {
        if (protocol != null) {
            for (FederationProtocolAdapter adapter : adapters) {
                if (adapter.protocol() == protocol) {
                    return adapter;
                }
            }
        }
        throw BizException.keyed(ErrorCode.FEDERATION_CONFIG_INVALID,
                ErrorCode.FEDERATION_CONFIG_INVALID.getMessageKey(), null,
                "no adapter registered for protocol " + protocol);
    }

    /** Login page entry list: returns only connections that are enabled and whose owning IdP is also enabled. */
    public List<SsoProviderVO> listLoginProviders() {
        Map<Long, FederationIdpDO> idps = new HashMap<>();
        for (FederationIdpDO idp : idpDao.listAll()) {
            idps.put(idp.getId(), idp);
        }
        List<SsoProviderVO> providers = new ArrayList<>();
        for (FederationConnectionDO connection : connectionDao.listByEnabled(ENABLED)) {
            FederationIdpDO idp = idps.get(connection.getIdpId());
            if (idp == null || !Integer.valueOf(ENABLED).equals(idp.getEnabled())) {
                continue;
            }
            SsoProviderVO vo = new SsoProviderVO();
            vo.setProviderId(connection.getId());
            vo.setName(connection.getName());
            vo.setProtocol(connection.getProtocol());
            vo.setIdpName(idp.getName());
            providers.add(vo);
        }
        return providers;
    }

    /** Login/callback entry: if either the connection or its IdP is not enabled, treat it as "not found" to avoid probing configuration state. */
    public FederationConnectionDO requireEnabledConnection(Long providerId) {
        FederationConnectionDO connection = requireEnabledConnectionState(providerId);
        if (connection.getClientSecret() != null) {
            connection.setClientSecret(secretCrypto.decrypt(connection.getClientSecret()));
        }
        return connection;
    }

    /**
     * Only checks the enabled state of the connection and its owning IdP, returning the raw undecrypted row.
     * For re-checks by steps that do not need IdP credentials, such as session exchange: after disabling,
     * unfinished logins/bindings expire immediately.
     */
    public FederationConnectionDO requireEnabledConnectionState(Long providerId) {
        FederationConnectionDO connection = requireConnectionRow(providerId);
        FederationIdpDO idp = idpDao.findById(connection.getIdpId());
        if (!Integer.valueOf(ENABLED).equals(connection.getEnabled())
                || idp == null || !Integer.valueOf(ENABLED).equals(idp.getEnabled())) {
            throw new BizException(ErrorCode.FEDERATION_CONNECTION_NOT_FOUND);
        }
        return connection;
    }

    /** Adapter entry: no enabled-state check; decrypts the secret for protocol verification. */
    public FederationConnectionDO requireConnection(Long providerId) {
        FederationConnectionDO connection = requireConnectionRow(providerId);
        if (connection.getClientSecret() != null) {
            connection.setClientSecret(secretCrypto.decrypt(connection.getClientSecret()));
        }
        return connection;
    }

    /** Reads the raw row: clientSecret stays ciphertext and the caller decides whether to decrypt, avoiding persisting plaintext on write-back. */
    private FederationConnectionDO requireConnectionRow(Long providerId) {
        if (providerId == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "federation.provider_required", null,
                    "providerId must not be null");
        }
        FederationConnectionDO connection = connectionDao.findById(providerId);
        if (connection == null) {
            throw new BizException(ErrorCode.FEDERATION_CONNECTION_NOT_FOUND);
        }
        return connection;
    }

    public List<FederationIdpVO> listIdps() {
        List<FederationIdpVO> result = new ArrayList<>();
        for (FederationIdpDO idp : idpDao.listAll()) {
            result.add(toIdpVO(idp));
        }
        return result;
    }

    public FederationIdpVO createIdp(CreateIdpRequest request, Long operatorId) {
        String name = requireName(request == null ? null : request.getName(), "federation.idp_name_required");
        FederationIdpDO idp = new FederationIdpDO();
        idp.setName(name);
        idp.setDescription(request.getDescription());
        idp.setEnabled(ENABLED);
        idp.setCreatedBy(operatorId);
        idpDao.insert(idp);
        return toIdpVO(idpDao.findById(idp.getId()));
    }

    public FederationIdpVO updateIdp(Long id, UpdateIdpRequest request) {
        FederationIdpDO idp = requireIdp(id);
        if (request != null && request.getName() != null) {
            idp.setName(requireName(request.getName(), "federation.idp_name_required"));
            idp.setDescription(request.getDescription());
        }
        if (request != null && request.getEnabled() != null) {
            idp.setEnabled(normalizeEnabled(request.getEnabled()));
        }
        idpDao.update(idp);
        return toIdpVO(idpDao.findById(id));
    }

    public void deleteIdp(Long id) {
        requireIdp(id);
        if (connectionDao.countByIdp(id) > 0) {
            throw new BizException(ErrorCode.FEDERATION_IDP_IN_USE);
        }
        idpDao.deleteById(id);
    }

    public List<FederationConnectionVO> listConnections() {
        Map<Long, FederationIdpDO> idps = new HashMap<>();
        for (FederationIdpDO idp : idpDao.listAll()) {
            idps.put(idp.getId(), idp);
        }
        Long defaultProviderId = authConfigService.defaultProviderId();
        List<FederationConnectionVO> result = new ArrayList<>();
        for (FederationConnectionDO connection : connectionDao.listAll()) {
            result.add(toConnectionVO(connection, idps.get(connection.getIdpId()), defaultProviderId));
        }
        return result;
    }

    /**
     * SSO overview readable by regular users: a whitelisted field projection containing only
     * name/protocol/enabled state and "whether a secret is configured"; it never echoes admin-surface
     * information such as endpoints, certificates, claim mappings, client IDs, or secret masks.
     */
    public FederationOverviewVO overview() {
        Map<Long, FederationIdpDO> idps = new HashMap<>();
        List<FederationOverviewVO.Idp> idpSummaries = new ArrayList<>();
        for (FederationIdpDO idp : idpDao.listAll()) {
            idps.put(idp.getId(), idp);
            FederationOverviewVO.Idp summary = new FederationOverviewVO.Idp();
            summary.setId(idp.getId());
            summary.setName(idp.getName());
            summary.setEnabled(idp.getEnabled());
            idpSummaries.add(summary);
        }
        List<FederationOverviewVO.Connection> connectionSummaries = new ArrayList<>();
        for (FederationConnectionDO connection : connectionDao.listAll()) {
            FederationIdpDO idp = idps.get(connection.getIdpId());
            FederationOverviewVO.Connection summary = new FederationOverviewVO.Connection();
            summary.setId(connection.getId());
            summary.setIdpId(connection.getIdpId());
            summary.setIdpName(idp == null ? null : idp.getName());
            summary.setName(connection.getName());
            summary.setProtocol(connection.getProtocol());
            summary.setEnabled(connection.getEnabled());
            summary.setClientSecretConfigured(connection.getClientSecret() != null
                    && !connection.getClientSecret().isBlank());
            connectionSummaries.add(summary);
        }
        FederationOverviewVO overview = new FederationOverviewVO();
        overview.setIdps(idpSummaries);
        overview.setConnections(connectionSummaries);
        return overview;
    }

    @Transactional
    public FederationConnectionVO createConnection(CreateConnectionRequest request) {
        if (request == null) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "federation.provider_required", null,
                    "Request is required");
        }
        FederationIdpDO idp = requireIdp(request.getIdpId());
        FederationProtocol protocol = parseProtocol(request.getProtocol());
        FederationConnectionDO connection = new FederationConnectionDO();
        connection.setIdpId(idp.getId());
        connection.setProtocol(protocol.name());
        connection.setName(requireUniqueName(request.getName(), null));
        connection.setEnabled(request.getEnabled() == null ? ENABLED : normalizeEnabled(request.getEnabled()));
        connection.setIssuer(trimToNull(request.getIssuer()));
        connection.setSamlSsoUrl(trimToNull(request.getSamlSsoUrl()));
        connection.setSamlCert(trimToNull(request.getSamlCert()));
        connection.setOidcAuthorizeUrl(trimToNull(request.getOidcAuthorizeUrl()));
        connection.setOidcTokenUrl(trimToNull(request.getOidcTokenUrl()));
        connection.setOidcJwksUrl(trimToNull(request.getOidcJwksUrl()));
        connection.setClientId(trimToNull(request.getClientId()));
        connection.setScopes(trimToNull(request.getScopes()));
        connection.setSubjectClaim(trimToNull(request.getSubjectClaim()));
        connection.setNameClaim(trimToNull(request.getNameClaim()));
        connection.setEmailClaim(trimToNull(request.getEmailClaim()));
        // New connections default to following the user identifier claim; existing connection rows are not rewritten, so after upgrade they keep the original mapping or random-username behavior.
        String usernameClaim = requireClaimName(request.getUsernameClaim());
        connection.setUsernameClaim(usernameClaim == null
                ? defaultUsernameClaim(protocol, connection.getSubjectClaim())
                : usernameClaim);
        connection.setFeishuUserIdClaim(requireClaimName(request.getFeishuUserIdClaim()));
        connection.setAutoProvision(normalizeAutoProvision(request.getAutoProvision()));
        connection.setBindExistingByUsername(normalizeBindExisting(request.getBindExistingByUsername()));
        connection.setAllowedTenants(trimToNull(request.getAllowedTenants()));
        connection.setSortOrder(request.getSortOrder() == null ? 0 : request.getSortOrder());
        String clientSecret = requireClientSecret(request.getClientSecret(), protocol);
        connection.setClientSecret(clientSecret == null ? null : secretCrypto.encrypt(clientSecret));
        requireCompleteConfig(connection, protocol);
        connectionDao.insert(connection);
        if (Boolean.TRUE.equals(request.getDefaultLogin())) {
            if (!Integer.valueOf(ENABLED).equals(connection.getEnabled())) {
                throw paramInvalid("federation.default_login_requires_enabled",
                        "The default sign-in method and its identity provider must both be enabled");
            }
            authConfigService.setDefaultProvider(connection.getId());
        }
        return toConnectionVO(connectionDao.findById(connection.getId()), idp, authConfigService.defaultProviderId());
    }

    @Transactional
    public FederationConnectionVO updateConnection(Long id, UpdateConnectionRequest request) {
        // Must read the raw ciphertext row: if we decrypt first and then write back via update, an update that does not change the secret would persist plaintext.
        FederationConnectionDO connection = requireConnectionRow(id);
        Long defaultProviderId = authConfigService.defaultProviderId();
        if (request == null) {
            return toConnectionVO(connection, idpDao.findById(connection.getIdpId()), defaultProviderId);
        }
        if (request.getName() != null) {
            connection.setName(requireUniqueName(request.getName(), id));
        }
        if (request.getEnabled() != null) {
            connection.setEnabled(normalizeEnabled(request.getEnabled()));
        }
        connection.setIssuer(overwrite(connection.getIssuer(), request.getIssuer()));
        connection.setSamlSsoUrl(overwrite(connection.getSamlSsoUrl(), request.getSamlSsoUrl()));
        connection.setSamlCert(overwrite(connection.getSamlCert(), request.getSamlCert()));
        connection.setOidcAuthorizeUrl(overwrite(connection.getOidcAuthorizeUrl(), request.getOidcAuthorizeUrl()));
        connection.setOidcTokenUrl(overwrite(connection.getOidcTokenUrl(), request.getOidcTokenUrl()));
        connection.setOidcJwksUrl(overwrite(connection.getOidcJwksUrl(), request.getOidcJwksUrl()));
        connection.setClientId(overwrite(connection.getClientId(), request.getClientId()));
        connection.setScopes(overwrite(connection.getScopes(), request.getScopes()));
        connection.setSubjectClaim(overwrite(connection.getSubjectClaim(), request.getSubjectClaim()));
        connection.setNameClaim(overwrite(connection.getNameClaim(), request.getNameClaim()));
        connection.setEmailClaim(overwrite(connection.getEmailClaim(), request.getEmailClaim()));
        connection.setUsernameClaim(overwriteClaimName(connection.getUsernameClaim(),
                request.getUsernameClaim()));
        connection.setFeishuUserIdClaim(overwriteClaimName(connection.getFeishuUserIdClaim(),
                request.getFeishuUserIdClaim()));
        if (request.getAutoProvision() != null) {
            connection.setAutoProvision(normalizeAutoProvision(request.getAutoProvision()));
        }
        if (request.getBindExistingByUsername() != null) {
            connection.setBindExistingByUsername(normalizeBindExisting(request.getBindExistingByUsername()));
        }
        connection.setAllowedTenants(overwrite(connection.getAllowedTenants(), request.getAllowedTenants()));
        if (request.getSortOrder() != null) {
            connection.setSortOrder(request.getSortOrder());
        }
        if (request.getClientSecret() != null && !request.getClientSecret().isBlank()) {
            connection.setClientSecret(secretCrypto.encrypt(request.getClientSecret().trim()));
        }
        requireCompleteConfig(connection, parseProtocol(connection.getProtocol()));
        boolean wasDefault = id.equals(defaultProviderId);
        boolean wantsDefault = Boolean.TRUE.equals(request.getDefaultLogin());
        // An already-effective default connection may be disabled along with the connection and keep the reference; only "newly set as default" requires the enabled state.
        if (wantsDefault && !wasDefault && !Integer.valueOf(ENABLED).equals(connection.getEnabled())) {
            throw paramInvalid("federation.default_login_requires_enabled",
                    "The default sign-in method and its identity provider must both be enabled");
        }
        connectionDao.update(connection);
        if (Boolean.FALSE.equals(request.getDefaultLogin())) {
            authConfigService.clearDefaultProviderIfMatches(id);
        } else if (wantsDefault && !wasDefault) {
            // When already the default connection, keep the original reference: it may remain while the connection is disabled, and auto-start resumes after re-enabling.
            authConfigService.setDefaultProvider(id);
        }
        return toConnectionVO(connectionDao.findById(id), idpDao.findById(connection.getIdpId()),
                authConfigService.defaultProviderId());
    }

    @Transactional
    public void deleteConnection(Long id) {
        FederationConnectionDO connection = requireConnectionRow(id);
        if (identityDao.countByProvider(connection.getId()) > 0) {
            throw new BizException(ErrorCode.FEDERATION_CONNECTION_IN_USE);
        }
        connectionDao.deleteById(id);
        // Clear the reference after deleting the default connection so the platform config does not point to a nonexistent connection.
        authConfigService.clearDefaultProviderIfMatches(id);
    }

    // Connection-level validation: required fields per protocol, none may be missing, to avoid exposing half-configured connections on the login page.
    private void requireCompleteConfig(FederationConnectionDO connection, FederationProtocol protocol) {
        if (connection.getIssuer() == null || connection.getIssuer().isBlank()) {
            throw paramInvalid("federation.issuer_required", "issuer must not be blank");
        }
        // Binding by username must be able to obtain a username mapping; otherwise the switch never takes effect, which is an unexplainable half-configuration.
        if (Integer.valueOf(1).equals(connection.getBindExistingByUsername())
                && (connection.getUsernameClaim() == null || connection.getUsernameClaim().isBlank())) {
            throw paramInvalid("federation.bind_existing_requires_username_claim",
                    "Auto-binding accounts with the same username also requires a username claim to be configured");
        }
        if (protocol == FederationProtocol.SAML2) {
            if (connection.getSamlSsoUrl() == null || connection.getSamlSsoUrl().isBlank()
                    || connection.getSamlCert() == null || connection.getSamlCert().isBlank()) {
                throw paramInvalid("federation.saml_config_required", "SAML connection is missing the SSO URL or the signing certificate");
            }
        } else if (protocol == FederationProtocol.OIDC) {
            if (connection.getOidcAuthorizeUrl() == null || connection.getOidcAuthorizeUrl().isBlank()
                    || connection.getOidcTokenUrl() == null || connection.getOidcTokenUrl().isBlank()
                    || connection.getOidcJwksUrl() == null || connection.getOidcJwksUrl().isBlank()
                    || connection.getClientId() == null || connection.getClientId().isBlank()) {
                throw paramInvalid("federation.oidc_config_required", "OIDC connection is missing required endpoints or the client ID");
            }
        }
    }

    private String requireClientSecret(String clientSecret, FederationProtocol protocol) {
        if (protocol == FederationProtocol.OIDC && (clientSecret == null || clientSecret.isBlank())) {
            throw paramInvalid("federation.client_secret_required", "OIDC connections require a client secret");
        }
        return clientSecret == null ? null : trimToNull(clientSecret);
    }

    private FederationProtocol parseProtocol(String value) {
        FederationProtocol protocol = FederationProtocol.parse(value);
        if (protocol == null) {
            throw paramInvalid("federation.protocol_invalid", "Unsupported federation protocol: " + value);
        }
        return protocol;
    }

    private FederationIdpDO requireIdp(Long id) {
        if (id == null) {
            throw paramInvalid("federation.idp_required", "idpId must not be null");
        }
        FederationIdpDO idp = idpDao.findById(id);
        if (idp == null) {
            throw new BizException(ErrorCode.FEDERATION_IDP_NOT_FOUND);
        }
        return idp;
    }

    private String requireUniqueName(String name, Long selfId) {
        String value = requireName(name, "federation.name_required");
        FederationConnectionDO existing = connectionDao.findByName(value);
        if (existing != null && !existing.getId().equals(selfId)) {
            throw new BizException(ErrorCode.FEDERATION_CONNECTION_NAME_CONFLICT);
        }
        return value;
    }

    private String requireName(String name, String messageKey) {
        String value = trimToNull(name);
        if (value == null) {
            throw paramInvalid(messageKey, "Name is required");
        }
        if (value.length() > MAX_NAME_LENGTH) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "federation.name_too_long",
                    new Object[]{MAX_NAME_LENGTH}, "Name must not exceed " + MAX_NAME_LENGTH + " characters");
        }
        return value;
    }

    private int normalizeEnabled(Integer enabled) {
        return enabled != null && enabled == DISABLED ? DISABLED : ENABLED;
    }

    private String overwrite(String current, String incoming) {
        return incoming == null ? current : trimToNull(incoming);
    }

    private String overwriteClaimName(String current, String incoming) {
        return incoming == null ? current : requireClaimName(incoming);
    }

    /**
     * Default username source for new connections: follows the user identifier claim. SAML takes
     * subjectClaim (NameID by default); OIDC takes a single subjectClaim (falls back to sub when absent
     * or a composite subject such as tid:oid). Only applies at creation; leaving it empty on update
     * still means keeping the original random-username behavior.
     */
    private static String defaultUsernameClaim(FederationProtocol protocol, String subjectClaim) {
        String claim = trimToNull(subjectClaim);
        if (protocol == FederationProtocol.OIDC) {
            return claim == null || claim.indexOf(':') >= 0 ? "sub" : claim;
        }
        return claim == null ? "nameid" : claim;
    }

    private String requireClaimName(String value) {
        String trimmed = trimToNull(value);
        if (trimmed != null && trimmed.length() > MAX_CLAIM_LENGTH) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "federation.claim_name_too_long",
                    new Object[]{MAX_CLAIM_LENGTH}, "Attribute name must not exceed " + MAX_CLAIM_LENGTH + " characters");
        }
        return trimmed;
    }

    private int normalizeAutoProvision(Integer value) {
        return value != null && value == 1 ? 1 : 0;
    }

    private int normalizeBindExisting(Integer value) {
        return value != null && value == 1 ? 1 : 0;
    }

    private BizException paramInvalid(String messageKey, String diagnostic) {
        return BizException.keyed(ErrorCode.PARAM_INVALID, messageKey, null, diagnostic);
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private FederationIdpVO toIdpVO(FederationIdpDO idp) {
        FederationIdpVO vo = new FederationIdpVO();
        vo.setId(idp.getId());
        vo.setName(idp.getName());
        vo.setDescription(idp.getDescription());
        vo.setEnabled(idp.getEnabled());
        vo.setCreatedBy(idp.getCreatedBy());
        vo.setGmtCreate(idp.getGmtCreate());
        vo.setGmtModified(idp.getGmtModified());
        return vo;
    }

    private FederationConnectionVO toConnectionVO(FederationConnectionDO connection, FederationIdpDO idp,
                                                 Long defaultProviderId) {
        FederationConnectionVO vo = new FederationConnectionVO();
        vo.setId(connection.getId());
        vo.setIdpId(connection.getIdpId());
        vo.setIdpName(idp == null ? null : idp.getName());
        vo.setName(connection.getName());
        vo.setProtocol(connection.getProtocol());
        vo.setEnabled(connection.getEnabled());
        vo.setIssuer(connection.getIssuer());
        vo.setSamlSsoUrl(connection.getSamlSsoUrl());
        vo.setSamlCert(connection.getSamlCert());
        vo.setOidcAuthorizeUrl(connection.getOidcAuthorizeUrl());
        vo.setOidcTokenUrl(connection.getOidcTokenUrl());
        vo.setOidcJwksUrl(connection.getOidcJwksUrl());
        vo.setClientId(connection.getClientId());
        boolean secretConfigured = connection.getClientSecret() != null && !connection.getClientSecret().isBlank();
        vo.setClientSecretConfigured(secretConfigured);
        vo.setClientSecretMasked(secretConfigured ? secretCrypto.mask("secret") : null);
        vo.setScopes(connection.getScopes());
        vo.setSubjectClaim(connection.getSubjectClaim());
        vo.setNameClaim(connection.getNameClaim());
        vo.setEmailClaim(connection.getEmailClaim());
        vo.setUsernameClaim(connection.getUsernameClaim());
        vo.setFeishuUserIdClaim(connection.getFeishuUserIdClaim());
        vo.setAutoProvision(Integer.valueOf(1).equals(connection.getAutoProvision()));
        vo.setBindExistingByUsername(Integer.valueOf(1).equals(connection.getBindExistingByUsername()));
        vo.setDefaultLogin(connection.getId() != null && connection.getId().equals(defaultProviderId));
        vo.setAllowedTenants(connection.getAllowedTenants());
        vo.setSortOrder(connection.getSortOrder());
        vo.setGmtCreate(connection.getGmtCreate());
        vo.setGmtModified(connection.getGmtModified());
        return vo;
    }
}
