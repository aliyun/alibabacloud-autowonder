package com.aliyun.autowonder.insights;

import com.aliyun.autowonder.common.error.KeyedIllegalArgumentException;
import com.aliyun.autowonder.common.result.PageResult;
import com.aliyun.autowonder.insights.dto.CreatedWorkitemVO;
import com.aliyun.autowonder.insights.dto.DeliveryOverviewVO;
import com.aliyun.autowonder.insights.dto.PendingWorkitemVO;
import lombok.Getter;
import lombok.Setter;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Delivery overview: new work items within the range (with daily trend and paged details) and delivery throughput
 * (with period-over-period change), plus the current user's pending work items.
 * <p>
 * The created scope shares the same SQL fragment with the trend and the detail list: work items created within
 * [start, end), including newly created canceled work items, so the detail list row count always equals the
 * "New work items" stat card value.
 * <p>
 * The completion scope matches {@code RequirementDeliveryService}: work items currently at a DONE-category status node,
 * completion time = the timestamp of the latest status event entering a DONE-category node (after reopen and
 * re-completion, take the latest; deduplicated by workitem). Historical completion times are never inferred from the
 * current status; cancellations do not count. The previous period is the immediately adjacent equal-length range;
 * when the previous period is 0 there is no comparable base.
 * Daily buckets and date boundaries are computed in Asia/Shanghai calendar days.
 */
@Service
public class DeliveryOverviewService {

    /** Pending reason: awaiting decision (the work item is in the pending-decision category). */
    public static final String REASON_AWAITING_DECISION = "AWAITING_DECISION";
    /** Pending reason: awaiting action (handling has not started yet). */
    public static final String REASON_AWAITING_HANDLING = "AWAITING_HANDLING";
    /** Pending reason: in progress. */
    public static final String REASON_IN_PROGRESS = "IN_PROGRESS";

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final int MAX_RANGE_DAYS = 366;
    private static final int DEFAULT_PAGE_SIZE = 20;
    private static final int MAX_PAGE_SIZE = 200;

    private final DeliveryOverviewDao dao;

    public DeliveryOverviewService(DeliveryOverviewDao dao) {
        this.dao = dao;
    }

    /** Fetch rows for work items created within the range; names align with the mapping's resultType. */
    @Getter
    @Setter
    public static class CreatedWorkitem {
        private long id;
        private Date createdAt;
    }

    /** Fetch rows for work items completed within the range, one row per work item; the time comes from the latest event entering DONE. */
    @Getter
    @Setter
    public static class DeliveredWorkitem {
        private long id;
        private Date deliveredAt;
    }

    /** Fetch rows for the new-work-item details within the range; names align with the mapping's resultType. */
    @Getter
    @Setter
    public static class CreatedWorkitemRow {
        private long id;
        private String title;
        private String statusName;
        private String statusLabelKey;
        private String statusCategory;
        private int priority;
        private Date createdAt;
    }

    /** Fetch rows for the current user's pending work items; names align with the mapping's resultType. */
    @Getter
    @Setter
    public static class PendingWorkitemRow {
        private long id;
        private String title;
        private String statusName;
        private String statusLabelKey;
        private String statusCategory;
        private int priority;
        private Date gmtModified;
    }

    public DeliveryOverviewVO overview(long tenantId, LocalDate start, LocalDate end) {
        LocalDate today = LocalDate.now(ZONE);
        int daysInRange = validateRange(start, end, today);
        long spanDays = daysInRange - 1L;
        LocalDate previousEnd = start.minusDays(1);
        LocalDate previousStart = previousEnd.minusDays(spanDays);

        List<CreatedWorkitem> createdRows = dao.listCreatedWorkitems(
                tenantId, atStart(start), atStart(end.plusDays(1)));
        List<DeliveredWorkitem> deliveredRows = dao.listDeliveredWorkitems(
                tenantId, atStart(start), atStart(end.plusDays(1)));
        long previousCount = dao.countDeliveredWorkitems(
                tenantId, atStart(previousStart), atStart(start));

        DeliveryOverviewVO vo = new DeliveryOverviewVO();
        vo.setStartDate(start.toString());
        vo.setEndDate(end.toString());
        vo.setTimezone(ZONE.getId());
        vo.setDataThrough(today.toString());
        vo.setDaysInRange(daysInRange);
        vo.setCreated(buildCreated(start, daysInRange, createdRows));
        vo.setDelivered(buildDelivered(start, daysInRange, deliveredRows, previousStart, previousEnd, previousCount));
        return vo;
    }

