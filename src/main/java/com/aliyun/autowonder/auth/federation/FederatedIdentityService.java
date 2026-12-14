package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.auth.federation.dto.FederatedIdentityVO;
import com.aliyun.autowonder.auth.federation.dto.SsoBindRequest;
import com.aliyun.autowonder.auth.session.SessionIssuanceService;
import com.aliyun.autowonder.common.crypto.PasswordEncoderUtil;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.user.dto.LoginResponse;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * External identity bindings: the binding key is the (providerId, issuer, subject) triple; email/UPN are
 * only synced for display and never participate in matching, so changing the email or UPN on the IdP side
 * does not migrate the account. Conflicts (identity already bound to another account) are always rejected;
 * accounts are never auto-merged just because the emails match.
 */
@Service
public class FederatedIdentityService {

    private final FederatedIdentityDao identityDao;
    private final FederationConnectionDao connectionDao;
    private final FederationRegistryService registryService;
    private final UserDao userDao;
    private final FederationStateStore stateStore;
    private final SessionIssuanceService sessionIssuanceService;
    private final SsoIdentityAttributeSyncService attributeSyncService;

    public FederatedIdentityService(FederatedIdentityDao identityDao,
                                    FederationConnectionDao connectionDao,
                                    FederationRegistryService registryService,
                                    UserDao userDao,
                                    FederationStateStore stateStore,
                                    SessionIssuanceService sessionIssuanceService,
                                    SsoIdentityAttributeSyncService attributeSyncService) {
        this.identityDao = identityDao;
        this.connectionDao = connectionDao;
        this.registryService = registryService;
        this.userDao = userDao;
        this.stateStore = stateStore;
        this.sessionIssuanceService = sessionIssuanceService;
        this.attributeSyncService = attributeSyncService;
    }

    public List<FederatedIdentityVO> listMine(Long userId) {
        Map<Long, FederationConnectionDO> connections = new HashMap<>();
        for (FederationConnectionDO connection : connectionDao.listAll()) {
            connections.put(connection.getId(), connection);
        }
        List<FederatedIdentityVO> result = new ArrayList<>();
        for (FederatedIdentityDO identity : identityDao.listByUser(userId)) {
            result.add(toVO(identity, connections.get(identity.getProviderId())));
        }
        return result;
    }

    public FederatedIdentityDO findBinding(ExternalIdentity identity) {
        return identityDao.findBinding(identity.providerId(), identity.issuer(), identity.subject());
    }

    /** Idempotent binding creation: re-binding the same identity to the same account returns the existing record; reject if the identity is already occupied by someone else. */
    public FederatedIdentityDO createBinding(ExternalIdentity identity, Long userId) {
        if (userId == null) {
            throw new BizException(ErrorCode.FEDERATION_BIND_TICKET_INVALID);
        }
        FederatedIdentityDO existing = findBinding(identity);
        if (existing != null) {
            if (existing.getUserId().equals(userId)) {
                return existing;
            }
            throw new BizException(ErrorCode.FEDERATION_IDENTITY_CONFLICT);
        }
        FederatedIdentityDO record = new FederatedIdentityDO();
        record.setProviderId(identity.providerId());
        record.setIssuer(identity.issuer());
        record.setSubject(identity.subject());
        record.setUserId(userId);
        record.setDisplayName(identity.displayName());
        record.setEmail(identity.email());
        record.setLastLoginAt(new Date());
        try {
            identityDao.insert(record);
        } catch (DuplicateKeyException e) {
            // Concurrent callbacks may arrive at the same time: the unique key is the fallback, and the losing side is treated as "already bound to someone else".
            FederatedIdentityDO raced = findBinding(identity);
            if (raced != null && raced.getUserId().equals(userId)) {
                return raced;
            }
            throw new BizException(ErrorCode.FEDERATION_IDENTITY_CONFLICT);
        }
        return record;
    }

    /** Refresh display information and last login time on successful login; an email change never rewrites the binding key. */
    public void touchLogin(FederatedIdentityDO binding, ExternalIdentity identity) {
        identityDao.updateLastLogin(binding.getId(), identity.displayName(), identity.email());
    }

