package com.aliyun.autowonder.websocket;

import org.springframework.stereotype.Service;

/**
 * Notification topics are isolated by "workspace + recipient": a principal may only subscribe to
 * channels of their own current workspace; the browser's self-reported ownership is not trusted,
 * and notification content is never broadcast to the whole workspace.
 */
@Service
public class NotificationRealtimeAuthorizationService implements RealtimeChannelAuthorizationService {

    static final String PREFIX = "notification:";

    @Override
    public boolean supports(String channel) {
        return channel != null && channel.startsWith(PREFIX);
    }

    @Override
    public boolean authorize(long workspaceId, long userId, String channel) {
        if (!supports(channel) || workspaceId <= 0 || userId <= 0) {
            return false;
        }
        String subject = channel.substring(PREFIX.length());
        int separator = subject.indexOf(':');
        if (separator <= 0 || separator == subject.length() - 1) {
            return false;
        }
        final long channelWorkspaceId;
        final long channelUserId;
        try {
            channelWorkspaceId = Long.parseLong(subject.substring(0, separator));
            channelUserId = Long.parseLong(subject.substring(separator + 1));
        } catch (NumberFormatException e) {
            return false;
        }
        return channelWorkspaceId == workspaceId && channelUserId == userId;
    }
}
