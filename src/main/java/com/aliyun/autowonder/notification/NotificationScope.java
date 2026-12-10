package com.aliyun.autowonder.notification;

/** Notification scope: in-workspace business notifications and platform-level notifications (never fabricating a business workspace). */
public final class NotificationScope {

    public static final String WORKSPACE = "WORKSPACE";
    public static final String PLATFORM = "PLATFORM";

    /** Fixed tenant placeholder for platform-level notifications: not the id of any business workspace. */
    public static final long PLATFORM_TENANT_ID = 0L;

    private NotificationScope() {
    }
}
