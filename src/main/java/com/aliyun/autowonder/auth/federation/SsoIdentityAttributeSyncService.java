package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.im.ImProviderType;
import com.aliyun.autowonder.im.PlatformImChannelConfigService;
import com.aliyun.autowonder.im.UserImIdentityService;
import com.aliyun.autowonder.user.UserDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

/**
 * Sync of SSO authentication attributes to internal account profiles.
 * <ul>
 *   <li>Feishu user ID: requires all of — the connection configures an attribute name, the authentication
 *   result carries a non-empty value, and the platform's current messaging channel is Feishu.</li>
 *   <li>Nickname/email: overwritten only when the authentication result has a valid non-empty mapped value;
 *   missing values keep the originals; the username is never changed here.</li>
 * </ul>
 * Sync is not part of the core login transaction: failures only produce sanitized logs and do not affect
 * login or roll back account bindings.
 */
@Service
public class SsoIdentityAttributeSyncService {
    private static final Logger log = LoggerFactory.getLogger(SsoIdentityAttributeSyncService.class);
    private static final int MAX_EXTERNAL_USER_ID_LENGTH = 256;
    private static final int MAX_NICKNAME_LENGTH = 64;
    private static final int MAX_EMAIL_LENGTH = 128;

    private final PlatformImChannelConfigService channelConfigService;
    private final UserImIdentityService userImIdentityService;
    private final UserDao userDao;

    public SsoIdentityAttributeSyncService(PlatformImChannelConfigService channelConfigService,
                                           UserImIdentityService userImIdentityService,
                                           UserDao userDao) {
        this.channelConfigService = channelConfigService;
        this.userImIdentityService = userImIdentityService;
        this.userDao = userDao;
    }

    /** Called after the core provisioning/binding transaction commits; any exception is swallowed to avoid blocking login. */
    public void syncFeishu(Long userId, FederationConnectionDO connection, ExternalIdentity identity) {
        if (userId == null || connection == null || identity == null) {
            return;
        }
        String claim = trimToNull(connection.getFeishuUserIdClaim());
        String value = trimToNull(identity.feishuUserId());
        if (claim == null || value == null) {
            return;
        }
        try {
            if (!ImProviderType.FEISHU.getKey().equals(channelConfigService.selectedProvider())) {
                return;
            }
            if (value.length() > MAX_EXTERNAL_USER_ID_LENGTH) {
                log.warn("sso identity sync skipped userId={} claim={} reason=value_too_long", userId, claim);
                return;
            }
            userImIdentityService.update(userId, ImProviderType.FEISHU.getKey(), value, userId);
            log.info("sso identity sync completed userId={} provider=FEISHU claim={} source=sso", userId, claim);
        } catch (RuntimeException e) {
            // Do not output the raw assertion, token, or full Feishu ID; keep only the diagnosable exception type.
            log.warn("sso identity sync failed userId={} provider=FEISHU claim={} source=sso error={}",
                    userId, claim, e.getClass().getSimpleName());
        }
    }

    /**
     * Profile sync on subsequent logins for existing accounts (original binding or matched by username):
     * nickname and email are overwritten only with non-empty mapped values, missing values are kept; when
     * the email is occupied by another account, do not merge or seize it — keep the original and log a diagnostic.
     */
    public void syncProfile(Long userId, ExternalIdentity identity) {
        if (userId == null || identity == null) {
            return;
        }
        String nickname = normalizeNickname(identity.displayName());
        if (nickname != null) {
            try {
                userDao.updateNickname(userId, nickname);
            } catch (RuntimeException e) {
                log.warn("sso profile sync failed userId={} field=nickname error={}",
                        userId, e.getClass().getSimpleName());
            }
        }
        String email = normalizeEmail(userId, identity.email());
        if (email != null) {
            try {
                userDao.updateEmail(userId, email);
            } catch (DuplicateKeyException e) {
                log.warn("sso profile sync skipped userId={} field=email reason=email_conflict", userId);
            } catch (RuntimeException e) {
                log.warn("sso profile sync failed userId={} field=email error={}",
                        userId, e.getClass().getSimpleName());
            }
        }
    }

    private static String normalizeNickname(String value) {
        String trimmed = trimToNull(value);
        if (trimmed == null) {
            return null;
        }
        return trimmed.length() > MAX_NICKNAME_LENGTH ? trimmed.substring(0, MAX_NICKNAME_LENGTH) : trimmed;
    }

    private static String normalizeEmail(Long userId, String value) {
        String trimmed = trimToNull(value);
        if (trimmed == null) {
            return null;
        }
        if (trimmed.length() > MAX_EMAIL_LENGTH) {
            // Truncation would produce a wrong recipient address; better to skip and leave a diagnostic.
            log.warn("sso profile sync skipped userId={} field=email reason=value_too_long", userId);
            return null;
        }
        return trimmed;
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
