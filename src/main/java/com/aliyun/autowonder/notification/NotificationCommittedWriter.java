package com.aliyun.autowonder.notification;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Commits a notification in an independent transaction.
 *
 * <p>Inside an `@TransactionalEventListener(AFTER_COMMIT)` callback the business transaction has committed but the
 * connection is still bound to this thread; a direct insert would reuse that connection (autoCommit=false) and only
 * become visible after the listener returns, the connection is released and autoCommit is reset — the realtime
 * publish would read a 404. REQUIRES_NEW suspends the old connection and commits in a new transaction before the method returns.
 */
@Component
public class NotificationCommittedWriter {

    private final NotificationDao notificationDao;

    public NotificationCommittedWriter(NotificationDao notificationDao) {
        this.notificationDao = notificationDao;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public NotificationDO insert(NotificationDO notification) {
        notificationDao.insert(notification);
        return notification;
    }
}
