package com.aliyun.autowonder.insights.participation;

/** Whether the force refresh was accepted, and the specific reason when it was not. */
public enum ParticipationRefreshResult {
    ACCEPTED,
    LOCK_CONTENTION,
    QUEUE_FULL
}
