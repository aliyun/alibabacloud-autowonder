package com.aliyun.autowonder.spacedashboard;

import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;
import java.util.List;

/**
 * Workspace-level dashboard response body. The three sections share one request; every metric is
 * aggregated only over the workspaces the caller may measure.
 */
@Getter
@Setter
public class SpaceDashboardVO {

    /** Whether the current caller is a platform admin; the frontend shows the "platform-wide" scope note accordingly. */
    private boolean platformAdmin;
    /** Number of workspaces in the statistics scope (= length of {@link #workspaces}). */
    private int workspaceCount;
    private List<WorkspaceItem> workspaces;
    private Agents agents;
    private Delivery delivery;
    private Cost cost;

    public record WorkspaceItem(long id, String name) {
    }

    public record Window(String start, String end) {
    }

    public record DeliveryWindow(String start, String end, List<String> workTypes) {
    }

    /** Completed-workitem ranking item: the value is the completion count within the window. */
    public record CompletedRankItem(long workspaceId, String workspaceName, long value) {
    }

    /** Credits ranking item: the value is the usage within the window, kept at 4-decimal precision. */
    public record CreditsRankItem(long workspaceId, String workspaceName, BigDecimal value) {
    }

    @Getter
    @Setter
    public static class Agents {
        private int workspaceCount;
        /** Standard digital workers (kind = STANDARD), all statuses included, platform built-in workers excluded. */
        private long agentCount;
        /** People among active members, deduplicated across workspaces. */
        private long humanCount;
        /** Squads that are not disbanded. */
        private long squadCount;
    }

    @Getter
    @Setter
    public static class Delivery {
        private DeliveryWindow window;
        /** Workitems created within the window (including canceled and completed). */
        private long workitemCount;
        /** Workitems completed within the window (latest entry into a DONE node). */
        private long completedCount;
        /** Workitems created within the window and currently not finished. */
        private long inProgressCount;
        private List<CompletedRankItem> topCompleted;
        /** Total number of workspaces tied for the most; {@code topCompleted} returns at most 10. */
        private int topCompletedTotal;
        private List<CompletedRankItem> bottomCompleted;
        /** Total number of workspaces tied for the fewest; includes workspaces with 0 completions in the window. */
        private int bottomCompletedTotal;
    }

    @Getter
    @Setter
    public static class Cost {
        private Window window;
        /** All AI usage within the window (dispatch execution + conversations); NULL counts as 0. */
        private BigDecimal totalCredits;
        /** Total usage / number of natural days in the window. */
        private BigDecimal dailyAverage;
        /** Completed workitems of all types within the delivery window, i.e. the denominator of credits per workitem (independent of the delivery section's type filter). */
        private long completedWorkitemCount;
        /** Total usage / {@link #completedWorkitemCount}; null when the denominator is 0. */
        private BigDecimal perCompletedWorkitem;
        private List<CreditsRankItem> topCredits;
        private int topCreditsTotal;
        private List<CreditsRankItem> bottomCredits;
        private int bottomCreditsTotal;
    }
}
