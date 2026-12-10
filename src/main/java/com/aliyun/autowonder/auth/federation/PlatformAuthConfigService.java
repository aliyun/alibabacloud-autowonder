package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.auth.federation.dto.PlatformAuthConfigVO;
import com.aliyun.autowonder.auth.federation.dto.UpdatePlatformAuthConfigRequest;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Platform-level auth configuration: the public registration switch and the platform-wide unique default
 * SSO connection. Only one ID is stored for the default connection; defaultLogin in the connection list is
 * derived from that ID, avoiding each connection maintaining its own default flag.
 */
@Service
public class PlatformAuthConfigService {
    static final int ENABLED = 1;

    private final PlatformAuthConfigDao configDao;
    private final FederationConnectionDao connectionDao;
    private final FederationIdpDao idpDao;

    public PlatformAuthConfigService(PlatformAuthConfigDao configDao,
                                     FederationConnectionDao connectionDao,
                                     FederationIdpDao idpDao) {
        this.configDao = configDao;
        this.connectionDao = connectionDao;
        this.idpDao = idpDao;
    }

    /** When the config record is missing, treat registration as open so a freshly installed platform is not accidentally locked out of the registration entry. */
    public boolean registrationEnabled() {
        PlatformAuthConfigDO config = configDao.find();
        return config == null || !Integer.valueOf(0).equals(config.getRegistrationEnabled());
    }

    public Long defaultProviderId() {
        PlatformAuthConfigDO config = configDao.find();
        return config == null ? null : config.getDefaultProviderId();
    }

    public boolean isDefaultProvider(Long providerId) {
        return providerId != null && providerId.equals(defaultProviderId());
    }

    public PlatformAuthConfigVO current() {
        return toVO(configDao.find());
    }

    @Transactional
    public PlatformAuthConfigVO update(UpdatePlatformAuthConfigRequest request) {
        PlatformAuthConfigDO config = lockOrCreate();
        if (request != null && request.getRegistrationEnabled() != null) {
            config.setRegistrationEnabled(request.getRegistrationEnabled() ? 1 : 0);
        }
        if (request != null) {
            if (Boolean.TRUE.equals(request.getClearDefaultProvider())) {
                config.setDefaultProviderId(null);
            } else if (request.getDefaultProviderId() != null) {
                requireUsableForDefault(request.getDefaultProviderId());
                config.setDefaultProviderId(request.getDefaultProviderId());
            }
        }
        configDao.update(config);
        return toVO(configDao.find());
    }

    /** Set as the unique default connection: both the connection and its IdP must be enabled, otherwise the login page will not auto-start. */
    @Transactional
    public PlatformAuthConfigVO setDefaultProvider(Long providerId) {
        requireUsableForDefault(providerId);
        PlatformAuthConfigDO config = lockOrCreate();
        config.setDefaultProviderId(providerId);
        configDao.update(config);
        return toVO(configDao.find());
    }

    /** Clear dangling references when a connection is deleted; a disabled connection keeps the reference, and auto-start resumes after re-enabling. */
    @Transactional
    public void clearDefaultProviderIfMatches(Long providerId) {
        if (providerId == null) {
            return;
        }
        PlatformAuthConfigDO config = lockOrCreate();
        if (!providerId.equals(config.getDefaultProviderId())) {
            return;
        }
        config.setDefaultProviderId(null);
        configDao.update(config);
    }

    private PlatformAuthConfigDO lockOrCreate() {
        PlatformAuthConfigDO config = configDao.lock();
        if (config != null) {
            return config;
        }
        PlatformAuthConfigDO created = new PlatformAuthConfigDO();
        created.setId(PlatformAuthConfigDO.SINGLETON_ID);
        created.setRegistrationEnabled(1);
        created.setDefaultProviderId(null);
        try {
            configDao.insert(created);
        } catch (DuplicateKeyException e) {
            // Concurrent first write: another transaction already created the row; just re-lock and read it back.
            PlatformAuthConfigDO raced = configDao.lock();
            if (raced == null) {
                throw e;
            }
            return raced;
        }
        return created;
    }

    private void requireUsableForDefault(Long providerId) {
        if (providerId == null) {
            throw paramInvalid("federation.default_login_required", "A default sign-in method must be specified");
        }
        FederationConnectionDO connection = connectionDao.findById(providerId);
        if (connection == null) {
            throw new BizException(ErrorCode.FEDERATION_CONNECTION_NOT_FOUND);
        }
        FederationIdpDO idp = idpDao.findById(connection.getIdpId());
        if (!Integer.valueOf(ENABLED).equals(connection.getEnabled())
                || idp == null || !Integer.valueOf(ENABLED).equals(idp.getEnabled())) {
            throw paramInvalid("federation.default_login_requires_enabled",
                    "The default sign-in method and its identity provider must both be enabled");
        }
    }

    private BizException paramInvalid(String messageKey, String diagnostic) {
        return BizException.keyed(ErrorCode.PARAM_INVALID, messageKey, null, diagnostic);
    }

    private static PlatformAuthConfigVO toVO(PlatformAuthConfigDO config) {
        PlatformAuthConfigVO vo = new PlatformAuthConfigVO();
        vo.setRegistrationEnabled(config == null || !Integer.valueOf(0).equals(config.getRegistrationEnabled()));
        vo.setDefaultProviderId(config == null ? null : config.getDefaultProviderId());
        return vo;
    }
}
