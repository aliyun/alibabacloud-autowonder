package com.aliyun.autowonder.insights.dto;

import lombok.Getter;
import lombok.Setter;

import java.math.BigDecimal;
import java.util.List;

@Getter
@Setter
public class InsightMetricsVO {
    private CostMetrics cost;
    private EfficiencyMetrics efficiency;
    private StabilityMetrics stability;
    private SecurityMetrics security;

    @Getter
    @Setter
    public static class CostMetrics {
        private long totalTokens;
        private long avgTokensPerTask;
        private long dailyAvg;
        private List<Integer> trend;
        private BigDecimal totalCredits;
        private BigDecimal avgCreditsPerTask;
        private BigDecimal dailyAvgCredits;
        private List<BigDecimal> creditsTrend;
        /** Per-agent credits details (dispatch + all conversations); legacy frontends ignore this field. */
        private List<WorkerCost> byWorker;
        /** Credits composition by source (fixed five categories, zero values filtered out); legacy frontends ignore this field. */
        private List<CreditSource> bySource;
    }

    @Getter
    @Setter
    public static class WorkerCost {
        private Long agentId;
        private String agentName;
        private BigDecimal credits;
        /** The portion of credits coming from conversations. */
        private BigDecimal conversationCredits;
    }

    @Getter
    @Setter
    public static class CreditSource {
        /** DISPATCH / WORKITEM_CLARIFICATION / PLATFORM_ASSISTANT / IM / OTHER_CONVERSATION */
        private String source;
        private BigDecimal credits;
    }

    @Getter
    @Setter
    public static class EfficiencyMetrics {
        private double completionRate;
        private int totalTasks;
        private int completedTasks;
        private int avgDurationMinutes;
        private List<Integer> trend;
    }

    @Getter
    @Setter
    public static class StabilityMetrics {
        private double successRate;
        private int retryCount;
        private int blockedCount;
        private List<Integer> trend;
    }

    @Getter
    @Setter
    public static class SecurityMetrics {
        private int highRiskOps;
        private double complianceRate;
        private int auditBlocks;
        private List<Integer> trend;
    }
}