    /** Paged details of work items created within the range; same range scope as the created trend (including range validation), ordered by creation time descending. */
    public PageResult<CreatedWorkitemVO> created(long tenantId, LocalDate start, LocalDate end,
                                                 Integer page, Integer size) {
        validateRange(start, end, LocalDate.now(ZONE));
        int pageNum = normalizePageNum(page);
        int pageSize = normalizePageSize(size);
        Date from = atStart(start);
        Date to = atStart(end.plusDays(1));
        long total = dao.countCreatedWorkitems(tenantId, from, to);
        List<CreatedWorkitemRow> rows = dao.listCreatedWorkitemsPage(
                tenantId, from, to, pageOffset(pageNum, pageSize), pageSize);
        List<CreatedWorkitemVO> items = new ArrayList<>(rows.size());
        for (CreatedWorkitemRow row : rows) {
            items.add(toCreatedWorkitem(row));
        }
        return new PageResult<>(items, total, pageNum, pageSize);
    }

    public PageResult<PendingWorkitemVO> pending(long tenantId, long userId, Integer page, Integer size) {
        int pageNum = normalizePageNum(page);
        int pageSize = normalizePageSize(size);
        long total = dao.countPendingWorkitems(tenantId, userId);
        List<PendingWorkitemRow> rows = dao.listPendingWorkitems(
                tenantId, userId, pageOffset(pageNum, pageSize), pageSize);
        List<PendingWorkitemVO> items = new ArrayList<>(rows.size());
        for (PendingWorkitemRow row : rows) {
            items.add(toPendingWorkitem(row));
        }
        return new PageResult<>(items, total, pageNum, pageSize);
    }

    /** Range validation: rejects null, reversed order, dates after today, and spans over the limit; returns the number of days in the range, inclusive of both ends. */
    private static int validateRange(LocalDate start, LocalDate end, LocalDate today) {
        if (start == null || end == null || start.isAfter(end) || end.isAfter(today)
                || ChronoUnit.DAYS.between(start, end) > MAX_RANGE_DAYS) {
            throw new KeyedIllegalArgumentException("insights.invalid_date_range", null,
                    "Invalid delivery overview range: " + start + ".." + end + " (today=" + today + ")");
        }
        return (int) ChronoUnit.DAYS.between(start, end) + 1;
    }

    private static int normalizePageNum(Integer page) {
        return page == null || page < 1 ? 1 : page;
    }

    private static int normalizePageSize(Integer size) {
        return size == null || size < 1 ? DEFAULT_PAGE_SIZE : Math.min(size, MAX_PAGE_SIZE);
    }

    /** With very large page numbers the offset exceeds the int range; compute with long to avoid overflowing to a negative value and causing SQL errors. */
    private static long pageOffset(int pageNum, int pageSize) {
        return (long) (pageNum - 1) * pageSize;
    }

    /** Day-by-day skeleton within the range plus zero filling; the trend scope is fixed to Asia/Shanghai calendar days. */
    private static DeliveryOverviewVO.Created buildCreated(LocalDate start, int daysInRange,
                                                           List<CreatedWorkitem> rows) {
        Map<LocalDate, Long> counts = new HashMap<>();
        for (CreatedWorkitem row : rows) {
            LocalDate date = row.getCreatedAt().toInstant().atZone(ZONE).toLocalDate();
            counts.merge(date, 1L, Long::sum);
        }
        DeliveryOverviewVO.Created created = new DeliveryOverviewVO.Created();
        created.setCount(rows.size());
        created.setDaily(buildDaily(start, daysInRange, counts));
        return created;
    }

