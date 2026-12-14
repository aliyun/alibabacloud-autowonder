package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.user.UserService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.util.Date;

/**
 * Provisioning orchestration for first SSO login: creates a regular account without a local password and
 * establishes the enterprise identity binding, both steps in the same transaction. When the connection
 * configures a username claim, the account username takes the mapped value; when same-username auto-binding
 * is enabled, only local accounts that are not yet occupied by any SSO identity, whose username matches
 * exactly, and whose status is normal are bound; conflicts are always rejected rather than overwritten.
 * Does not call the regular registration flow (so there is no first-admin initialization), does not create
 * workspace memberships, and does not merge accounts by email.
 */
@Service
public class SsoAccountProvisioningService {
    private static final Logger log = LoggerFactory.getLogger(SsoAccountProvisioningService.class);

    static final int MAX_USERNAME_ATTEMPTS = 5;
    static final int MAX_USERNAME_LENGTH = 64;
    private static final int MAX_NICKNAME_LENGTH = 64;
    private static final int MAX_EMAIL_LENGTH = 128;
    private static final int GENERATED_SUFFIX_BYTES = 8;
    private static final String USERNAME_PREFIX = "sso_";
    private static final int AUTO_PROVISION_ENABLED = 1;
    private static final int BIND_EXISTING_ENABLED = 1;

    private final UserDao userDao;
    private final FederatedIdentityDao identityDao;
    private final SecureRandom random = new SecureRandom();

    public SsoAccountProvisioningService(UserDao userDao, FederatedIdentityDao identityDao) {
        this.userDao = userDao;
        this.identityDao = identityDao;
    }

    /**
     * Resolution result of a first login without a binding: binding being null means the current connection
     * neither allows auto-provisioning nor has a same-username account to bind, and the caller should issue
     * a manual binding ticket instead. created indicates whether an account was newly created this time.
     */
    public record ProvisionOutcome(FederatedIdentityDO binding, boolean created) {
    }

    /**
     * Unique-key fallback for concurrent first logins: the losing side ends with {@link ProvisionRaceException}
     * and rolls back entirely, leaving no orphan account without a binding; the caller reads back the binding
     * established by the winner.
     */
    @Transactional
    public ProvisionOutcome provision(ExternalIdentity identity, FederationConnectionDO connection) {
        FederatedIdentityDO existing = identityDao.findBinding(
                identity.providerId(), identity.issuer(), identity.subject());
        if (existing != null) {
            return new ProvisionOutcome(existing, false);
        }
        String mappedUsername = mappedUsername(identity, connection);
        if (mappedUsername != null && bindExistingByUsername(connection)) {
            UserDO candidate = userDao.findByUsername(mappedUsername);
            if (candidate != null) {
                requireAutoBindable(connection, candidate, mappedUsername);
                return new ProvisionOutcome(bind(identity, candidate.getId()), false);
            }
        }
        if (!autoProvisionEnabled(connection)) {
            return new ProvisionOutcome(null, false);
        }
        ResolvedUser resolved = mappedUsername == null
                ? createGeneratedUser(identity)
                : createMappedUser(identity, mappedUsername, connection);
        return new ProvisionOutcome(bind(identity, resolved.user().getId()), resolved.created());
    }

    /** Account creation result: created=false means the write hit a concurrently created same-username account and reused it. */
    private record ResolvedUser(UserDO user, boolean created) {
    }

    /**
     * Resolves and validates the username mapping: returns null when no username claim is configured
     * (keeping the legacy random-username account creation behavior); when configured but the value is
     * empty, too long, uses a reserved prefix, or contains control characters, fails explicitly instead of
     * silently creating a random account or truncating.
     */
    private String mappedUsername(ExternalIdentity identity, FederationConnectionDO connection) {
        String claim = connection == null ? null : trimToNull(connection.getUsernameClaim());
        if (claim == null) {
            return null;
        }
        String value = trimToNull(identity.username());
        if (value == null) {
            throw mappingInvalid(connection, "username claim " + claim + " is missing from the assertion");
        }
        // Soft deletion rewrites the local username to #deleted-{id}; the mapped value must not fall into that reserved namespace.
        if (value.startsWith(UserService.RESERVED_USERNAME_PREFIX)) {
            throw mappingInvalid(connection, "username claim value uses the reserved prefix");
        }
        if (value.length() > MAX_USERNAME_LENGTH) {
            throw mappingInvalid(connection,
                    "username claim value exceeds " + MAX_USERNAME_LENGTH + " characters");
        }
        for (int index = 0; index < value.length(); index++) {
            if (Character.isISOControl(value.charAt(index))) {
                throw mappingInvalid(connection, "username claim value contains control characters");
            }
        }
        return value;
    }

