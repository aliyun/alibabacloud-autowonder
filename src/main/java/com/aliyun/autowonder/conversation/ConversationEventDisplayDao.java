package com.aliyun.autowonder.conversation;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.Date;
import java.util.List;

@Mapper
public interface ConversationEventDisplayDao {

    int insertTask(ConversationEventDisplayDO row);

    @org.apache.ibatis.annotations.Select("SELECT d.* FROM conversation_event_display d "
            + "WHERE d.tenant_id=#{tenantId} AND d.conversation_id=#{conversationId} AND d.turn_id=#{turnId} "
            + "AND d.status='READY' AND (d.projection_version IS NULL OR d.projection_version='v1') "
            + "AND d.publication_seq > #{afterSeq} "
            + "AND (EXISTS (SELECT 1 FROM agent_conversation_turn_event r WHERE r.tenant_id=d.tenant_id "
            + "AND r.turn_id=d.turn_id AND r.dispatch_attempt=d.dispatch_attempt AND r.event_seq=d.event_seq) "
            + "OR EXISTS (SELECT 1 FROM conversation_event_content_segment s WHERE s.display_id=d.id AND s.projection_version='v1')) "
            + "ORDER BY d.publication_seq LIMIT 20")
    @org.apache.ibatis.annotations.ResultMap("BaseResultMap")
    List<ConversationEventDisplayDO> listLegacyReady(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("afterSeq") long afterSeq);

    @org.apache.ibatis.annotations.Select("SELECT d.id FROM conversation_event_display d "
            + "WHERE d.tenant_id=#{tenantId} AND d.conversation_id=#{conversationId} AND d.turn_id=#{turnId} "
            + "AND d.status='READY' AND (d.projection_version IS NULL OR d.projection_version='v1') "
            + "AND (EXISTS (SELECT 1 FROM agent_conversation_turn_event r WHERE r.tenant_id=d.tenant_id "
            + "AND r.turn_id=d.turn_id AND r.dispatch_attempt=d.dispatch_attempt AND r.event_seq=d.event_seq) "
            + "OR EXISTS (SELECT 1 FROM conversation_event_content_segment s WHERE s.display_id=d.id AND s.projection_version='v1')) LIMIT 1")
    Long findLegacyReadyId(@Param("tenantId") long tenantId, @Param("conversationId") long conversationId,
            @Param("turnId") long turnId);

    /**
     * Revives a permanently failed row when a legitimate late slice arrives. Published content is
     * never rewritten in place: the retry publishes a higher revision via a new publicationSeq.
     */
    int rearmFailed(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("dispatchAttempt") int dispatchAttempt, @Param("eventSeq") long eventSeq,
            @Param("now") Date now);

    int wakePending(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("dispatchAttempt") int dispatchAttempt, @Param("eventSeq") long eventSeq,
            @Param("queueClass") String queueClass, @Param("now") Date now);

    int requeueLarge(@Param("id") long id, @Param("owner") String owner, @Param("now") Date now);

    int markFailedIfCurrent(@Param("id") long id, @Param("publicationSeq") long publicationSeq,
            @Param("failureReason") String failureReason, @Param("expectedAttempt") int expectedAttempt,
            @Param("owner") String owner, @Param("now") Date now);

    List<ConversationEventDisplayDO> listClaimablePage(@Param("now") Date now,
            @Param("queueClass") String queueClass, @Param("afterTurnId") long afterTurnId,
            @Param("afterId") long afterId, @Param("limit") int limit);

    /** Idempotent backfill insert driven by the first raw slice of a logical event. */
    int insertFromFirstRawChunk(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("dispatchAttempt") int dispatchAttempt, @Param("eventSeq") long eventSeq,
            @Param("projectionVersion") String projectionVersion,
            @Param("queueClass") String queueClass);

    /** Logical keys that exist in the raw table but have no display row yet. */
    List<ConversationEventDisplayDO> listMissingLogicalKeys(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("limit") int limit, @Param("afterEventSeq") long afterEventSeq,
            @Param("afterAttempt") int afterAttempt);

