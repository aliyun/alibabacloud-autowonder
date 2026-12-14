package com.aliyun.autowonder.workitem.duplicate;

import com.aliyun.autowonder.integration.event.WorkitemContentUpdatedEvent;
import com.aliyun.autowonder.workitem.WorkitemCreatedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Optional intent check after a successful save: best-effort trigger after the transaction commits.
 * Independent failure boundary — an enqueue failure only logs ERROR and never rolls back the committed work item.
 */
@Component
public class WorkitemDuplicateAfterSaveListener {

    private static final Logger log = LoggerFactory.getLogger(WorkitemDuplicateAfterSaveListener.class);

    private final WorkitemDuplicateService duplicateService;

    public WorkitemDuplicateAfterSaveListener(WorkitemDuplicateService duplicateService) {
        this.duplicateService = duplicateService;
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onCreated(WorkitemCreatedEvent event) {
        enqueue(event.tenantId(), event.userId(), event.workitemId(), event.title());
    }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onContentUpdated(WorkitemContentUpdatedEvent event) {
        // Content-only edits (title unchanged) do not call the model again or produce a second notification.
        if (!event.titleChanged()) {
            return;
        }
        enqueue(event.tenantId(), event.userId(), event.workitemId(), event.title());
    }

    private void enqueue(long tenantId, long userId, long workitemId, String title) {
        try {
            duplicateService.enqueueAfterSave(tenantId, userId, workitemId, title);
        } catch (RuntimeException failure) {
            log.error("duplicate intent enqueue after save failed tenantId={} workitemId={}", tenantId,
                    workitemId, failure);
        }
    }
}
