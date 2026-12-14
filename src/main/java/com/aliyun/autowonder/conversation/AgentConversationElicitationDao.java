package com.aliyun.autowonder.conversation;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

@Mapper
public interface AgentConversationElicitationDao {
    List<AgentConversationElicitationDO> listHistoryPage(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("beforeId") Long beforeId, @Param("afterId") Long afterId, @Param("limit") int limit);
    ConversationQuestionHistory.Segment findHistoryContentSegment(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("id") long id, @Param("offset") long offset);
    List<AgentConversationElicitationDO> listActiveAnswerDeliveryStatuses(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId);

    List<AgentConversationElicitationDO> listDueAnswers(@Param("now") Date now, @Param("limit") int limit);
    int advanceAnswerDelivery(@Param("id") long id, @Param("answerId") String answerId, @Param("stage") String stage);
    int claimAnswerDelivery(@Param("id") long id, @Param("now") Date now, @Param("next") Date next);
    List<AgentConversationElicitationDO> listQuestionHistory(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId);
    List<AgentConversationElicitationDO> listAnswerDeliveries(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId);
    AgentConversationElicitationDO findByRequestIdForUpdate(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("requestId") String requestId);
    int closeAnswerDeliveriesForTurn(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId);
    int finishAnswerDeliveriesForTurn(@Param("tenantId") long tenantId,@Param("executorId") long executorId,
            @Param("conversationId") long conversationId,@Param("turnId") long turnId,@Param("attempt") int attempt);
    int finishAnswerDelivery(@Param("id") long id, @Param("answerId") String answerId);
    int saveAnswerIfPending(AgentConversationElicitationDO row);

    /** Events may arrive more than once due to shard redelivery; use the unique key for an idempotent insert. */
    int insertIfAbsent(AgentConversationElicitationDO record);

    AgentConversationElicitationDO findByRequestId(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId,
            @Param("requestId") String requestId);

    List<AgentConversationElicitationDO> listPendingByTurn(@Param("tenantId") long tenantId,
            @Param("turnId") long turnId);

    List<AgentConversationElicitationDO> listPendingByConversation(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId);

    /**
     * Settles to a terminal state only while still PENDING. Returns the affected row count so
     * the caller can tell whether it won this state transition (concurrent answers / answer racing expiry).
     */
    int settleIfPending(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId,
            @Param("requestId") String requestId,
            @Param("status") String status,
            @Param("answerJson") String answerJson);

    /**
     * Compensates the record back to PENDING, effective only while it is still in {@code expectedStatus}.
     *
     * <p>Used to roll back when the answer reached a terminal state but delivery failed; otherwise the
     * card stays ANSWERED forever and the user gets an error with no way to answer again. Constraining
     * the current state avoids overwriting a concurrent winner (expiry / cancellation).
     */
    int restorePendingIfStatus(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId,
            @Param("requestId") String requestId,
            @Param("expectedStatus") String expectedStatus);

    List<AgentConversationElicitationDO> listPendingOlderThan(@Param("cutoff") Date cutoff,
            @Param("afterId") long afterId, @Param("limit") int limit);
}
