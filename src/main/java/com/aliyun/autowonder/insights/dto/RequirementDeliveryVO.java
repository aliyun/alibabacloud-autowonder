package com.aliyun.autowonder.insights.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/**
 * Requirement delivery throughput, delivery duration and weekly target completion ratio. See {@code RequirementDeliveryService} for the statistics scope.
 * <p>
 * The "Requirements delivered" tab in Insights has been taken offline (work item #56970); the response structure stays unchanged for compatibility with existing callers.
 */
@Deprecated
@Getter
@Setter
public class RequirementDeliveryVO {
    private String startDate;
    private String endDate;
    private String timezone;
    private String dataThrough;
    /** User-configured handling-duration target (hours); null when unset — no default target is prefilled. */
    private Long targetHours;
    private Summary summary;
    private List<Week> weeks;
    private List<Sample> samples;

    @Getter
    @Setter
    public static class DurationStats {
        private Long averageDurationSeconds;
        private Long medianDurationSeconds;
        private int validSampleCount;
        private int missingSampleCount;
        /** Number of samples meeting the target; null when no target is configured. */
        private Integer metTargetCount;
        /** Samples meeting the target / samples with determinable duration × 100, one decimal place; null when no target is configured or there are no valid samples. */
        private Double goalRatio;
    }

    @Getter
    @Setter
    public static class Summary extends DurationStats {
        /** Number of distinct requirements delivered within the range (deduplicated by workitem). */
        private long deliveredCount;
        /** The immediately preceding equal-length period. */
        private Period previous;
        /** (current - previous) / previous × 100; a previous period of 0 means no comparable base, returns null. */
        private Double changePercent;
    }

    @Getter
    @Setter
    public static class Period {
        private String startDate;
        private String endDate;
        private long deliveredCount;
    }

    @Getter
    @Setter
    public static class Week extends DurationStats {
        /** Full ISO week range (Monday-based). */
        private String weekStart;
        private String weekEnd;
        /** The actually covered range of this week within the selected time range; partial is true when it differs from the full week. */
        private String coveredFrom;
        private String coveredTo;
        private boolean partial;
        private long deliveredCount;
    }

    @Getter
    @Setter
    public static class Sample {
        private long workitemId;
        private String title;
        private String deliveredAt;
        private String deliveryStartedAt;
        private Long durationSeconds;
        /** Null when no target is configured or the duration is missing; undeterminable samples are not counted as missing the target. */
        private Boolean metTarget;
        /** Reason for missing duration: MISSING_DELIVERY_START / INVALID_TIMELINE; null for valid samples. */
        private String missingReason;
    }
}