    /** Keeps the legacy behavior: generate a random sso_ username; retry with a new value on username collision, and continue with an empty email on email conflict. */
    private ResolvedUser createGeneratedUser(ExternalIdentity identity) {
        String nickname = normalize(identity.displayName(), MAX_NICKNAME_LENGTH);
        String email = normalize(identity.email(), MAX_EMAIL_LENGTH);
        for (int attempt = 0; attempt < MAX_USERNAME_ATTEMPTS; attempt++) {
            String username = generateUsername();
            UserDO user = newUser(username, nickname == null ? username : nickname, email);
            try {
                userDao.insert(user);
                return new ResolvedUser(user, true);
            } catch (DuplicateKeyException e) {
                if (userDao.findByUsername(username) != null) {
                    // Username collision: retry with a different generated value.
                    continue;
                }
                if (email != null) {
                    // Email unique-key conflict: leave the email empty without blocking provisioning, and do not merge accounts.
                    email = null;
                    continue;
                }
                throw e;
            }
        }
        throw new BizException(ErrorCode.FEDERATION_PROVISION_FAILED);
    }

    /**
     * Creates an account from the mapped value: on username conflict, bind that account if the connection
     * allows binding by username (a legitimate match in concurrent scenarios), otherwise report the conflict
     * explicitly; on email conflict, keep the account but do not write the occupied email, and leave a
     * diagnosable log.
     */
    private ResolvedUser createMappedUser(ExternalIdentity identity, String mappedUsername,
                                          FederationConnectionDO connection) {
        String nickname = normalize(identity.displayName(), MAX_NICKNAME_LENGTH);
        String email = normalize(identity.email(), MAX_EMAIL_LENGTH);
        UserDO user = newUser(mappedUsername, nickname == null ? mappedUsername : nickname, email);
        try {
            userDao.insert(user);
            return new ResolvedUser(user, true);
        } catch (DuplicateKeyException e) {
            UserDO taken = userDao.findByUsername(mappedUsername);
            if (taken != null) {
                if (bindExistingByUsername(connection)) {
                    requireAutoBindable(connection, taken, mappedUsername);
                    return new ResolvedUser(taken, false);
                }
                log.warn("sso provisioning username conflict provider={} reason=username_taken",
                        connection.getId());
                throw new BizException(ErrorCode.FEDERATION_USERNAME_CONFLICT);
            }
            if (email != null) {
                log.warn("sso provisioning email conflict provider={} reason=email_taken", connection.getId());
                user.setEmail(null);
                try {
                    userDao.insert(user);
                    return new ResolvedUser(user, true);
                } catch (DuplicateKeyException retry) {
                    throw new BizException(ErrorCode.FEDERATION_PROVISION_FAILED);
                }
            }
            throw new BizException(ErrorCode.FEDERATION_PROVISION_FAILED);
        }
    }

    /**
     * Unified admission for same-username auto-binding: status/permissions → exact username match → locking
     * re-check of existing identity bindings.
     * <p>The database username unique key is case-insensitive under common collations, so a mapped value
     * differing only in case is also considered occupied and must not be used to bind someone else's account.
     * Locking the target account row before the locking read serializes concurrent first bindings: the binding
     * committed first is visible to later arrivals, and the second identity gets an explicit conflict result
     * instead of sharing the same account.
     */
    private void requireAutoBindable(FederationConnectionDO connection, UserDO candidate,
                                     String mappedUsername) {
        requireBindable(connection, candidate);
        if (!mappedUsername.equals(candidate.getUsername())) {
            log.warn("sso auto bind rejected provider={} userId={} reason=username_case_mismatch",
                    connection.getId(), candidate.getId());
            throw new BizException(ErrorCode.FEDERATION_USERNAME_CONFLICT);
        }
        if (userDao.lockById(candidate.getId()) == null) {
            log.warn("sso auto bind rejected provider={} userId={} reason=account_deleted",
                    connection.getId(), candidate.getId());
            throw new BizException(ErrorCode.FEDERATION_AUTO_BIND_REJECTED);
        }
        if (identityDao.findBindingForUpdate(candidate.getId()) != null) {
            log.warn("sso auto bind rejected provider={} userId={} reason=account_already_bound",
                    connection.getId(), candidate.getId());
            throw new BizException(ErrorCode.FEDERATION_AUTO_BIND_IDENTITY_CONFLICT);
        }
    }

