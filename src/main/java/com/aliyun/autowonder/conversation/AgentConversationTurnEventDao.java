package com.aliyun.autowonder.conversation;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.Date;
import java.util.List;

@Mapper
public interface AgentConversationTurnEventDao {
    int insertChunkIfAbsent(AgentConversationTurnEventDO event);

    List<AgentConversationTurnEventDO> listLogicalEventChunks(
            @Param("tenantId") Long tenantId,
            @Param("turnId") Long turnId,
            @Param("dispatchAttempt") int dispatchAttempt,
            @Param("eventSeq") long eventSeq);

    List<AgentConversationTurnEventDO> listCompletedAfter(
            @Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("afterId") long afterId,
            @Param("limit") int limit);

    /**
     * Fetch all events of a turn, ordered by event_seq / chunk_index, for on-demand frontend replay.
     * A limit is mandatory: the executor does no merge throttling, so one token-level chunk is one row.
     */
    List<AgentConversationTurnEventDO> listByTurn(
            @Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("turnId") Long turnId,
            @Param("limit") int limit);

    List<AgentConversationTurnEventDO> listByTurnAfter(
            @Param("tenantId") Long tenantId, @Param("conversationId") Long conversationId,
            @Param("turnId") Long turnId, @Param("afterId") long afterId, @Param("limit") int limit);

    int deleteExpiredBatch(@Param("cutoff") Date cutoff, @Param("limit") int limit);

    /** Metadata-only variants: the page boundary and byte budget are decided before any payload read. */
    List<AgentConversationTurnEventDO> listCompletedAfterMeta(
            @Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("afterId") long afterId,
            @Param("limit") int limit);

    /**
     * Bounded scan for background history discovery: read logical-key metadata in raw primary-key
     * ascending order without reading payloads. The caller owns batch size and time budget; the scan
     * range is determined solely by the primary-key index.
     */
    List<AgentConversationTurnEventDO> listRawKeysAfter(@Param("afterId") long afterId,
            @Param("limit") int limit);

    List<AgentConversationTurnEventDO> listByTurnMeta(
            @Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("turnId") Long turnId,
            @Param("limit") int limit);

    List<AgentConversationTurnEventDO> listByTurnAfterMeta(
            @Param("tenantId") Long tenantId,
            @Param("conversationId") Long conversationId,
            @Param("turnId") Long turnId,
            @Param("afterId") long afterId,
            @Param("limit") int limit);

    /** Reads at most {@code maxChars} characters per slice; callers pre-check the byte budget. */
    List<AgentConversationTurnEventDO> listPayloadsByIds(
            @Param("ids") List<Long> ids, @Param("maxChars") int maxChars);

    List<AgentConversationTurnEventDO> listChunkMeta(
            @Param("tenantId") Long tenantId,
            @Param("turnId") Long turnId,
            @Param("dispatchAttempt") int dispatchAttempt,
            @Param("eventSeq") long eventSeq,
            @Param("afterChunkIndex") int afterChunkIndex,
            @Param("limit") int limit);

    List<AgentConversationTurnEventDO> listChunkPayloads(
            @Param("tenantId") Long tenantId,
            @Param("turnId") Long turnId,
            @Param("dispatchAttempt") int dispatchAttempt,
            @Param("eventSeq") long eventSeq,
            @Param("afterChunkIndex") int afterChunkIndex,
            @Param("limit") int limit,
            @Param("maxChars") int maxChars);
}
