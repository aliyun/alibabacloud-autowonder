package com.aliyun.autowonder.conversation;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.Date;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class ConversationElicitationExpiryTaskTest {

    private final ConversationElicitationService elicitationService =
            mock(ConversationElicitationService.class);

    /** Why the fallback cap exists: a conversation that is never answered permanently occupies an executor slot and a Qoder process. */
    @Test
    void expiresCardsOlderThanConfiguredTimeout() {
        ConversationElicitationExpiryTask task =
                new ConversationElicitationExpiryTask(elicitationService, 30, 200);
        long before = System.currentTimeMillis();

        task.expire();

        ArgumentCaptor<Date> cutoff = ArgumentCaptor.forClass(Date.class);
        verify(elicitationService).expirePending(cutoff.capture(), eq(200));
        long expected = before - 30 * 60 * 1000L;
        // The cutoff must land near "now minus the timeout"; only PENDING cards older than it should be cleared.
        assertTrue(Math.abs(cutoff.getValue().getTime() - expected) < 5_000L,
                "cutoff should be the current time minus 30 minutes, actual " + cutoff.getValue());
    }

    /** A scheduled task that throws is recorded as a failure by the scheduler and may stop subsequent triggers; it must swallow the exception itself. */
    @Test
    void swallowsFailureSoTheScheduleKeepsRunning() {
        ConversationElicitationExpiryTask task =
                new ConversationElicitationExpiryTask(elicitationService, 30, 200);
        doThrow(new IllegalStateException("db down")).when(elicitationService)
                .expirePending(org.mockito.ArgumentMatchers.any(Date.class), anyInt());

        task.expire();

        verify(elicitationService).expirePending(org.mockito.ArgumentMatchers.any(Date.class), eq(200));
    }
}