    /**
     * Claim only tasks of the given queue classes: realtime and history advance independently through
     * their own schedulers and budgets.
     *
     * <p>When {@code rotationBuckets > 0}, rotate by {@code MOD(turn_id + rotationOffset, buckets)} so
     * different turns/workspaces still get their turn under continuous new traffic; the history channel
     * passes 0 to keep index order and avoid sorting large sets.
     */
    List<Long> listClaimableIdsByClass(@Param("now") Date now,
            @Param("classes") List<String> classes, @Param("rotationBuckets") int rotationBuckets,
            @Param("rotationOffset") int rotationOffset, @Param("limit") int limit);

    /** When the user opens a turn, promote it from background backfill to bounded interactive priority. */
    int promoteTurn(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("fromClass") String fromClass, @Param("toClass") String toClass,
            @Param("now") Date now);

    int countByQueueClass(@Param("queueClass") String queueClass);

    int claim(@Param("id") long id, @Param("now") Date now,
            @Param("leaseUntil") Date leaseUntil, @Param("owner") String owner);

    int releaseLease(@Param("id") long id, @Param("owner") String owner);

    ConversationEventDisplayDO findById(@Param("id") long id);

    ConversationEventDisplayDO findByLogicalKey(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("dispatchAttempt") int dispatchAttempt, @Param("eventSeq") long eventSeq);

    Long selectMaxPublicationSeq(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId);

    int markReady(@Param("id") long id, @Param("publicationSeq") long publicationSeq,
            @Param("summary") String summary, @Param("contentLength") long contentLength,
            @Param("totalSegments") int totalSegments, @Param("truncated") boolean truncated,
            @Param("detailAvailable") boolean detailAvailable,
            @Param("projectionVersion") String projectionVersion, @Param("now") Date now);

    int markFailed(@Param("id") long id, @Param("publicationSeq") Long publicationSeq,
            @Param("failureReason") String failureReason, @Param("now") Date now);

    int scheduleRetry(@Param("id") long id, @Param("nextRetryAt") Date nextRetryAt,
            @Param("failureReason") String failureReason, @Param("now") Date now);

    int markSourceRemoved(@Param("id") long id);

    List<ConversationEventDisplayDO> listPublishedAfter(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("afterSeq") long afterSeq, @Param("limit") int limit);

    int countByStatus(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId,
            @Param("status") String status);

    Long maxPublishedSeq(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId);

    List<Long> listExpiredIds(@Param("cutoff") Date cutoff, @Param("limit") int limit);

    int deleteByIds(@Param("ids") List<Long> ids);

    /** Highest raw primary key seen so far; a turn whose raw primary key is above it has not been discovered by the background yet. */
    Long highWaterRawId();

    /**
     * Whether the turn still has raw events without a display row; returns the primary key of one such
     * row if any, otherwise null.
     *
     * <p>Anti-join on the unique key by tenant/conversation/turn only, with LIMIT 1, for the read path's
     * "discovery completeness" check: more precise than the global scan high-water mark — a realtime
     * turn's raw primary key is usually ahead of the background scan, and the global watermark would
     * misjudge it as undiscovered.
     */
    Long findMissingLogicalKey(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId);

    Long maxRawIdForTurn(@Param("tenantId") long tenantId,
            @Param("conversationId") long conversationId, @Param("turnId") long turnId);

    ConversationEventDisplayScanDO findScan(@Param("scanKey") String scanKey);

    int insertScanIfAbsent(@Param("scanKey") String scanKey, @Param("now") Date now);

    int advanceScan(@Param("scanKey") String scanKey, @Param("lastRawId") long lastRawId,
            @Param("highWaterRawId") long highWaterRawId, @Param("generation") long generation,
            @Param("quietUntil") Date quietUntil, @Param("now") Date now);
}
