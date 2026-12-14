package com.aliyun.autowonder.auth.federation;

import com.aliyun.autowonder.redis.RedisManager;
import org.springframework.stereotype.Service;

/**
 * One-time state storage for the login flow: both the state from initiation and the ticket after the
 * callback can be consumed only once; assertion IDs are occupied via setNx to implement replay protection.
 */
@Service
public class FederationStateStore {
    static final String STATE_PREFIX = "federation:state:";
    static final String TICKET_PREFIX = "federation:ticket:";
    static final String REPLAY_PREFIX = "federation:replay:";

    private static final int SETNX_CREATED = 1;

    private final RedisManager redisManager;

    public FederationStateStore(RedisManager redisManager) {
        this.redisManager = redisManager;
    }

    public void saveLoginState(String state, FederationLoginState data, int ttlSeconds) {
        redisManager.set(STATE_PREFIX + state, data, ttlSeconds);
    }

    public FederationLoginState consumeLoginState(String state) {
        if (state == null || state.isBlank()) {
            return null;
        }
        return redisManager.getAndDelete(STATE_PREFIX + state);
    }

    public void saveTicket(String ticket, FederationTicket data, int ttlSeconds) {
        redisManager.set(TICKET_PREFIX + ticket, data, ttlSeconds);
    }

    public FederationTicket consumeTicket(String ticket) {
        if (ticket == null || ticket.isBlank()) {
            return null;
        }
        return redisManager.getAndDelete(TICKET_PREFIX + ticket);
    }

    /**
     * Binding tickets are used as "read + delete on success": the binding flow may first ask for additional
     * credentials, and wrong credentials must not force the user through the IdP again, so on failure the
     * ticket must be kept until its TTL expires.
     */
    public FederationTicket readTicket(String ticket) {
        if (ticket == null || ticket.isBlank()) {
            return null;
        }
        return redisManager.get(TICKET_PREFIX + ticket);
    }

    public void deleteTicket(String ticket) {
        if (ticket != null && !ticket.isBlank()) {
            redisManager.del(TICKET_PREFIX + ticket);
        }
    }

    /** Assertion replay protection: the same assertion ID under the same provider may be occupied only once. */
    public boolean claimAssertion(Long providerId, String assertionId, int ttlSeconds) {
        if (providerId == null || assertionId == null || assertionId.isBlank()) {
            return false;
        }
        return redisManager.setNx(REPLAY_PREFIX + providerId + ":" + assertionId, "1", ttlSeconds) == SETNX_CREATED;
    }
}
