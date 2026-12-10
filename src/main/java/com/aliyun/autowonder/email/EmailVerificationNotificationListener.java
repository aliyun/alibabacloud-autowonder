package com.aliyun.autowonder.email;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import com.aliyun.autowonder.email.event.EmailVerificationBroadcastRequestedEvent;
import com.aliyun.autowonder.notification.NotifyEvent;
import com.aliyun.autowonder.notification.NotifyService;
import com.aliyun.autowonder.notification.NotificationScope;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.UserDao;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.util.List;

/**
 * Broadcast notification when forced verification of existing users is enabled: platform scope, in-app channel only,
 * rendered per recipient's ui.locale. Notification failures do not affect the already-effective forced policy;
 * a single user's failure does not block other recipients.
 */
@Component
public class EmailVerificationNotificationListener {

    private static final Logger LOGGER = LoggerFactory.getLogger(EmailVerificationNotificationListener.class);

    static final String TYPE_EMAIL_VERIFICATION_REQUIRED = "EMAIL_VERIFICATION_REQUIRED";
    static final String LINK = "/email-verification";

    private final EmailVerificationNoticeDao noticeDao;
    private final UserDao userDao;
    private final NotifyService notifyService;
    private final EmailVerificationPolicyService policyService;

    public EmailVerificationNotificationListener(EmailVerificationNoticeDao noticeDao, UserDao userDao,
                                                 NotifyService notifyService,
                                                 EmailVerificationPolicyService policyService) {
        this.noticeDao = noticeDao;
        this.userDao = userDao;
        this.notifyService = notifyService;
        this.policyService = policyService;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = false)
    public void onBroadcast(EmailVerificationBroadcastRequestedEvent event) {
        try {
            dispatch(event.policyVersion());
        } catch (Exception e) {
            LOGGER.error("email verification broadcast failed policyVersion={}", event.policyVersion(), e);
        }
    }

    /** After deduplication by policy version, notifies unverified existing users; failure counts are written to the event row for compensation. */
    public void dispatch(long policyVersion) {
        dispatch(policyVersion, true);
    }

    private void dispatch(long policyVersion, boolean dedupe) {
        if (dedupe) {
            if (noticeDao.insertIfAbsent(policyVersion) != 1) {
                LOGGER.info("email verification broadcast already sent policyVersion={}", policyVersion);
                return;
            }
        } else {
            // Manual replay keeps the dedupe row and history; it only ensures a record row exists for this version so this run's counts can be updated.
            noticeDao.insertIfAbsent(policyVersion);
        }
        List<UserDO> recipients = userDao.listUnverifiedActiveUsers();
        int failures = 0;
        for (UserDO user : recipients) {
            try {
                notifyService.notify(buildEvent(user.getId()));
            } catch (Exception e) {
                failures++;
                LOGGER.warn("email verification notification failed policyVersion={} userId={}",
                        policyVersion, user.getId(), e);
            }
        }
        noticeDao.updateCounts(policyVersion, recipients.size(), failures);
        LOGGER.info("email verification broadcast done policyVersion={} recipients={} failures={}",
                policyVersion, recipients.size(), failures);
    }

    /**
     * Manual compensation entry point: re-notifies currently unverified users for a policy version still within the valid range.
     * Keeps the original dedupe record and history, only overwriting this run's send counts; only platform administrators may trigger it.
     */
    public void replay(long policyVersion) {
        long currentVersion = policyService.getPolicy().getVersion();
        if (policyVersion <= 0 || policyVersion > currentVersion) {
            throw BizException.keyed(ErrorCode.PARAM_INVALID, "email.policy_version_invalid",
                    new Object[]{policyVersion, currentVersion},
                    "policyVersion " + policyVersion + " out of range 1.." + currentVersion);
        }
        dispatch(policyVersion, false);
    }

    private NotifyEvent buildEvent(Long recipientId) {
        NotifyEvent event = new NotifyEvent();
        event.setTenantId(0L);
        event.setScope(NotificationScope.PLATFORM);
        event.setType(TYPE_EMAIL_VERIFICATION_REQUIRED);
        event.setTitle("Your platform requires email verification");
        event.setTitleKey("notification.email_verification_required.title");
        event.setContent("Your platform now requires email verification. Until you verify, existing sessions, personal tokens and automations are restricted.");
        event.setContentKey("notification.email_verification_required.content");
        event.setLink(LINK);
        event.setRefType(TYPE_EMAIL_VERIFICATION_REQUIRED);
        event.setRefId(recipientId);
        event.setRecipientIds(List.of(recipientId));
        return event;
    }
}
