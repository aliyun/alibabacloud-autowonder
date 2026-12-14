package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.user.UserDao;
import com.aliyun.autowonder.user.UserDO;
import com.aliyun.autowonder.user.event.UserRegistrationReviewRequestedEvent;
import com.aliyun.autowonder.user.event.WorkspaceCreationAccessRequestedEvent;
import com.aliyun.autowonder.user.event.WorkspaceCreationPermissionGrantedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.util.List;

/**
 * Platform-level in-app notifications: pending registration review, workspace creation permission requests and grant results.
 *
 * <p>All use platform scope (scope=PLATFORM, tenantId=0) and write only to the in-app channel;
 * they never fabricate a business workspace or send external IM; recipients render per their own ui.locale.
 */
@Component
public class InAppPlatformAccountListener {

    private static final Logger LOGGER = LoggerFactory.getLogger(InAppPlatformAccountListener.class);

    static final String TYPE_REGISTRATION_REVIEW = "USER_REGISTRATION_REVIEW";
    static final String TYPE_WORKSPACE_CREATION_REQUEST = "WORKSPACE_CREATION_REQUEST";
    static final String TYPE_WORKSPACE_CREATION_GRANTED = "WORKSPACE_CREATION_GRANTED";

    /** User-management pending-review prefilter: clears keyword/page and loads only the pending-review status. */
    static final String REGISTRATION_REVIEW_LINK =
            "/workspaces/branding?tab=user-management&status=PENDING_REVIEW";
    /** Deep link straight to the applicant's detail, loaded by ID after frontend admin authorization. */
    static String workspaceCreationRequestLink(long userId) {
        return "/workspaces/branding?tab=user-management&userId=" + userId;
    }
    static final String GRANTED_LINK = "/workspaces?view=spaces";

    private final NotifyService notifyService;
    private final UserDao userDao;

    public InAppPlatformAccountListener(NotifyService notifyService, UserDao userDao) {
        this.notifyService = notifyService;
        this.userDao = userDao;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = false)
    public void onRegistrationReviewRequested(UserRegistrationReviewRequestedEvent event) {
        try {
            List<Long> admins = availableAdminIds();
            if (admins.isEmpty()) {
                // With no available platform admin, never silently bypass review: the pending account stays queued and the registration response falls back to generic copy.
                LOGGER.info("registration review notification skipped: no available platform admin userId={}",
                        event.userId());
                return;
            }
            for (Long adminId : admins) {
                NotifyEvent notify = new NotifyEvent();
                applyPlatformScope(notify);
                notify.setType(TYPE_REGISTRATION_REVIEW);
                notify.setTitle("A new user registered. Please review.");
                notify.setTitleKey("notification.registration_review_requested.title");
                notify.setContent("User " + safe(event.nickname()) + " submitted a registration request. Please review.");
                notify.setContentKey("notification.registration_review_requested.content");
                notify.setContentArgs(new Object[]{safe(event.nickname()), safe(event.username())});
                notify.setLink(REGISTRATION_REVIEW_LINK);
                notify.setRefType(TYPE_REGISTRATION_REVIEW);
                notify.setRefId(event.userId());
                notify.setRecipientIds(List.of(adminId));
                deliverIsolated(notify, "registration review", event.userId(), adminId);
            }
        } catch (Exception e) {
            LOGGER.error("failed to send registration review notifications userId={}", event.userId(), e);
        }
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = false)
    public void onWorkspaceCreationRequested(WorkspaceCreationAccessRequestedEvent event) {
        try {
            for (Long adminId : event.recipientIds()) {
                NotifyEvent notify = new NotifyEvent();
                applyPlatformScope(notify);
                notify.setType(TYPE_WORKSPACE_CREATION_REQUEST);
                notify.setTitle("New workspace creation permission request");
                notify.setTitleKey("notification.workspace_creation_requested.title");
                notify.setContent(safe(event.nickname()) + " (" + safe(event.username()) + ") requested permission to create workspaces");
                notify.setContentKey("notification.workspace_creation_requested.content");
                notify.setContentArgs(new Object[]{safe(event.nickname()), safe(event.username())});
                notify.setLink(workspaceCreationRequestLink(event.userId()));
                notify.setRefType(TYPE_WORKSPACE_CREATION_REQUEST);
                notify.setRefId(event.requestId());
                notify.setRecipientIds(List.of(adminId));
                deliverIsolated(notify, "workspace creation request", event.requestId(), adminId);
            }
        } catch (Exception e) {
            LOGGER.error("failed to send workspace creation request notifications requestId={}",
                    event.requestId(), e);
        }
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = false)
    public void onWorkspaceCreationGranted(WorkspaceCreationPermissionGrantedEvent event) {
        try {
            NotifyEvent notify = new NotifyEvent();
            applyPlatformScope(notify);
            notify.setType(TYPE_WORKSPACE_CREATION_GRANTED);
            notify.setTitle("Workspace creation permission granted");
            notify.setTitleKey("notification.workspace_creation_granted.title");
            notify.setContent("A platform administrator granted you workspace creation permission. You can now create workspaces.");
            notify.setContentKey("notification.workspace_creation_granted.content");
            notify.setLink(GRANTED_LINK);
            notify.setRefType(TYPE_WORKSPACE_CREATION_GRANTED);
            notify.setRefId(event.userId());
            notify.setRecipientIds(List.of(event.userId()));
            deliverIsolated(notify, "workspace creation granted", event.userId(), event.userId());
        } catch (Exception e) {
            LOGGER.error("failed to send workspace creation granted notification userId={}",
                    event.userId(), e);
        }
    }

    private List<Long> availableAdminIds() {
        return userDao.listAvailablePlatformAdmins().stream()
                .filter(user -> user.getId() != null)
                .map(UserDO::getId)
                .toList();
    }

    private static void applyPlatformScope(NotifyEvent notify) {
        notify.setScope(NotificationScope.PLATFORM);
        notify.setTenantId(NotificationScope.PLATFORM_TENANT_ID);
    }

    /** A single recipient's failure is only logged; other administrators and the pending-review list are unaffected. */
    private void deliverIsolated(NotifyEvent notify, String kind, long refId, long recipientId) {
        try {
            notifyService.notify(notify);
        } catch (Exception e) {
            LOGGER.error("failed to send in-app notification kind={} refId={} recipientId={}",
                    kind, refId, recipientId, e);
        }
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }
}
