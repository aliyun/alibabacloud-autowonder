package com.aliyun.autowonder.aiusage;

import com.aliyun.autowonder.aiusage.dto.WorkitemUsageRunVO;
import com.aliyun.autowonder.aiusage.dto.WorkitemUsageSummaryVO;
import com.aliyun.autowonder.dispatch.DispatchDO;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Work-item-level credits summary: rerunning the same agent after a CR rejection
 * produces multiple dispatches; runs are numbered per agent in dispatch time order,
 * so line items and the total share the same basis. Usage from requirement clarification
 * conversations is merged per agent into one CLARIFICATION line item, placed after the execution runs.
 */
public final class WorkitemUsageAggregator {

    private static final Long NO_AGENT_KEY = Long.MIN_VALUE;

    private WorkitemUsageAggregator() {
    }

    public static WorkitemUsageSummaryVO summarize(List<DispatchAiUsageDO> usageRows,
                                                   List<DispatchDO> dispatches,
                                                   Function<Long, String> agentNameResolver) {
        return summarize(usageRows, dispatches, null, agentNameResolver);
    }

    /**
     * @param usageRows         dispatch_ai_usage rows
     * @param dispatches        dispatch list of this work item; run indexes follow their time order
     * @param clarificationRows usage rows of requirement clarification conversations bound to this work item, merged per agent
     * @param agentNameResolver agentId -> display name, may be null
     * @return null when there are no positive credits; callers then display nothing
     */
    public static WorkitemUsageSummaryVO summarize(List<DispatchAiUsageDO> usageRows,
                                                   List<DispatchDO> dispatches,
                                                   List<AgentConversationUsageDO> clarificationRows,
                                                   Function<Long, String> agentNameResolver) {
        Map<Long, BigDecimal> creditsByDispatchId = new LinkedHashMap<>();
        Map<Long, Long> agentByDispatchId = new HashMap<>();
        for (DispatchAiUsageDO row : usageRows == null ? List.<DispatchAiUsageDO>of() : usageRows) {
            if (row == null || row.getDispatchId() == null || row.getCredits() == null) {
                continue;
            }
            creditsByDispatchId.merge(row.getDispatchId(), row.getCredits(), BigDecimal::add);
            if (row.getAgentId() != null) {
                agentByDispatchId.putIfAbsent(row.getDispatchId(), row.getAgentId());
            }
        }

        List<DispatchDO> ordered = orderDispatches(dispatches);
        Map<Long, Integer> nextRunByAgent = new HashMap<>();
        BigDecimal total = BigDecimal.ZERO;
        List<WorkitemUsageRunVO> runs = new ArrayList<>();
        for (DispatchDO dispatch : ordered) {
            BigDecimal credits = creditsByDispatchId.remove(dispatch.getId());
            int runIndex = nextRunByAgent.merge(agentKey(dispatch.getAgentId()), 1, Integer::sum);
            if (credits == null) {
                continue;
            }
            total = total.add(credits);
            addRun(runs, dispatch.getAgentId(), runIndex, credits, agentNameResolver);
        }

        // Dispatches present in usage rows but missing from the dispatch list: their runs continue after that agent's existing runs, keeping the total equal to the sum of line items
        for (Map.Entry<Long, BigDecimal> entry : new TreeMap<>(creditsByDispatchId).entrySet()) {
            Long agentId = agentByDispatchId.get(entry.getKey());
            int runIndex = nextRunByAgent.merge(agentKey(agentId), 1, Integer::sum);
            total = total.add(entry.getValue());
            addRun(runs, agentId, runIndex, entry.getValue(), agentNameResolver);
        }

        total = total.add(addClarificationRuns(runs, clarificationRows, agentNameResolver));

        if (total.compareTo(BigDecimal.ZERO) <= 0 || runs.isEmpty()) {
            return null;
        }
        WorkitemUsageSummaryVO summary = new WorkitemUsageSummaryVO();
        summary.setCredits(total);
        summary.setRuns(runs);
        return summary;
    }

    /** Clarification usage is merged per agent into one line item; returns the total actually counted in line items, keeping the total equal to their sum. */
    private static BigDecimal addClarificationRuns(List<WorkitemUsageRunVO> runs,
                                                   List<AgentConversationUsageDO> clarificationRows,
                                                   Function<Long, String> agentNameResolver) {
        Map<Long, BigDecimal> creditsByAgent = new HashMap<>();
        for (AgentConversationUsageDO row : clarificationRows == null
                ? List.<AgentConversationUsageDO>of() : clarificationRows) {
            if (row == null || row.getCredits() == null) {
                continue;
            }
            creditsByAgent.merge(agentKey(row.getAgentId()), row.getCredits(), BigDecimal::add);
        }
        BigDecimal total = BigDecimal.ZERO;
        for (Map.Entry<Long, BigDecimal> entry : new TreeMap<>(creditsByAgent).entrySet()) {
            if (entry.getValue().compareTo(BigDecimal.ZERO) <= 0) {
                continue;
            }
            Long agentId = NO_AGENT_KEY.equals(entry.getKey()) ? null : entry.getKey();
            String agentName = agentNameResolver == null || agentId == null
                    ? null : agentNameResolver.apply(agentId);
            WorkitemUsageRunVO run = new WorkitemUsageRunVO();
            run.setAgentId(agentId);
            run.setAgentName(agentName);
            run.setLabelKind("CLARIFICATION");
            run.setCredits(entry.getValue());
            runs.add(run);
            total = total.add(entry.getValue());
        }
        return total;
    }

    private static void addRun(List<WorkitemUsageRunVO> runs, Long agentId, int runIndex,
                               BigDecimal credits, Function<Long, String> agentNameResolver) {
        if (credits.compareTo(BigDecimal.ZERO) <= 0) {
            return;
        }
        String agentName = agentNameResolver == null || agentId == null
                ? null : agentNameResolver.apply(agentId);
        WorkitemUsageRunVO run = new WorkitemUsageRunVO();
        run.setAgentId(agentId);
        run.setAgentName(agentName);
        run.setRunIndex(runIndex);
        run.setLabel(displayName(agentId, agentName) + " run-" + runIndex);
        run.setLabelKind("AGENT_RUN");
        run.setCredits(credits);
        runs.add(run);
    }

    private static String displayName(Long agentId, String agentName) {
        if (agentName != null && !agentName.isBlank()) {
            return agentName.trim();
        }
        return agentId == null ? "unknown" : "agent-" + agentId;
    }

    private static List<DispatchDO> orderDispatches(List<DispatchDO> dispatches) {
        if (dispatches == null || dispatches.isEmpty()) {
            return List.of();
        }
        return dispatches.stream()
                .filter(dispatch -> dispatch != null && dispatch.getId() != null)
                .sorted(Comparator.comparing(DispatchDO::getGmtCreate,
                                Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparing(DispatchDO::getId))
                .collect(Collectors.toList());
    }

    private static Long agentKey(Long agentId) {
        return agentId == null ? NO_AGENT_KEY : agentId;
    }
}
