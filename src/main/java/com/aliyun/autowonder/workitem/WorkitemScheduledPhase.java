package com.aliyun.autowonder.workitem;

import java.util.Set;

/**
 * List filter scopes and derived phase values for scheduled work items.
 *
 * Phases are derived entirely from persisted fields, with no new storage: pending trigger checks
 * whether scheduled_start_at is still in the future, running checks whether the latest dispatch is
 * non-terminal, done checks the status node, and everything else is ready.
 */
public final class WorkitemScheduledPhase {

    /** Filter value: return all scheduled work items, both pending trigger and triggered. */
    public static final String ALL = "ALL";
    /** Filter value / phase: scheduled but not yet due. */
    public static final String PENDING = "PENDING";
    /** Filter value: triggered (including running and done). */
    public static final String TRIGGERED = "TRIGGERED";

    /** Phase: triggered but the agent has not started yet, i.e. no dispatch in progress. */
    public static final String READY = "READY";
    /** Phase: the latest dispatch is still non-terminal. */
    public static final String RUNNING = "RUNNING";
    /** Phase: the work item has transitioned to a completed status node. */
    public static final String DONE = "DONE";

    private static final Set<String> FILTERS = Set.of(ALL, PENDING, TRIGGERED);

    /** Filter-value whitelist validation; invalid values are treated as no filtering. */
    public static boolean isFilter(String value) {
        return value != null && FILTERS.contains(value);
    }

    private WorkitemScheduledPhase() {}
}
