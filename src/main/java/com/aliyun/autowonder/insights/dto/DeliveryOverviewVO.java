package com.aliyun.autowonder.insights.dto;

import lombok.Getter;
import lombok.Setter;

import java.util.List;

/**
 * Delivery overview recent statistics: new work items (with daily trend) and delivery throughput (with period-over-period change).
 * The completion scope matches {@code RequirementDeliveryService}: currently at a DONE-category status node,
 * completion time is the latest status event entering a DONE-category node, deduplicated by workitem; cancellations do not count.
 */
@Getter
@Setter
public class DeliveryOverviewVO {
    private String startDate;
    private String endDate;
    private String timezone;
    /** Data-through date of the statistics (today in Asia/Shanghai); never later than endDate. */
    private String dataThrough;
    /** Number of days in the range (inclusive of both ends), used for daily-average calculation and UI annotation. */
    private int daysInRange;
    private Created created;
    private Delivered delivered;

    @Getter
    @Setter
    public static class Created {
        private long count;
        /** Daily creation counts within the range (Asia/Shanghai calendar days); dates without data are zero-filled. */
        private List<DailyCount> daily;
    }

    @Getter
    @Setter
    public static class DailyCount {
        private String date;
        private long count;
    }

    @Getter
    @Setter
    public static class Delivered {
        private long count;
        /** Daily completion counts within the range (Asia/Shanghai calendar days); dates without data are zero-filled. */
        private List<DailyCount> daily;
        /** Completion count / days in range, one decimal place. */
        private Double dailyAverage;
        /** The immediately preceding equal-length period. */
        private Period previous;
        /** (current - previous) / previous × 100, one decimal place; when the previous period is 0 there is no comparable base, returns null. */
        private Double changePercent;
    }

    @Getter
    @Setter
    public static class Period {
        private String startDate;
        private String endDate;
        private long count;
    }
}
