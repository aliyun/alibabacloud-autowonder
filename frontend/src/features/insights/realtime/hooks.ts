import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  getAgentRunning,
  getOverview,
  getPipelineHealth,
  getRealtimeCost,
  getRealtimeDashboard,
  getTodayCompleted,
  getTodayCreatedWorkitems,
  getWeekCompleted,
  getRunningWorkitems,
} from './api';
import type { CostComposition, PipelineRange } from './api';
import { useInsightWorkers } from '../hooks';
import { useInsightPreference } from '../useInsightPreference';
import type { TimeRange } from '../types';

// Cost data uses a preference key independent of audit and no refetchInterval: the dashboard's 10/15/30s auto-refresh
// should not amplify backend aggregation load; cost is fetched only on first entry, filter changes or manual refresh.
// Stat blocks fetch kpi.cost by "agent × date"; the source composition refreshes with date only, keeping the existing snapshot when switching agents.
export function useRealtimeCost() {
  const [workerId, setWorkerId] = useInsightPreference<number | undefined>(
    'realtime.cost.worker',
    undefined,
    (value) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0,
  );
  const [timeRange, setTimeRange] = useInsightPreference<TimeRange>(
    'realtime.cost.range',
    '7d',
    (value) => value === '7d' || value === '30d' || value === '90d',
  );
  const range = Number(timeRange.slice(0, -1));
  const costQuery = useQuery({
    queryKey: ['dashboard-realtime-cost', range, workerId ?? 'all'],
    queryFn: () => getRealtimeCost(range, workerId ?? 'all'),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
  });
  const workersQuery = useInsightWorkers();
  const responseComposition = costQuery.data?.costComposition ?? null;
  const [composition, setComposition] = useState<CostComposition | null>(null);

  // The server always returns the all-agents scope for the same range; only a date change overwrites the snapshot,
  // when switching agents the costComposition in the response is explicitly discarded even if present.
  useEffect(() => {
    if (!responseComposition) return;
    setComposition(previous => (previous?.range === responseComposition.range ? previous : responseComposition));
  }, [responseComposition]);

  return {
    workerId,
    setWorkerId,
    timeRange,
    setTimeRange,
    workers: workersQuery.data ?? [],
    cost: costQuery.data?.kpi?.cost ?? undefined,
    composition,
    isLoading: costQuery.isLoading,
    isError: costQuery.isError,
    error: (costQuery.error as Error | null) ?? null,
    refetch: costQuery.refetch,
  };
}

export function useOverviewDashboard() {
  return useQuery({
    queryKey: ['dashboard-overview'],
    queryFn: getOverview,
    refetchInterval: 30000,
    staleTime: 0,
  });
}

export function usePipelineHealth(range: PipelineRange) {
  return useQuery({
    queryKey: ['dashboard-pipeline-health', range],
    queryFn: () => getPipelineHealth(range),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

export function useRealtimeDashboard() {
  return useQuery({
    queryKey: ['dashboard-realtime'],
    queryFn: getRealtimeDashboard,
    refetchInterval: 15000,
    staleTime: 0,
  });
}

export function useAgentRunning(agentId: number | null) {
  return useQuery({
    queryKey: ['dashboard-agent-running', agentId],
    queryFn: () => getAgentRunning(agentId as number),
    enabled: agentId != null,
    staleTime: 0,
  });
}

export function useTodayCompleted(enabled: boolean) {
  return useQuery({
    queryKey: ['dashboard-completed-today'],
    queryFn: getTodayCompleted,
    enabled,
    staleTime: 0,
  });
}

export function useTodayCreatedWorkitems(enabled: boolean) {
  return useQuery({
    queryKey: ['dashboard-created-today-workitems'],
    queryFn: getTodayCreatedWorkitems,
    enabled,
    staleTime: 0,
  });
}

export function useWeekCompleted(enabled: boolean) {
  return useQuery({
    queryKey: ['dashboard-completed-week'],
    queryFn: getWeekCompleted,
    enabled,
    staleTime: 0,
  });
}

export function useRunningWorkitems(enabled: boolean) {
  return useQuery({
    queryKey: ['dashboard-running-workitems'],
    queryFn: getRunningWorkitems,
    enabled,
    staleTime: 0,
  });
}
