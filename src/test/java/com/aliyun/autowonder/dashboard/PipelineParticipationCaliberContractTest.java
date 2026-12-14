package com.aliyun.autowonder.dashboard;

import com.aliyun.autowonder.aiusage.DispatchAiUsageService;
import com.aliyun.autowonder.insights.InsightsDao;
import com.aliyun.autowonder.insights.InsightsService;
import com.aliyun.autowonder.insights.dto.HumanAgentParticipationVO;
import com.aliyun.autowonder.insights.participation.CompletionFactQuery;
import com.aliyun.autowonder.insights.participation.HumanAgentParticipationFact;
import com.aliyun.autowonder.insights.participation.HumanAgentParticipationProperties;
import com.aliyun.autowonder.insights.participation.HumanAgentParticipationRefreshService;
import com.aliyun.autowonder.insights.participation.HumanAgentParticipationSnapshotStore.ParsedSnapshot;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Design §7 cross-endpoint contract: within the same window, the human-agent participation average completion duration
 * and the pipeline health average duration must match character for character,
 * including the "today" pure realtime tail and the snapshot/tail boundary at today 00:00.
 */
class PipelineParticipationCaliberContractTest {

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final long TENANT = 1L;

    @Test
    void participationAndPipelineHealthAgreeOnEveryWindowIncludingTheRealtimeTail() {
        LocalDate today = LocalDate.now(ZONE);
        LocalDate yesterday = today.minusDays(1);

        DashboardDao dashboardDao = mock(DashboardDao.class);
        when(dashboardDao.pipelineExecutionStats(anyLong(), any(), any())).thenReturn(Map.of());
        when(dashboardDao.pipelineReworkStats(anyLong(), any(), any())).thenReturn(Map.of());

        HumanAgentParticipationRefreshService refreshService = mock(HumanAgentParticipationRefreshService.class);
        HumanAgentParticipationProperties properties = new HumanAgentParticipationProperties();
        CompletionFactQuery factQuery = new CompletionFactQuery(refreshService, properties);
        DashboardService dashboardService = new DashboardService(
                dashboardDao, mock(InsightsDao.class), factQuery, "FACT");
        InsightsService insightsService = new InsightsService(
                mock(InsightsDao.class), mock(DispatchAiUsageService.class),
                refreshService, properties, factQuery);

        List<HumanAgentParticipationFact> snapshotFacts = List.of(
                fact(1, yesterday.atTime(12, 0).atZone(ZONE).toInstant(), 3600),
                fact(2, today.minusDays(7).atTime(12, 0).atZone(ZONE).toInstant(), 7200),
                fact(3, today.minusDays(30).atTime(12, 0).atZone(ZONE).toInstant(), 5400),
                fact(4, today.minusDays(90).atTime(12, 0).atZone(ZONE).toInstant(), 3600),
                fact(5, today.minusDays(200).atTime(12, 0).atZone(ZONE).toInstant(), 1000));
        when(refreshService.read(TENANT)).thenReturn(Optional.of(new ParsedSnapshot(
                today.atTime(3, 0).atZone(ZONE).toInstant().toString(), yesterday.toString(), snapshotFacts)));
        when(refreshService.todayFacts(TENANT)).thenReturn(List.of(
                fact(6, today.atStartOfDay(ZONE).toInstant(), 1800),
                fact(7, today.atTime(1, 0).atZone(ZONE).toInstant(), 2700)));

        Map<String, Integer> expected = Map.of("today", 38, "7d", 90, "30d", 90, "90d", 83);
        for (String range : List.of("today", "7d", "30d", "90d")) {
            DashboardService.PipelineWindow window = DashboardService.pipelineWindow(range, today);

            Integer pipelineAverage = dashboardService.getPipelineHealth(TENANT, range)
                    .getAvgWorkitemDurationMinutes();
            HumanAgentParticipationVO participation = insightsService.getParticipation(
                    TENANT, window.startDate(), window.endDateInclusive());

            assertEquals(expected.get(range), pipelineAverage, range + " pipeline health average");
            assertEquals(pipelineAverage, participation.getAverageTotalMinutes(),
                    range + ": both endpoints must agree exactly within the same window");
        }

        HumanAgentParticipationVO todayParticipation = insightsService.getParticipation(TENANT, today, today);
        assertTrue(todayParticipation.isRealtimeTail(), "The today window must include the realtime tail");
        assertEquals(today.toString(), todayParticipation.getDataThrough());
        assertEquals(2, todayParticipation.getSampleSize(),
                "Today's samples should include the 00:00 boundary workitem and one completed later in the day");

        HumanAgentParticipationVO weekParticipation = insightsService.getParticipation(
                TENANT, today.minusDays(7), yesterday);
        assertFalse(weekParticipation.isRealtimeTail());
        assertEquals(yesterday.toString(), weekParticipation.getDataThrough());
    }

    private static HumanAgentParticipationFact fact(long id, Instant completedAt, long seconds) {
        return new HumanAgentParticipationFact(id, "w" + id, completedAt, seconds, seconds / 2, seconds / 2);
    }
}