    /**
     * Auto-binding targets only regular normal accounts: disabled, soft-deleted, pending-review, and
     * privileged accounts are all rejected; those accounts can still claim the enterprise identity via
     * the manual account-password binding path.
     */
    private void requireBindable(FederationConnectionDO connection, UserDO user) {
        if (Integer.valueOf(1).equals(user.getIsDeleted())) {
            reject(connection, user, "account_deleted");
        }
        if (Integer.valueOf(1).equals(user.getStatus())) {
            throw new BizException(ErrorCode.FEDERATION_ACCOUNT_DISABLED);
        }
        if (!Integer.valueOf(0).equals(user.getStatus())) {
            reject(connection, user, "account_not_normal");
        }
        if (Integer.valueOf(1).equals(user.getIsAdmin())
                || Integer.valueOf(1).equals(user.getWorkspaceCreationGranted())) {
            reject(connection, user, "privileged_account_requires_manual_binding");
        }
    }

    private void reject(FederationConnectionDO connection, UserDO user, String reason) {
        log.warn("sso auto bind rejected provider={} userId={} reason={}",
                connection.getId(), user.getId(), reason);
        throw new BizException(ErrorCode.FEDERATION_AUTO_BIND_REJECTED);
    }

    private FederatedIdentityDO bind(ExternalIdentity identity, Long userId) {
        FederatedIdentityDO binding = new FederatedIdentityDO();
        binding.setProviderId(identity.providerId());
        binding.setIssuer(identity.issuer());
        binding.setSubject(identity.subject());
        binding.setUserId(userId);
        binding.setDisplayName(identity.displayName());
        binding.setEmail(identity.email());
        binding.setLastLoginAt(new Date());
        try {
            identityDao.insert(binding);
        } catch (DuplicateKeyException e) {
            throw new ProvisionRaceException(e);
        }
        return binding;
    }

    private static UserDO newUser(String username, String nickname, String email) {
        UserDO user = new UserDO();
        user.setUsername(username);
        user.setNickname(nickname);
        user.setEmail(email);
        // Pure SSO accounts do not set a local password.
        user.setPasswordHash(null);
        user.setStatus(0);
        // Aligned with V083's NOT NULL DEFAULT 0: the insert binds this column explicitly, otherwise NULL would be written and violate the constraint.
        user.setVerificationInvalidated(0);
        return user;
    }

    private static boolean autoProvisionEnabled(FederationConnectionDO connection) {
        return connection == null
                || Integer.valueOf(AUTO_PROVISION_ENABLED).equals(connection.getAutoProvision());
    }

    private static boolean bindExistingByUsername(FederationConnectionDO connection) {
        return connection != null
                && Integer.valueOf(BIND_EXISTING_ENABLED).equals(connection.getBindExistingByUsername());
    }

    private BizException mappingInvalid(FederationConnectionDO connection, String diagnostic) {
        log.warn("sso username mapping rejected provider={} reason={}",
                connection.getId(), diagnostic);
        return BizException.keyed(ErrorCode.FEDERATION_USERNAME_MAPPING_INVALID,
                ErrorCode.FEDERATION_USERNAME_MAPPING_INVALID.getMessageKey(), null,
                "provider " + connection.getId() + ": " + diagnostic);
    }

    private String generateUsername() {
        byte[] bytes = new byte[GENERATED_SUFFIX_BYTES];
        random.nextBytes(bytes);
        StringBuilder builder = new StringBuilder(USERNAME_PREFIX);
        for (byte value : bytes) {
            builder.append(Character.forDigit((value >> 4) & 0x0f, 16));
            builder.append(Character.forDigit(value & 0x0f, 16));
        }
        return builder.toString();
    }

    private static String normalize(String value, int maxLength) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        return trimmed.length() > maxLength ? trimmed.substring(0, maxLength) : trimmed;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    /** The losing side of concurrent first logins for the same external identity: the caller reads back the established binding or treats it as an identity conflict. */
    public static class ProvisionRaceException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        ProvisionRaceException(Throwable cause) {
            super("concurrent first login created the same federated identity", cause);
        }
    }
}
