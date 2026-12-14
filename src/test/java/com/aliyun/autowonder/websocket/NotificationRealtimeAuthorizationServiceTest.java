package com.aliyun.autowonder.websocket;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Notification topics must only accept the principal's own workspace and user ID: forged topics
 * for other users, missing parts, and overflow must all be rejected.
 */
class NotificationRealtimeAuthorizationServiceTest {

    private final NotificationRealtimeAuthorizationService service = new NotificationRealtimeAuthorizationService();

    @Test
    void supportsOnlyNotificationChannels() {
        assertTrue(service.supports("notification:10002:10018"));
        assertFalse(service.supports("conversation:1"));
        assertFalse(service.supports("notification"));
        assertFalse(service.supports(null));
    }

    @Test
    void allowsThePrincipalOwnRecipientChannel() {
        assertTrue(service.authorize(10002L, 10018L, "notification:10002:10018"));
    }

    @Test
    void rejectsAnotherRecipientInTheSameWorkspace() {
        assertFalse(service.authorize(10002L, 10018L, "notification:10002:10019"));
    }

    @Test
    void rejectsAnotherWorkspaceForTheSameRecipient() {
        assertFalse(service.authorize(10002L, 10018L, "notification:10003:10018"));
    }

    @Test
    void rejectsMalformedOrOverflowingIdentifiers() {
        assertFalse(service.authorize(10002L, 10018L, "notification:"));
        assertFalse(service.authorize(10002L, 10018L, "notification:10002"));
        assertFalse(service.authorize(10002L, 10018L, "notification:10002:"));
        assertFalse(service.authorize(10002L, 10018L, "notification::10018"));
        assertFalse(service.authorize(10002L, 10018L, "notification:abc:10018"));
        assertFalse(service.authorize(10002L, 10018L, "notification:10002:abc"));
        assertFalse(service.authorize(10002L, 10018L, "notification:10002:10018:9"));
        assertFalse(service.authorize(10002L, 10018L, "notification:999999999999999999999:10018"));
    }

    @Test
    void rejectsNonPositivePrincipalOrForeignPrefix() {
        assertFalse(service.authorize(0L, 10018L, "notification:0:10018"));
        assertFalse(service.authorize(10002L, 0L, "notification:10002:0"));
        assertFalse(service.authorize(10002L, 10018L, "dispatch:10002:10018"));
    }
}
