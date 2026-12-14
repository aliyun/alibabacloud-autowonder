package com.aliyun.autowonder.spacedashboard;

import com.aliyun.autowonder.access.SystemAdminService;
import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.common.error.ErrorCode;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Workspace-level dashboard: aggregates digital workers, work item delivery and cost across the
 * workspaces the caller may measure ({@link #resolveScope}).
 * <p>
 * Permission has a single decision point: platform admins see all platform workspaces that are
 * neither disabled nor deleted; other callers only see workspaces they own or hold the ADMIN role
 * in. An empty scope yields 403 {@code NO_PERMISSION}. The frontend never sends a workspace list.
 * <p>
 * Workitems and in-progress counts are measured by creation time, while completed counts use the
 * status-change time of the latest entry into a DONE node. The three bases differ and must not be
 * added up. The denominator of credits per completed workitem is fixed to the completed count of
 * all types within the delivery window, independent of the delivery section's type filter.
 * Date boundaries and window lengths use Asia/Shanghai natural days, half-open
 * [start 00:00, end+1 00:00).
 */
@Service
public class SpaceDashboardService {

    static final List<String> ALL_WORK_TYPES = List.of("REQ", "BUG", "TASK");
    /** Window is at most 181 natural days (last 180 days + today, matching the insights page RangePicker). */
    static final int MAX_WINDOW_DAYS = 181;

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");

    private final SpaceDashboardDao dao;
    private final SystemAdminService systemAdminService;

    public SpaceDashboardService(SpaceDashboardDao dao, SystemAdminService systemAdminService) {
        this.dao = dao;
        this.systemAdminService = systemAdminService;
    }

    public SpaceDashboardVO overview(long userId, LocalDate deliveryStart, LocalDate deliveryEnd,
                                     String workTypes, LocalDate costStart, LocalDate costEnd) {
        requireWindow(deliveryStart, deliveryEnd);
        requireWindow(costStart, costEnd);
        List<String> typeFilter = normalizeWorkTypes(workTypes);

        boolean platformAdmin = systemAdminService.isSystemAdmin(userId);
        List<ScopedWorkspace> scope = resolveScope(userId, platformAdmin);
        List<Long> scopeIds = scope.stream().map(ScopedWorkspace::getId).toList();

        Date deliveryFrom = atStartOfDay(deliveryStart);
        Date deliveryTo = atStartOfDay(deliveryEnd.plusDays(1));
        Date costFrom = atStartOfDay(costStart);
        Date costTo = atStartOfDay(costEnd.plusDays(1));

        Map<Long, Long> agents = toCountMap(dao.countAgents(scopeIds));
        Map<Long, Long> squads = toCountMap(dao.countSquads(scopeIds));
        long humanCount = dao.countDistinctHumans(scopeIds);

        Map<Long, Long> created = toCountMap(dao.countCreatedWorkitems(scopeIds, deliveryFrom, deliveryTo, typeFilter));
        Map<Long, Long> completed = toCountMap(dao.countCompletedWorkitems(scopeIds, deliveryFrom, deliveryTo, typeFilter));
        Map<Long, Long> inProgress = toCountMap(
                dao.countInProgressWorkitems(scopeIds, deliveryFrom, deliveryTo, typeFilter));
        // The denominator of credits per completed workitem is the window's completed count WITHOUT a type filter; when all types are selected, reuse the same query result.
        Map<Long, Long> completedAllTypes = typeFilter.isEmpty()
                ? completed
                : toCountMap(dao.countCompletedWorkitems(scopeIds, deliveryFrom, deliveryTo, List.of()));
        Map<Long, BigDecimal> credits = toCreditsMap(dao.sumCredits(scopeIds, costFrom, costTo));

        SpaceDashboardVO vo = new SpaceDashboardVO();
        vo.setPlatformAdmin(platformAdmin);
        vo.setWorkspaceCount(scope.size());
        vo.setWorkspaces(scope.stream()
                .map(workspace -> new SpaceDashboardVO.WorkspaceItem(workspace.getId(), workspace.getName()))
                .toList());

        SpaceDashboardVO.Agents agentsVo = new SpaceDashboardVO.Agents();
        agentsVo.setWorkspaceCount(scope.size());
        agentsVo.setAgentCount(sumOverScope(scope, agents));
        agentsVo.setHumanCount(humanCount);
        agentsVo.setSquadCount(sumOverScope(scope, squads));
        vo.setAgents(agentsVo);

        SpaceDashboardVO.Delivery deliveryVo = new SpaceDashboardVO.Delivery();
        deliveryVo.setWindow(new SpaceDashboardVO.DeliveryWindow(
                deliveryStart.toString(), deliveryEnd.toString(),
                typeFilter.isEmpty() ? ALL_WORK_TYPES : typeFilter));
        deliveryVo.setWorkitemCount(sumOverScope(scope, created));
        deliveryVo.setCompletedCount(sumOverScope(scope, completed));
        deliveryVo.setInProgressCount(sumOverScope(scope, inProgress));
        CompletedRank topCompleted = completedRank(scope, completed, true);
        deliveryVo.setTopCompleted(topCompleted.items());
        deliveryVo.setTopCompletedTotal(topCompleted.total());
        CompletedRank bottomCompleted = completedRank(scope, completed, false);
        deliveryVo.setBottomCompleted(bottomCompleted.items());
        deliveryVo.setBottomCompletedTotal(bottomCompleted.total());
        vo.setDelivery(deliveryVo);

        BigDecimal totalCredits = sumCredits(scope, credits);
        SpaceDashboardVO.Cost costVo = new SpaceDashboardVO.Cost();
        costVo.setWindow(new SpaceDashboardVO.Window(costStart.toString(), costEnd.toString()));
        costVo.setTotalCredits(totalCredits);
        long windowDays = ChronoUnit.DAYS.between(costStart, costEnd) + 1;
        costVo.setDailyAverage(totalCredits.divide(BigDecimal.valueOf(windowDays), 4, RoundingMode.HALF_UP));
        long completedForCost = sumOverScope(scope, completedAllTypes);
        costVo.setCompletedWorkitemCount(completedForCost);
        costVo.setPerCompletedWorkitem(completedForCost > 0
                ? totalCredits.divide(BigDecimal.valueOf(completedForCost), 4, RoundingMode.HALF_UP)
                : null);
        CreditsRank topCredits = creditsRank(scope, credits, true);
        costVo.setTopCredits(topCredits.items());
        costVo.setTopCreditsTotal(topCredits.total());
        CreditsRank bottomCredits = creditsRank(scope, credits, false);
        costVo.setBottomCredits(bottomCredits.items());
        costVo.setBottomCreditsTotal(bottomCredits.total());
        vo.setCost(costVo);

        return vo;
    }

    /** The statistics scope is the single permission decision point: an empty set means the caller manages no workspaces. */
    private List<ScopedWorkspace> resolveScope(long userId, boolean platformAdmin) {
        List<ScopedWorkspace> scope = dao.listScopedWorkspaces(userId, platformAdmin);
        if (scope.isEmpty()) {
            throw new BizException(ErrorCode.NO_PERMISSION);
        }
        return scope;
    }

    private static void requireWindow(LocalDate start, LocalDate end) {
        if (start == null || end == null || start.isAfter(end)) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
        if (ChronoUnit.DAYS.between(start, end) + 1 > MAX_WINDOW_DAYS) {
            throw new BizException(ErrorCode.PARAM_INVALID);
        }
    }

    /** Empty/default = all types; unknown types are rejected outright to avoid silently widening the statistics scope. */
    private static List<String> normalizeWorkTypes(String raw) {
        if (raw == null || raw.isBlank()) {
            return List.of();
        }
        Set<String> normalized = new LinkedHashSet<>();
        for (String token : raw.split(",")) {
            String value = token.trim().toUpperCase(Locale.ROOT);
            if (value.isEmpty()) {
                continue;
            }
            if (!ALL_WORK_TYPES.contains(value)) {
                throw new BizException(ErrorCode.PARAM_INVALID);
            }
            normalized.add(value);
        }
        return List.copyOf(normalized);
    }

    private static Date atStartOfDay(LocalDate date) {
        return Date.from(date.atStartOfDay(ZONE).toInstant());
    }

    private static Map<Long, Long> toCountMap(List<WorkspaceCount> rows) {
        Map<Long, Long> result = new HashMap<>();
        for (WorkspaceCount row : rows) {
            result.merge(row.getWorkspaceId(), row.getTotal(), Long::sum);
        }
        return result;
    }

    private static Map<Long, BigDecimal> toCreditsMap(List<WorkspaceCredits> rows) {
        Map<Long, BigDecimal> result = new HashMap<>();
        for (WorkspaceCredits row : rows) {
            BigDecimal value = row.getCredits() == null ? BigDecimal.ZERO : row.getCredits();
            result.merge(row.getWorkspaceId(), value, BigDecimal::add);
        }
        return result;
    }

    /** Only accumulate workspaces within scope; extra rows in the aggregation (which should not occur) do not enter the totals. */
    private static long sumOverScope(List<ScopedWorkspace> scope, Map<Long, Long> values) {
        long sum = 0L;
        for (ScopedWorkspace workspace : scope) {
            sum += values.getOrDefault(workspace.getId(), 0L);
        }
        return sum;
    }

    private static BigDecimal sumCredits(List<ScopedWorkspace> scope, Map<Long, BigDecimal> credits) {
        BigDecimal sum = BigDecimal.ZERO;
        for (ScopedWorkspace workspace : scope) {
            BigDecimal value = credits.get(workspace.getId());
            if (value != null) {
                sum = sum.add(value);
            }
        }
        return sum.setScale(4, RoundingMode.HALF_UP);
    }

    /**
     * All ties are returned (the frontend shows only the first 10; the full list goes in the tooltip). Zero-filling is based on scope,
     * so workspaces with 0 completions in the window appear in the "fewest" ranking.
     */
    private static CompletedRank completedRank(List<ScopedWorkspace> scope, Map<Long, Long> completed, boolean max) {
        long target = max
                ? scope.stream().mapToLong(ws -> completed.getOrDefault(ws.getId(), 0L)).max().orElse(0L)
                : scope.stream().mapToLong(ws -> completed.getOrDefault(ws.getId(), 0L)).min().orElse(0L);
        List<SpaceDashboardVO.CompletedRankItem> items = new ArrayList<>();
        int tied = 0;
        for (ScopedWorkspace workspace : scope) {
            long value = completed.getOrDefault(workspace.getId(), 0L);
            if (value != target) {
                continue;
            }
            tied++;
            items.add(new SpaceDashboardVO.CompletedRankItem(workspace.getId(), workspace.getName(), value));
        }
        return new CompletedRank(items, tied);
    }

    /** Same as above, but taking max/min by Credits; workspaces with 0 usage also participate in the "fewest" ranking. */
    private static CreditsRank creditsRank(List<ScopedWorkspace> scope, Map<Long, BigDecimal> credits, boolean max) {
        // scope is guaranteed non-empty after resolveScope, so the first workspace can serve as the comparison baseline.
        BigDecimal target = credits.getOrDefault(scope.get(0).getId(), BigDecimal.ZERO);
        for (ScopedWorkspace workspace : scope) {
            BigDecimal value = credits.getOrDefault(workspace.getId(), BigDecimal.ZERO);
            if (max ? value.compareTo(target) > 0 : value.compareTo(target) < 0) {
                target = value;
            }
        }
        List<SpaceDashboardVO.CreditsRankItem> items = new ArrayList<>();
        int tied = 0;
        for (ScopedWorkspace workspace : scope) {
            BigDecimal value = credits.getOrDefault(workspace.getId(), BigDecimal.ZERO);
            if (value.compareTo(target) != 0) {
                continue;
            }
            tied++;
            items.add(new SpaceDashboardVO.CreditsRankItem(workspace.getId(), workspace.getName(), value));
        }
        return new CreditsRank(items, tied);
    }

    private record CompletedRank(List<SpaceDashboardVO.CompletedRankItem> items, int total) {
    }

    private record CreditsRank(List<SpaceDashboardVO.CreditsRankItem> items, int total) {
    }
}
