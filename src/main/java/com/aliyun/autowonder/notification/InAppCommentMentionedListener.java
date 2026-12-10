package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.im.notification.WorkitemCommentMentionedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import java.util.List;

@Component
public class InAppCommentMentionedListener {

    private static final Logger log = LoggerFactory.getLogger(InAppCommentMentionedListener.class);
    private static final int MAX_CONTENT_LENGTH = 100;

    private final NotifyService notifyService;

    public InAppCommentMentionedListener(NotifyService notifyService) {
        this.notifyService = notifyService;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = false)
    public void onMentioned(WorkitemCommentMentionedEvent event) {
        try {
            String summary = truncate(event.commentContentMd(), MAX_CONTENT_LENGTH);

            NotifyEvent notifyEvent = new NotifyEvent();
            notifyEvent.setTenantId(event.tenantId());
            notifyEvent.setType("COMMENT_MENTION");
            if (event.isScheduledTaskRun()) {
                notifyEvent.setTitle("You were mentioned in a Scheduled task comment");
                notifyEvent.setContent(event.actorDisplayName() + " mentioned you in a run comment for Scheduled task “" + event.workitemTitle()
                        + "”: " + summary);
                notifyEvent.setLink("/scheduled-task-runs/" + event.workitemId());
                notifyEvent.setRefType("SCHEDULED_TASK_RUN");
            } else {
                notifyEvent.setTitle("You were mentioned in a comment");
                notifyEvent.setContent(event.actorDisplayName() + " mentioned you in work item “" + event.workitemTitle() + "”: " + summary);
                notifyEvent.setLink("/workitems/" + event.workitemId());
                notifyEvent.setRefType("WORKITEM");
            }
            notifyEvent.setTitleKey(event.isScheduledTaskRun() ? "notification.mention.run.title" : "notification.mention.title");
            notifyEvent.setContentKey(event.isScheduledTaskRun() ? "notification.mention.run.content" : "notification.mention.content");
            notifyEvent.setContentArgs(new Object[]{event.actorDisplayName(), event.workitemTitle(), summary});
            if (event.isScheduledTaskRun() && WorkitemCommentMentionedEvent.SCHEDULED_RUN_ID_FALLBACK.equals(event.workitemTitleKind())) {
                notifyEvent.setContentArgsResolver(locale -> new Object[]{event.actorDisplayName(), event.recipientTitle(locale), summary});
            }
            notifyEvent.setRefId(event.workitemId());
            notifyEvent.setRecipientIds(List.of(event.recipientUserId()));

            notifyService.notify(notifyEvent);
            log.info("in-app notification sent for comment mention tenantId={} workitemId={} recipient={} sourceType={}",
                    event.tenantId(), event.workitemId(), event.recipientUserId(), event.sourceType());
        } catch (Exception e) {
            log.error("failed to send in-app notification for comment mention tenantId={} workitemId={} recipient={}",
                    event.tenantId(), event.workitemId(), event.recipientUserId(), e);
        }
    }

    static String truncate(String text, int maxLen) {
        if (text == null) {
            return "";
        }
        if (text.length() <= maxLen) {
            return text;
        }
        return text.substring(0, maxLen) + "...";
    }
}
