package com.aliyun.autowonder.integration.event;

/**
 * Work item status change event. actorType distinguishes human transitions from agent transitions;
 * watcher notifications use it to decide whether to exclude the operator from the recipients
 * (the operator already knows what they changed).
 */
public record WorkitemStatusChangedEvent(String actorType, long tenantId, long workitemId, long toNodeId,
                                         long userId) {

    public static final String ACTOR_HUMAN = "HUMAN";
    public static final String ACTOR_AGENT = "AGENT";
    public static final String ACTOR_SYSTEM = "SYSTEM";

    public WorkitemStatusChangedEvent(long tenantId, long workitemId, long toNodeId, long userId) {
        this(ACTOR_HUMAN, tenantId, workitemId, toNodeId, userId);
    }

    public boolean isHumanActor() {
        return ACTOR_HUMAN.equals(actorType);
    }
}