    /** First-time binding (not signed in): claim a binding with a verified enterprise identity plus existing AutoWonder account credentials and enter the session directly. */
    public LoginResponse bindWithCredentials(SsoBindRequest request) {
        String ticket = request == null ? null : request.getTicket();
        FederationTicket data = requireBindingTicket(ticket);
        registryService.requireEnabledConnectionState(data.getProviderId());
        String username = request.getUsername() == null ? "" : request.getUsername().trim();
        String password = request.getPassword() == null ? "" : request.getPassword();
        UserDO user = username.isEmpty() ? null : userDao.findByUsername(username);
        if (user == null || user.getPasswordHash() == null
                || !PasswordEncoderUtil.matches(password, user.getPasswordHash())) {
            throw BizException.keyed(ErrorCode.UNAUTHORIZED, "user.credentials_incorrect", null,
                    "Incorrect username or password.");
        }
        requireActiveUser(user);
        createBinding(toIdentity(data), user.getId());
        stateStore.deleteTicket(ticket);
        // The manual binding path also syncs the Feishu identity by the same rules; a sync failure does not affect binding or login.
        attributeSyncService.syncFeishu(user.getId(),
                connectionDao.findById(data.getProviderId()), toIdentity(data));
        return sessionIssuanceService.issue(user);
    }

    /** A signed-in user claims a binding ticket: adding an identity across IdPs must first pass a full IdP verification. */
    public FederatedIdentityVO claim(Long userId, String ticket) {
        FederationTicket data = requireBindingTicket(ticket);
        registryService.requireEnabledConnectionState(data.getProviderId());
        requireActiveUser(userDao.findById(userId));
        FederatedIdentityDO binding = createBinding(toIdentity(data), userId);
        stateStore.deleteTicket(ticket);
        FederationConnectionDO connection = connectionDao.findById(binding.getProviderId());
        // Consistent with the other binding paths: after the core binding succeeds, sync via the Feishu channel; a failure does not affect the claim result.
        attributeSyncService.syncFeishu(userId, connection, toIdentity(data));
        return toVO(binding, connection);
    }

    public void unbind(Long userId, Long identityId) {
        FederatedIdentityDO identity = identityId == null ? null : identityDao.findById(identityId);
        if (identity == null || !Objects.equals(identity.getUserId(), userId)) {
            throw BizException.keyed(ErrorCode.NOT_FOUND, "federation.identity_not_found", null,
                    "The binding does not exist or does not belong to the current user");
        }
        UserDO user = userDao.findById(userId);
        boolean hasPassword = user != null && user.getPasswordHash() != null
                && !user.getPasswordHash().isBlank();
        if (!hasPassword && identityDao.countByUser(userId) <= 1) {
            throw new BizException(ErrorCode.FEDERATION_LAST_LOGIN_METHOD_FORBIDDEN);
        }
        identityDao.deleteById(identity.getId());
    }

    /** Disabled/pending-review status is decoupled from the password field: pure SSO accounts (no password_hash) are blocked as well. */
    static void requireActiveUser(UserDO user) {
        if (user == null || Integer.valueOf(1).equals(user.getStatus())) {
            throw new BizException(ErrorCode.FEDERATION_ACCOUNT_DISABLED);
        }
        if (Integer.valueOf(2).equals(user.getStatus())) {
            throw new BizException(ErrorCode.USER_REGISTRATION_PENDING_REVIEW);
        }
    }

    private FederationTicket requireBindingTicket(String ticket) {
        FederationTicket data = stateStore.readTicket(ticket);
        if (data == null || data.getPurpose() != FederationTicket.Purpose.BINDING) {
            throw new BizException(ErrorCode.FEDERATION_BIND_TICKET_INVALID);
        }
        return data;
    }

    private static ExternalIdentity toIdentity(FederationTicket ticket) {
        return new ExternalIdentity(ticket.getProviderId(), ticket.getIssuer(), ticket.getSubject(),
                ticket.getDisplayName(), ticket.getEmail(), ticket.getFeishuUserId());
    }

    private static FederatedIdentityVO toVO(FederatedIdentityDO identity, FederationConnectionDO connection) {
        FederatedIdentityVO vo = new FederatedIdentityVO();
        vo.setId(identity.getId());
        vo.setProviderId(identity.getProviderId());
        vo.setProviderName(connection == null ? null : connection.getName());
        vo.setProtocol(connection == null ? null : connection.getProtocol());
        vo.setIssuer(identity.getIssuer());
        vo.setSubject(identity.getSubject());
        vo.setDisplayName(identity.getDisplayName());
        vo.setEmail(identity.getEmail());
        vo.setLastLoginAt(identity.getLastLoginAt());
        vo.setGmtCreate(identity.getGmtCreate());
        return vo;
    }
}
