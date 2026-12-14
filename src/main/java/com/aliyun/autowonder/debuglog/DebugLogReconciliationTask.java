package com.aliyun.autowonder.debuglog;

import com.aliyun.autowonder.redis.RedisManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.UUID;

/** Reconciliation fallback for debug_log PENDING older than 24h (design doc §4.7); a cluster-wide Redis lock guarantees single-instance execution. */
@Component
public class DebugLogReconciliationTask {

    private static final Logger log = LoggerFactory.getLogger(DebugLogReconciliationTask.class);
    private static final String LOCK_KEY = "debuglog:reconciliation:lock";
    private static final long LOCK_TTL_MS = 5 * 60_000L;

    private final DebugLogService debugLogService;
    private final RedisManager redisManager;

    public DebugLogReconciliationTask(DebugLogService debugLogService, RedisManager redisManager) {
        this.debugLogService = debugLogService;
        this.redisManager = redisManager;
    }

    @Scheduled(fixedDelayString = "${autowonder.debug-log.reconciliation.fixed-delay-ms:3600000}")
    public void reconcile() {
        String owner = UUID.randomUUID().toString();
        if (!redisManager.tryAcquireLock(LOCK_KEY, owner, LOCK_TTL_MS)) {
            return;
        }
        try {
            // The sweep summary log (including the idle heartbeat with scanned=0) is emitted by
            // reconcilePendingOnce itself (reason=DEBUG_LOG_RECONCILE_SWEEP, S11 review I1):
            // exactly one line per round; the task layer does not duplicate it.
            debugLogService.reconcilePendingOnce();
        } catch (RuntimeException e) {
            log.warn("debug log reconciliation failed", e);
        } finally {
            redisManager.releaseLock(LOCK_KEY, owner);
        }
    }
}
