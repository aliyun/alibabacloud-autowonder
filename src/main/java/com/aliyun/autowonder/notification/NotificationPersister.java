package com.aliyun.autowonder.notification;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Unified entry point for notification writes; the commit boundary is chosen by "whether a Spring transaction already exists":
 *
 * <ul>
 *   <li>Transaction synchronization active: insert with the business transaction; on rollback the notification rolls back too (AC08 "no push on rollback");</li>
 *   <li>No transaction synchronization (including AFTER_COMMIT callbacks): commit first in an independent transaction so the subsequent realtime publish can read the row.</li>
 * </ul>
 */
@Component
public class NotificationPersister {

    private final NotificationDao notificationDao;
    private final NotificationCommittedWriter committedWriter;

    @Autowired
    public NotificationPersister(NotificationDao notificationDao, NotificationCommittedWriter committedWriter) {
        this.notificationDao = notificationDao;
        this.committedWriter = committedWriter;
    }

    /** Unit-test/legacy constructor entry: falls back to a direct insert when there is no independent committer. */
    NotificationPersister(NotificationDao notificationDao) {
        this(notificationDao, null);
    }

    public NotificationDO persist(NotificationDO notification) {
        if (committedWriter == null || TransactionSynchronizationManager.isSynchronizationActive()) {
            notificationDao.insert(notification);
            return notification;
        }
        return committedWriter.insert(notification);
    }
}
