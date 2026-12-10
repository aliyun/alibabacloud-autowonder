package com.aliyun.autowonder.conversation;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.Date;

/** Periodically clean up clarification attachments uploaded but still unsent after 24 hours, so OSS objects and metadata do not linger. */
@Component
public class ClarificationAttachmentCleanupTask {

    private static final Logger log = LoggerFactory.getLogger(ClarificationAttachmentCleanupTask.class);
    private static final int BATCH_SIZE = 200;

    private final ClarificationAttachmentService attachmentService;

    public ClarificationAttachmentCleanupTask(
            ClarificationAttachmentService attachmentService) {
        this.attachmentService = attachmentService;
    }

    @Scheduled(fixedDelayString =
            "${autowonder.clarification.attachment.cleanup-fixed-delay-ms:3600000}")
    public void cleanupOrphans() {
        Date cutoff = new Date(System.currentTimeMillis()
                - ClarificationAttachmentService.ORPHAN_MAX_AGE_MILLIS);
        try {
            int deleted = attachmentService.cleanupOrphans(cutoff, BATCH_SIZE);
            if (deleted > 0) {
                log.info("clarification attachment orphan cleanup removed={}", deleted);
            }
        } catch (RuntimeException e) {
            // The scheduler thread must not exit because one cleanup failed; leave the exception for the next round to retry.
            log.warn("clarification attachment orphan cleanup failed: {}", e.getMessage());
        }
    }
}