    private static List<DeliveryOverviewVO.DailyCount> buildDaily(LocalDate start, int daysInRange,
                                                                 Map<LocalDate, Long> counts) {
        List<DeliveryOverviewVO.DailyCount> daily = new ArrayList<>(daysInRange);
        for (int i = 0; i < daysInRange; i++) {
            LocalDate date = start.plusDays(i);
            DeliveryOverviewVO.DailyCount bucket = new DeliveryOverviewVO.DailyCount();
            bucket.setDate(date.toString());
            bucket.setCount(counts.getOrDefault(date, 0L));
            daily.add(bucket);
        }
        return daily;
    }

    private static DeliveryOverviewVO.Delivered buildDelivered(LocalDate start, int daysInRange,
                                                               List<DeliveredWorkitem> rows,
                                                               LocalDate previousStart, LocalDate previousEnd,
                                                               long previousCount) {
        Map<LocalDate, Long> counts = new HashMap<>();
        for (DeliveredWorkitem row : rows) {
            LocalDate date = row.getDeliveredAt().toInstant().atZone(ZONE).toLocalDate();
            counts.merge(date, 1L, Long::sum);
        }
        long count = rows.size();
        DeliveryOverviewVO.Delivered delivered = new DeliveryOverviewVO.Delivered();
        delivered.setCount(count);
        delivered.setDaily(buildDaily(start, daysInRange, counts));
        delivered.setDailyAverage(Math.round(count * 10.0 / daysInRange) / 10.0);
        DeliveryOverviewVO.Period period = new DeliveryOverviewVO.Period();
        period.setStartDate(previousStart.toString());
        period.setEndDate(previousEnd.toString());
        period.setCount(previousCount);
        delivered.setPrevious(period);
        delivered.setChangePercent(changePercent(count, previousCount));
        return delivered;
    }

    private static CreatedWorkitemVO toCreatedWorkitem(CreatedWorkitemRow row) {
        CreatedWorkitemVO vo = new CreatedWorkitemVO();
        vo.setId(row.getId());
        vo.setTitle(row.getTitle());
        vo.setStatusName(row.getStatusName());
        vo.setStatusLabelKey(row.getStatusLabelKey());
        vo.setStatusCategory(row.getStatusCategory());
        vo.setPriority(row.getPriority());
        vo.setCreatedAt(row.getCreatedAt().toInstant().toString());
        return vo;
    }

    private static PendingWorkitemVO toPendingWorkitem(PendingWorkitemRow row) {
        PendingWorkitemVO vo = new PendingWorkitemVO();
        vo.setId(row.getId());
        vo.setTitle(row.getTitle());
        vo.setStatusName(row.getStatusName());
        vo.setStatusLabelKey(row.getStatusLabelKey());
        vo.setStatusCategory(row.getStatusCategory());
        vo.setPriority(row.getPriority());
        vo.setReason(reason(row.getStatusCategory()));
        vo.setGmtModified(row.getGmtModified().toInstant().toString());
        return vo;
    }

    /** The pending reason is derived from the unified dashboard categories, keeping the same scope as the pending filter. */
    private static String reason(String statusCategory) {
        if ("PENDING_DECISION".equals(statusCategory)) {
            return REASON_AWAITING_DECISION;
        }
        if ("NEW".equals(statusCategory)) {
            return REASON_AWAITING_HANDLING;
        }
        return REASON_IN_PROGRESS;
    }

    /** When the previous period is 0 there is no comparable base; return null and let the UI show "No comparable base" instead of fabricating a growth rate. */
    private static Double changePercent(long currentCount, long previousCount) {
        if (previousCount <= 0) {
            return null;
        }
        return Math.round((currentCount - previousCount) * 1000.0 / previousCount) / 10.0;
    }

    private static Date atStart(LocalDate date) {
        return Date.from(date.atStartOfDay(ZONE).toInstant());
    }
}
