package com.aliyun.autowonder.workitem.dto;

import lombok.Getter;
import lombok.Setter;
import java.util.Date;
import java.util.List;

@Getter
@Setter
public class WorkitemVO {
    private Long id;
    private String workType;
    private String title;
    /** Latest dispatch state, independent of the business status and kanban column. */
    private String executionStatus;
    private String contentMd;
    private Long templateId;
    private Long statusNodeId;
    private String statusName;
    /** Display key of system-seeded status nodes; null for user-created/renamed nodes, which the frontend shows via the raw statusName. */
    private String statusLabelKey;
    /**
     * Server-computed unified kanban classification (WorkitemClassificationEvaluator):
     * NEW / IN_PROGRESS / PENDING_DECISION / DONE / CANCELED. CANCELED items are hidden from the
     * board and only visible via the explicit filter. The status name is display-only.
     */
    private String statusCategory;
    /**
     * Out-of-template transition hint (spec 3.3): when the transition succeeds but is outside the
     * template's recommended transitions, returns "This transition is outside the template recommendations."
     * and the page shows the hint accordingly; null for normal transitions.
     */
    private String transitionWarning;
    private String transitionWarningCode;
    private Long sdlcId;
    private String sdlcName;
    private String assigneeType;
    private Long assigneeRef;
    private String assigneeName;
    private String assigneeDisplayName;
    /**
     * Workbench round timing start: for an agent, the start time of its current dispatch round; for a
     * human, the most recent assignment time to that human. Backfilled in bulk only by the work item
     * list's "workbench extended query"; null in normal lists, and callers must not substitute other times when missing.
     */
    private Date roundStartedAt;
    /** End time of the agent's current dispatch round; null while still executing, not yet started, or waiting on a human. */
    private Date roundEndedAt;
    /** Display name of the agent's squad; null when there is no reliable squad association. Always null for humans. */
    private String assigneeSquadName;
    private Long creatorId;
    private String creatorName;
    private String creatorDisplayName;
    private Integer priority;
    private Integer version;
    private Date gmtCreate;
    private Date gmtModified;
    /** Soft-deletion time; only populated in recycle-bin listings. */
    private Date deletedAt;
    /** Delivery health: "OK" or "STUCK" (in-progress workitem whose latest dispatch failed or stalled). */
    private String health;
    /** Human-readable reason when health is STUCK; null otherwise. */
    private String healthReason;
    /** Present only for a server-evaluated stalled execution. */
    private Long healthStalledMinutes;
    /**
     * True when the workitem is waiting for a human decision: in-flight (INIT/IN_PROGRESS), assigned
     * to a human, a dispatch has actually started before, and none is currently active. Identical to
     * the Pending decision kanban column and the Human action tag condition (statusCategory = PENDING_DECISION).
     */
    private Boolean pendingDecision;
    /** Workitem source for deletion eligibility: "NATIVE" or "EXTERNAL". */
    private String sourceType;
    /** Preferred external provider for list/card presentation, for example AONE. */
    private String sourceProvider;
    /** Preferred external workitem URL for list/card presentation. */
    private String sourceUrl;
    /**
     * Same-title warnings after a successful MCP create/edit; present only when populated by the
     * caller (MCP tool); Web endpoints keep their original response fields unchanged.
     */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private List<com.aliyun.autowonder.workitem.duplicate.DuplicateMatchVO> duplicateWarnings;
    /** Returned in the same batch as duplicateWarnings: total same-title hits (may exceed the returned count). */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private Long duplicateWarningTotal;
    /** True when same-title candidates exceed the server scan limit; callers must not claim the results are complete. */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private Boolean duplicateWarningTruncated;
    /** Whether the current workitem can be deleted by a human user. */
    private Boolean deletable;
    /** Human-readable reason when deletable is false. */
    private String deletableReason;
    /** Server-owned backlink when an agent created this item from a Run. */
    private WorkitemOriginVO origin;
    /** External business collaboration snapshot; null for native workitems. */
    private ExternalCollaborationVO externalCollaboration;
    /** Source-side creator for imported workitems; the local creatorId remains the import operator. */
    private ExternalPrincipalVO sourceCreator;
    /** Planned agent delivery start time; null means immediate or already started. */
    private Date scheduledStartAt;
    /** Actual time the planned scheduled start fired; null when never triggered. */
    private Date scheduledStartTriggeredAt;
    /**
     * Derived scheduled-workitem phase: PENDING (pending trigger), READY (ready), RUNNING (running) or DONE (done).
     * Null for workitems that were never scheduled. See WorkitemScheduledPhase.
     */
    private String scheduledPhase;
    /** Workitem tags; empty list when unset. */
    private List<String> tags;
    /** Whether the current user watches this workitem's progress. */
    private Boolean watched;
    /**
     * Time of the current user's most recent successful comment on this work item (work item #55705,
     * "commented by me" participation scope); backfilled only when the list is queried with
     * mineScope=COMMENTED, null for other scopes.
     */
    private Date myLastCommentAt;
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private ExternalPrincipalVO assigneeNameFallback;
}
