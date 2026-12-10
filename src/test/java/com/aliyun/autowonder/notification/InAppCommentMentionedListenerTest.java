package com.aliyun.autowonder.notification;

import com.aliyun.autowonder.im.notification.WorkitemCommentMentionedEvent;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class InAppCommentMentionedListenerTest {

    private NotifyService notifyService;
    private InAppCommentMentionedListener listener;

    @BeforeEach
    void setUp() {
        notifyService = mock(NotifyService.class);
        listener = new InAppCommentMentionedListener(notifyService);
    }

    @Test
    void onMentionedSendsNotifyEventWithCorrectFields() {
        WorkitemCommentMentionedEvent event = new WorkitemCommentMentionedEvent(
                1L, 42L, "Fix login bug", 200L, 99L,
                "HUMAN", 5L, "Alice", "req-1", "please review this");

        listener.onMentioned(event);

        ArgumentCaptor<NotifyEvent> captor = ArgumentCaptor.forClass(NotifyEvent.class);
        verify(notifyService).notify(captor.capture());

        NotifyEvent sent = captor.getValue();
        assertEquals(1L, sent.getTenantId());
        assertEquals("COMMENT_MENTION", sent.getType());
        assertEquals("You were mentioned in a comment", sent.getTitle());
        assertEquals("Alice mentioned you in work item “Fix login bug”: please review this", sent.getContent());
        assertEquals("/workitems/42", sent.getLink());
        assertEquals("WORKITEM", sent.getRefType());
        assertEquals(42L, sent.getRefId());
        assertEquals(1, sent.getRecipientIds().size());
        assertEquals(99L, sent.getRecipientIds().get(0));
    }

    @Test
    void onMentionedFromScheduledTaskRunLinksToRunDetailPage() {
        WorkitemCommentMentionedEvent event = new WorkitemCommentMentionedEvent(
                1L, 10482L, "AutoWonder Feature Increment Analysis Report", 200L, 99L,
                "AGENT", 40013L, "Feature Increment Analyst", "req-1", "Analysis complete @Cai He",
                WorkitemCommentMentionedEvent.SOURCE_SCHEDULED_TASK_RUN);

        listener.onMentioned(event);

        ArgumentCaptor<NotifyEvent> captor = ArgumentCaptor.forClass(NotifyEvent.class);
        verify(notifyService).notify(captor.capture());

        NotifyEvent sent = captor.getValue();
        assertEquals("COMMENT_MENTION", sent.getType());
        assertEquals("You were mentioned in a Scheduled task comment", sent.getTitle());
        assertEquals("Feature Increment Analyst mentioned you in a run comment for Scheduled task “AutoWonder Feature Increment Analysis Report”: Analysis complete @Cai He",
                sent.getContent());
        assertEquals("/scheduled-task-runs/10482", sent.getLink());
        assertEquals("SCHEDULED_TASK_RUN", sent.getRefType());
        assertEquals(10482L, sent.getRefId());
    }

    @Test
    void onMentionedTruncatesLongCommentContent() {
        String longContent = "A".repeat(150);
        WorkitemCommentMentionedEvent event = new WorkitemCommentMentionedEvent(
                1L, 42L, "title", 200L, 99L,
                "HUMAN", 5L, "Bob", "req-1", longContent);

        listener.onMentioned(event);

        ArgumentCaptor<NotifyEvent> captor = ArgumentCaptor.forClass(NotifyEvent.class);
        verify(notifyService).notify(captor.capture());

        String content = captor.getValue().getContent();
        assertTrue(content.endsWith("..."));
        assertTrue(content.length() < longContent.length());
    }

    @Test
    void onMentionedHandlesNullCommentContent() {
        WorkitemCommentMentionedEvent event = new WorkitemCommentMentionedEvent(
                1L, 42L, "title", 200L, 99L,
                "HUMAN", 5L, "Bob", "req-1", null);

        listener.onMentioned(event);

        ArgumentCaptor<NotifyEvent> captor = ArgumentCaptor.forClass(NotifyEvent.class);
        verify(notifyService).notify(captor.capture());

        assertEquals("Bob mentioned you in work item “title”: ", captor.getValue().getContent());
    }

    @Test
    void onMentionedDoesNotPropagateNotifyServiceException() {
        doThrow(new RuntimeException("db error")).when(notifyService).notify(any());
        WorkitemCommentMentionedEvent event = new WorkitemCommentMentionedEvent(
                1L, 42L, "title", 200L, 99L,
                "HUMAN", 5L, "Alice", "req-1", "hi");

        assertDoesNotThrow(() -> listener.onMentioned(event));
    }

    @Test
    void truncateShortStringUnchanged() {
        assertEquals("hello", InAppCommentMentionedListener.truncate("hello", 100));
    }

    @Test
    void truncateExactLengthUnchanged() {
        String s = "A".repeat(100);
        assertEquals(s, InAppCommentMentionedListener.truncate(s, 100));
    }
}
