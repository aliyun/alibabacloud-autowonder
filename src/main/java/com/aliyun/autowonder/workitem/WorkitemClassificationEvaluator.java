package com.aliyun.autowonder.workitem;

import com.aliyun.autowonder.dispatch.DispatchDO;
import com.aliyun.autowonder.dispatch.DispatchStatus;

import java.util.List;
import java.util.Locale;

/**
 * Unified basis for work item dashboard classification (work item #55395 spec 3.1/3.2).
 *
 * <p>Classification inputs: node category + current assignment + dispatch facts + runtime state;
 * status names are display-only and never participate in the decision.
 * Priority is top-down, first match wins: CANCELED (hidden by default) &gt; DONE &gt; Pending decision &gt; In progress &gt; New.
 * The "Human action" badge uses the same condition as the "Pending decision" column ({@link #CATEGORY_PENDING_DECISION}).
 *
 * <p>This class is the only server-side classification implementation; the kanbanCategoryExpr SQL
 * expression in WorkitemDao.xml must keep the same semantics as this class.
 */
public final class WorkitemClassificationEvaluator {

    /** Canceled: hidden by default, visible only when explicitly filtering by "Canceled". */
    public static final String CATEGORY_CANCELED = "CANCELED";
    /** Done: node category DONE. */
    public static final String CATEGORY_DONE = "DONE";
    /** Pending decision: not finished and a dispatch has started, awaiting a human answer, handed to a person, or no active dispatch under an external owner. */
    public static final String CATEGORY_PENDING_DECISION = "PENDING_DECISION";
    /** In progress: an active dispatch exists, or node category IN_PROGRESS. */
    public static final String CATEGORY_IN_PROGRESS = "IN_PROGRESS";
    /** New: everything else (node category INIT or an unrecognized category). */
    public static final String CATEGORY_NEW = "NEW";

    /** Initial node category. */
    public static final String NODE_CATEGORY_INIT = "INIT";
    /** In-progress node category. */
    public static final String NODE_CATEGORY_IN_PROGRESS = "IN_PROGRESS";

    private WorkitemClassificationEvaluator() {}

    /**
     * A dispatch has successfully started (actually delivered to the executor at least once):
     * every status past the queuing/packaging phase. PENDING/PACKAGING alone do not count as started.
     */
    public static boolean dispatchStarted(String dispatchStatus) {
        return dispatchStatus != null
                && !DispatchStatus.PENDING.equals(dispatchStatus)
                && !DispatchStatus.PACKAGING.equals(dispatchStatus);
    }

    /** Currently active dispatch (successfully started and not terminal, including the paused family): queuing/packaging is not active. */
    public static boolean dispatchActive(String dispatchStatus) {
        return dispatchStarted(dispatchStatus) && !DispatchStatus.isTerminal(dispatchStatus);
    }

    /** Finished (reused by consumers such as statistics/cleanup): node category DONE or CANCELED. */
    public static boolean isFinishedCategory(String nodeCategory) {
        String category = normalize(nodeCategory);
        return CATEGORY_DONE.equals(category) || CATEGORY_CANCELED.equals(category);
    }

    /** In flight (not finished): node category INIT or IN_PROGRESS. */
    public static boolean isInFlightCategory(String nodeCategory) {
        String category = normalize(nodeCategory);
        return NODE_CATEGORY_INIT.equals(category) || NODE_CATEGORY_IN_PROGRESS.equals(category);
    }

    /** Node is in the initial category: the trigger condition for start-delivery auto-advance (spec 3.3). */
    public static boolean isInitCategory(String nodeCategory) {
        return NODE_CATEGORY_INIT.equals(normalize(nodeCategory));
    }

    /**
     * Unified classification. {@code dispatches} is the full dispatch history of the work item
     * (may be null, treated as never dispatched).
     * Human requests and human assignments take precedence over historical active records;
     * an external owner waits for a human to claim it only when there is no active dispatch.
     */
    public static String classify(String nodeCategory, String assigneeType, Long assigneeRef,
                                  List<DispatchDO> dispatches) {
        return classify(nodeCategory, assigneeType, assigneeRef, dispatches, false);
    }

    public static String classify(String nodeCategory, String assigneeType, Long assigneeRef,
                                  List<DispatchDO> dispatches, boolean pendingHumanRequest) {
        boolean started = false;
        boolean active = false;
        if (dispatches != null) {
            for (DispatchDO d : dispatches) {
                if (d == null) {
                    continue;
                }
                started |= dispatchStarted(d.getStatus());
                active |= dispatchActive(d.getStatus());
            }
        }
        boolean decisionAssignee = pendingHumanRequest || isHumanAssignee(assigneeType, assigneeRef)
                || ("EXTERNAL".equals(assigneeType) && !active);
        return classify(nodeCategory, decisionAssignee, started, active);
    }

    /** The current owner is a person: assignment type HUMAN with a non-null assignee. */
    public static boolean isHumanAssignee(String assigneeType, Long assigneeRef) {
        return "HUMAN".equals(assigneeType) && assigneeRef != null;
    }

    /**
     * Boolean-input form of the unified classification, convenient for unit tests and SQL semantic comparison.
     *
     * @param nodeCategory     current status node category (INIT/IN_PROGRESS/DONE/CANCELED, case-insensitive)
     * @param decisionAssignee awaiting a human answer, assigned to a person, or no active dispatch under an external owner
     * @param dispatchStarted  a dispatch has successfully started in the past
     * @param activeDispatch   an active dispatch currently exists
     */
    public static String classify(String nodeCategory, boolean decisionAssignee,
                                  boolean dispatchStarted, boolean activeDispatch) {
        String category = normalize(nodeCategory);
        if (CATEGORY_CANCELED.equals(category)) {
            return CATEGORY_CANCELED;
        }
        if (CATEGORY_DONE.equals(category)) {
            return CATEGORY_DONE;
        }
        // Work items handed to a person are not kept "In progress" by historical PAUSED-like records.
        if (isInFlightCategory(category) && decisionAssignee && dispatchStarted) {
            return CATEGORY_PENDING_DECISION;
        }
        if (activeDispatch) {
            return CATEGORY_IN_PROGRESS;
        }
        if (NODE_CATEGORY_IN_PROGRESS.equals(category)) {
            return CATEGORY_IN_PROGRESS;
        }
        return CATEGORY_NEW;
    }

    private static String normalize(String nodeCategory) {
        return nodeCategory == null ? "" : nodeCategory.trim().toUpperCase(Locale.ROOT);
    }
}
