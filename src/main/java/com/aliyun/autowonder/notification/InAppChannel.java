package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.redis.RedisManager;
import org.springframework.stereotype.Component;

@Component
public class InAppChannel implements NotifyChannel {

    private final RedisManager redisManager;
    private final NotificationRealtimePublisher realtimePublisher;

    public InAppChannel(RedisManager redisManager, NotificationRealtimePublisher realtimePublisher) {
        this.redisManager = redisManager;
        this.realtimePublisher = realtimePublisher;
    }

    @Override
    public String name() {
        return "inApp";
    }

    @Override
    public boolean deliver(NotificationDO notification) {
        String channel = "notify:" + notification.getRecipientId();
        redisManager.lpush(channel, String.valueOf(notification.getId()));
        // Only notifications eligible for inApp delivery are pushed in real time; with the type's inApp preference off, no reminder pops up.
        realtimePublisher.publishAfterCommit(notification);
        return true;
    }
}
