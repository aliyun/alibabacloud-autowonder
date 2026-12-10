package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.redis.RedisManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import redis.clients.jedis.Jedis;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Pushes "a new notification has been persisted" to that notification's recipient; the body is not in the event —
 * the frontend fetches the content by ID through the authorized detail endpoint.
 */
@Component
public class NotificationRealtimePublisher {

    private static final Logger log = LoggerFactory.getLogger(NotificationRealtimePublisher.class);

    public static final String TYPE_NOTIFICATION_CREATED = "NOTIFICATION_CREATED";
    static final String CHANNEL_PREFIX = "notification:";

    private final RedisManager redisManager;

    public NotificationRealtimePublisher(RedisManager redisManager) {
        this.redisManager = redisManager;
    }

    public static String channelFor(long workspaceId, long userId) {
        return CHANNEL_PREFIX + workspaceId + ":" + userId;
    }

    /**
     * Publishing is bound to "a commit that actually completed": with transaction synchronization, publish only in
     * afterCompletion(STATUS_COMMITTED), never on rollback; without synchronization the write was already committed
     * independently by {@link NotificationPersister}, so publish directly.
     *
     * <p>No more visibility probing and waiting: inside an AFTER_COMMIT callback that connection only commits after
     * the listener returns, so any probe within the window is guaranteed to fail (E2E F6); instead commit independently first, then publish.
     */
    public void publishAfterCommit(NotificationDO notification) {
        if (!isPublishable(notification)) {
            return;
        }
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    if (status == STATUS_COMMITTED) {
                        publish(notification);
                    }
                }
            });
            return;
        }
        publish(notification);
    }

    private boolean isPublishable(NotificationDO notification) {
        return notification != null
                && notification.getId() != null && notification.getId() > 0
                && notification.getTenantId() != null && notification.getTenantId() > 0
                && notification.getRecipientId() != null && notification.getRecipientId() > 0;
    }

    void publish(NotificationDO notification) {
        String channel = channelFor(notification.getTenantId(), notification.getRecipientId());

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("workspaceId", notification.getTenantId());
        payload.put("recipientId", notification.getRecipientId());
        payload.put("notificationId", notification.getId());

        Map<String, Object> frame = new LinkedHashMap<>();
        frame.put("channel", channel);
        frame.put("type", TYPE_NOTIFICATION_CREATED);
        frame.put("payload", payload);
        frame.put("timestamp", System.currentTimeMillis());

        try (Jedis jedis = redisManager.getJedisPool().getResource()) {
            jedis.publish(channel, JSON.toJSONString(frame));
        } catch (Exception e) {
            // A recoverable delivery exception must not turn an already-successful business write into a failure.
            log.warn("notification realtime publish failed channel={}: {}", channel, e.getMessage());
        }
    }
}
