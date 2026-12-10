package com.aliyun.autowonder.conversation;

import lombok.Data;

import java.util.Date;

/** One logical provider event prepared for bounded display. Raw slices stay in the event table. */
@Data
public class ConversationEventDisplayDO {
    public static final String STATUS_PREPARING = "PREPARING";
    public static final String STATUS_READY = "READY";
    public static final String STATUS_FAILED = "FAILED";

    /** Realtime new events: the currently active turn takes priority and does not compete with the history backlog for scheduling. */
    public static final String CLASS_REALTIME = "REALTIME";
    /** The turn the user is reading: bounded interactive priority, above background backfill. */
    public static final String CLASS_INTERACTIVE = "INTERACTIVE";
    /** Background batch backfill: lowest priority, advances only within its own budget. */
    public static final String CLASS_HISTORY = "HISTORY";

    private Long id;
    private Long tenantId;
    private Long conversationId;
    private Long turnId;
    private Integer dispatchAttempt;
    private Long eventSeq;
    private String eventType;
    private String status;
    private String queueClass;
    private String projectionVersion;
    private Long publicationSeq;
    private String summary;
    private Long contentLength;
    private Integer totalSegments;
    private Integer truncated;
    private Integer detailAvailable;
    private Integer attemptCount;
    private Date nextRetryAt;
    private String leaseOwner;
    private Date leaseUntil;
    private String failureReason;
    private Integer sourceRemoved;
    private Date gmtCreate;
    private Date gmtModified;
}
