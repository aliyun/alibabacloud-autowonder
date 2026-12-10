package com.aliyun.autowonder.conversation;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;
import com.aliyun.autowonder.conversation.dto.ClarificationSlashCommandVO;
import com.aliyun.autowonder.redis.RedisManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.List;

/**
 * Slash-command "fetch on demand" orchestration: trigger an out-of-band probe, cache the command
 * snapshot, and push the result to the browser.
 *
 * <p>Commands are conversation-level capability data and do not enter the turn event stream;
 * snapshots go through Redis (no DB tables are touched). Probes have process overhead, so a short
 * Redis lock deduplicates them and avoids a spawn storm from frequently opening/closing conversations.
 *
 * <p>Logs do <b>not</b> print command payload bodies (which can be large): the normal path logs only
 * counts/keys, and failures log only a warn.
 */
@Service
public class ConversationCommandsService {

    private static final Logger log = LoggerFactory.getLogger(ConversationCommandsService.class);
    static final String SNAPSHOT_KEY_PREFIX = "autowonder:clarification:commands:v1:";
    static final String PROBE_LOCK_PREFIX = "autowonder:clarification:commands:lock:v1:";
    /** Snapshot TTL: commands are quasi-static, so 1 hour is enough; opening a conversation still revalidates in the background. */
    static final long SNAPSHOT_TTL_SEC = 3600L;
    /** Probe dedup lock TTL: slightly longer than the executor probe timeout (25s) to prevent concurrent duplicate launches. */
    static final long PROBE_LOCK_TTL_SEC = 30L;

    private final AgentConversationDao convDao;
    private final ConversationTransport transport;
    private final RedisManager redis;
    /** Setter injection: as in ConversationElicitationService, the publisher is an optional dependency. */
    private ConversationBrowserEventPublisher browserEventPublisher;

    public ConversationCommandsService(AgentConversationDao convDao, ConversationTransport transport,
            RedisManager redis) {
        this.convDao = convDao;
        this.transport = transport;
        this.redis = redis;
    }

    @Autowired(required = false)
    public void setBrowserEventPublisher(ConversationBrowserEventPublisher publisher) {
        this.browserEventPublisher = publisher;
    }

    /** Called when the frontend opens a conversation: send the probe only if the dedup lock is acquired; otherwise a probe is already in flight. */
    public void refresh(long tenantId, long conversationId) {
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null || conv.getExecutorId() == null) {
            log.info("commands refresh skipped: no bound executor conversationId={}", conversationId);
            return;
        }
        boolean acquired;
        try {
            acquired = redis.setIfAbsent(PROBE_LOCK_PREFIX + conversationId, "1",
                    PROBE_LOCK_TTL_SEC);
        } catch (RuntimeException e) {
            // When Redis fails we cannot tell whether a probe is in flight; better to skip this probe
            // than let the exception escape the API: probing is a non-critical helper and the frontend is fire-and-forget anyway.
            log.warn("commands refresh lock degraded conversationId={}: {}", conversationId,
                    e.getMessage());
            return;
        }
        if (!acquired) {
            return;
        }
        try {
            transport.sendCommandsProbe(conv);
        } catch (RuntimeException e) {
            log.warn("commands probe dispatch failed conversationId={}: {}", conversationId,
                    e.getMessage());
        }
    }

    /**
     * Executor returns command results: write the snapshot and push to the browser only on OK; stay
     * silent on failure (the frontend retries on the next open).
     *
     * <p>{@code conversationId} comes from the executor frame and is untrusted input; ownership must be
     * validated before writing keys / pushing (same as {@code ConversationTurnEventService.persistEvent}):
     * otherwise any online executor could spoof someone else's conversation id and write arbitrary
     * commands into another user's snapshot and browser event channel.
     */
    public void onResult(long tenantId, long executorId, long conversationId, String status,
            String commandsJson, String error) {
        if (conversationId <= 0) {
            log.warn("commands result rejected: malformed conversationId={} executorId={}",
                    conversationId, executorId);
            return;
        }
        AgentConversationDO conv = convDao.findById(tenantId, conversationId);
        if (conv == null || conv.getExecutorId() == null || conv.getExecutorId() != executorId) {
            log.warn("commands result rejected: executor mismatch tenantId={} conversationId={} "
                    + "executorId={} expectedExecutorId={}",
                    tenantId, conversationId, executorId,
                    conv != null ? conv.getExecutorId() : null);
            return;
        }
        if (!"OK".equals(status) || commandsJson == null || commandsJson.isBlank()) {
            log.info("commands probe not ok conversationId={} status={} error={}", conversationId,
                    status, error);
            return;
        }
        // Snapshot caching and browser push are two independent helper actions, each degrading on its own:
        // a Redis write failure must not stop the browser from receiving commands in real time, and vice versa.
        try {
            redis.setWithExpire(SNAPSHOT_KEY_PREFIX + conversationId, commandsJson, SNAPSHOT_TTL_SEC);
        } catch (RuntimeException e) {
            log.warn("commands snapshot write degraded conversationId={}: {}", conversationId,
                    e.getMessage());
        }
        if (browserEventPublisher != null) {
            try {
                String payload = "{\"type\":\"acp_commands\",\"data\":" + commandsJson + "}";
                browserEventPublisher.publishServerEvent(tenantId, conversationId, 0L, "acp_commands",
                        payload);
            } catch (RuntimeException e) {
                log.warn("commands browser event degraded conversationId={}: {}", conversationId,
                        e.getMessage());
            }
        }
    }

    /**
     * Conversation-detail seed: return the last snapshot (possibly empty) so the frontend shows it
     * instantly on open.
     *
     * <p>A Redis read failure only loses the instant-display seed and must degrade to an empty list
     * instead of throwing into the conversation detail: the command snapshot is non-critical helper
     * information and must not block returning existing history (work item 55411 fix requirement 3).
     */
    public List<ClarificationSlashCommandVO> snapshot(long tenantId, long conversationId) {
        String json;
        try {
            json = redis.getString(SNAPSHOT_KEY_PREFIX + conversationId);
        } catch (RuntimeException e) {
            log.warn("commands snapshot read degraded conversationId={}: {}", conversationId,
                    e.getMessage());
            return List.of();
        }
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            JSONObject root = JSON.parseObject(json);
            List<ClarificationSlashCommandVO> commands = JSON.parseArray(
                    root.getString("availableCommands"), ClarificationSlashCommandVO.class);
            return commands == null ? List.of() : commands;
        } catch (RuntimeException e) {
            log.warn("commands snapshot unparsable conversationId={}: {}", conversationId,
                    e.getMessage());
            return List.of();
        }
    }
}
