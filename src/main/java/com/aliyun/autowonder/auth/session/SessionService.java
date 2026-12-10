package com.aliyun.autowonder.auth.session;

import com.aliyun.autowonder.redis.RedisManager;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
public class SessionService {
    private static final String REFRESH_PREFIX = "auth:refresh:";
    private static final String RENEW_PREFIX = "auth:refresh:renew:";
    private static final String BLACKLIST_PREFIX = "jwt:blacklist:";

    /** The same refresh session is extended at most once every 2 hours. */
    public static final int RENEW_INTERVAL_SECONDS = 2 * 60 * 60;

    // Renew only when the session exists AND the 2h extension marker NX succeeds: after logout/revocation the
    // refresh key is deleted, so the script gives up directly and never resurrects the session; among concurrent
    // foreground renewals only the first can set the marker, the rest keep the original expiration.
    private static final String EXTEND_SCRIPT =
            "if redis.call('exists', KEYS[1]) == 0 then return 0 end "
            + "if not redis.call('set', KEYS[2], '1', 'NX', 'EX', ARGV[1]) then return 2 end "
            + "redis.call('expire', KEYS[1], ARGV[2]) "
            + "return 1";

    private final RedisManager redisManager;

    public SessionService(RedisManager redisManager) {
        this.redisManager = redisManager;
    }

    public enum RenewalOutcome {
        /** The session no longer exists (expired or revoked); the caller must treat it as not signed in. */
        SESSION_MISSING,
        /** This renewal pushed the session expiration out to ttlSeconds from now. */
        EXTENDED,
        /** Less than 2 hours since the last extension; this time only a new access token is issued. */
        THROTTLED
    }

    public void storeRefresh(String refreshToken, long userId, int ttlSeconds) {
        redisManager.set(REFRESH_PREFIX + refreshToken, userId, ttlSeconds);
    }

    public Long getUserIdByRefresh(String refreshToken) {
        return redisManager.get(REFRESH_PREFIX + refreshToken);
    }

    /**
     * Renewal triggered by actual foreground use: only when the refresh session still exists and at least
     * 2 hours have passed since the last extension is the session expiration pushed out to the current time
     * plus {@code ttlSeconds}.
     */
    public RenewalOutcome extendRefreshSession(String refreshToken, int ttlSeconds) {
        Object result = redisManager.eval(EXTEND_SCRIPT,
                List.of(REFRESH_PREFIX + refreshToken, RENEW_PREFIX + refreshToken),
                List.of(String.valueOf(RENEW_INTERVAL_SECONDS), String.valueOf(ttlSeconds)));
        long code = result instanceof Number ? ((Number) result).longValue() : 0L;
        if (code == 1L) {
            return RenewalOutcome.EXTENDED;
        }
        if (code == 2L) {
            return RenewalOutcome.THROTTLED;
        }
        return RenewalOutcome.SESSION_MISSING;
    }

    public void revokeRefresh(String refreshToken) {
        // Delete the session first, then the marker: any concurrent foreground renewal either sees the session
        // gone and gives up, or extends first and then gets deleted; neither case resurrects a logged-out session.
        redisManager.del(REFRESH_PREFIX + refreshToken);
        redisManager.del(RENEW_PREFIX + refreshToken);
    }

    public void blacklistJti(String jti, int ttlSeconds) {
        redisManager.set(BLACKLIST_PREFIX + jti, "1", ttlSeconds);
    }

    public boolean isBlacklisted(String jti) {
        return redisManager.exists(BLACKLIST_PREFIX + jti);
    }
}
