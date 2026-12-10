package com.aliyun.autowonder.conversation;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.Date;

/**
 * Fallback expiry task for question cards.
 *
 * <p>While pending, Qoder's semantic idle timeout is renewed indefinitely by pendingTools and the
 * process is not reclaimed — this makes pending waits safe, but it also means a conversation that is
 * never answered permanently occupies an executor slot and a Qoder process. A server-side fallback
 * cap is therefore required.
 */
@Component
public class ConversationElicitationExpiryTask {

    private static final Logger log = LoggerFactory.getLogger(ConversationElicitationExpiryTask.class);

    private final ConversationElicitationService elicitationService;
    private final int timeoutMinutes;
    private final int batchSize;

    public ConversationElicitationExpiryTask(ConversationElicitationService elicitationService,
            @Value("${autowonder.conversation.elicitation.timeout-minutes:30}") int timeoutMinutes,
            @Value("${autowonder.conversation.elicitation.expiry-batch-size:200}") int batchSize) {
        this.elicitationService = elicitationService;
        this.timeoutMinutes = timeoutMinutes;
        this.batchSize = batchSize;
    }

    @Scheduled(fixedDelayString = "${autowonder.conversation.elicitation.expiry-fixed-delay-ms:60000}")
    public void expire() {
        Date cutoff = new Date(System.currentTimeMillis() - timeoutMinutes * 60_000L);
        try {
            elicitationService.expirePending(cutoff, batchSize);
        } catch (RuntimeException e) {
            // Letting it escape would be recorded as a failure by the scheduler; swallow it here, otherwise subsequent triggers may stall.
            log.warn("conversation elicitation expiry sweep failed cutoff={}: {}",
                    cutoff, e.getMessage());
        }
    }
}
