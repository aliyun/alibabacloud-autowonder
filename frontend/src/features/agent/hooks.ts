import { useEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import * as api from './api';
import { listAllSdlcTemplatesFlat, type SdlcTemplate } from '@/features/sdlc/api';
import { listWorkitems } from '@/features/workitem/api';

import { useAuthStore } from '@/shared/auth/store';

/** The review badge and the review list are two independent caches; their keys are defined here in one place so drift between the two cannot cause inconsistency again */
export const PENDING_REVIEW_COUNT_QUERY_KEY = ['agents', 'reviews', 'count'] as const;
export const PENDING_REVIEWS_QUERY_KEY = ['pendingReviews'] as const;

export function useAgentList(status?: string, kind?: api.AgentKind, squadIds?: number[]) {
  return useQuery({
    queryKey: ['agents', status, kind, squadIds],
    queryFn: () => api.listAllAgents({ status, kind, squadIds }),
  });
}

export function useAgent(id: number) {
  const workspaceId = useAuthStore((state) => state.currentWorkspace?.id);
  return useQuery({
    queryKey: ['agent', id, 'detail', workspaceId],
    queryFn: () => api.getAgent(id),
    enabled: id > 0 && Boolean(workspaceId),
  });
}

export function useAgentVersions(agentId: number) {
  return useQuery({
    queryKey: ['agent', agentId, 'versions'],
    queryFn: () => api.listVersions(agentId),
    enabled: agentId > 0,
  });
}

export function useAgentVersion(agentId: number, versionNo: number) {
  const workspaceId = useAuthStore((state) => state.currentWorkspace?.id);
  return useQuery({
    queryKey: ['agent', agentId, 'version', versionNo, workspaceId],
    queryFn: () => api.getVersion(agentId, versionNo),
    enabled: agentId > 0 && versionNo > 0 && Boolean(workspaceId),
  });
}

export function useCreateAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: api.createAgent,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['agents'] }),
  });
}

const SDLC_STATUS_LABEL_KEYS = {
  DRAFT: 'sdlcStatus.DRAFT',
  ENABLED: 'sdlcStatus.ENABLED',
  DISABLED: 'sdlcStatus.DISABLED',
} as const;

export interface AgentSdlcOption {
  value: number;
  name: string;
  status: SdlcTemplate['status'];
  label: string;
}

/**
 * Agent create and edit share one option source: every workflow in the workspace (all pages, all
 * statuses) so a draft or disabled workflow can be bound, labelled with its status. A load failure
 * surfaces as `isError` and never blocks creating an agent without a workflow.
 */
export function useAgentSdlcOptions() {
  const { t } = useTranslation('agent');
  const workspaceId = useAuthStore((state) => state.currentWorkspace?.id);
  const query = useQuery({
    // Workspace in the key: switching workspace must not reuse the previous workspace's options.
    queryKey: ['sdlcs', 'agent-options', workspaceId],
    queryFn: () => listAllSdlcTemplatesFlat(),
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
  });
  const options = useMemo<AgentSdlcOption[]>(() => (query.data ?? []).map((row) => ({
    value: Number(row.id),
    name: row.name,
    status: row.status,
    label: t('namedLabel', { name: row.name, label: t(SDLC_STATUS_LABEL_KEYS[row.status]) }),
  })), [query.data, t]);
  return {
    options,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useEditConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, config }: { agentId: number; config: api.UpdateConfigRequest }) =>
      api.editConfig(agentId, config),
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] });
      queryClient.invalidateQueries({ queryKey: ['agent', v.agentId, 'versions'] });
      queryClient.invalidateQueries({ queryKey: ['agent', v.agentId, 'version'] });
    },
  });
}

export function useUpdateAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: api.UpdateAgentRequest }) =>
      api.updateAgent(id, payload),
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: ['agent', v.id] });
      queryClient.invalidateQueries({ queryKey: ['agent', v.id, 'versions'] });
      queryClient.invalidateQueries({ queryKey: ['agent', v.id, 'version'] });
    },
  });
}

export function useSubmitForReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, note }: { agentId: number; note?: string }) =>
      api.submitForReview(agentId, note),
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] });
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: PENDING_REVIEWS_QUERY_KEY });
    },
  });
}

export function useApproveAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, comment }: { agentId: number; comment?: string }) =>
      api.approveAgent(agentId, comment),
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] });
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: PENDING_REVIEWS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: PENDING_REVIEW_COUNT_QUERY_KEY });
    },
  });
}

export function useRejectAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, comment }: { agentId: number; comment: string }) =>
      api.rejectAgent(agentId, comment),
    onSuccess: (_d, v) => {
      queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] });
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: PENDING_REVIEWS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: PENDING_REVIEW_COUNT_QUERY_KEY });
    },
  });
}

export function useRollback() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, versionNo }: { agentId: number; versionNo: number }) =>
      api.rollback(agentId, versionNo),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useOfflineAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: number) => api.offlineAgent(agentId),
    onSuccess: (_d, agentId) => {
      queryClient.invalidateQueries({ queryKey: ['agent', agentId] });
      queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}

export function useOnlineAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: number) => api.onlineAgent(agentId),
    onSuccess: (_d, agentId) => {
      queryClient.invalidateQueries({ queryKey: ['agent', agentId] });
      queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}

export function useDeleteAgent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: number) => api.deleteAgent(agentId),
    onSuccess: (_d, agentId) => {
      queryClient.invalidateQueries({ queryKey: ['agent', agentId] });
      queryClient.invalidateQueries({ queryKey: ['agents'] });
    },
  });
}

/** Suggestions are workspace-scoped; the workspace id in the key prevents cross-workspace reuse. */
export function useAgentTagOptions() {
  const workspaceId = useAuthStore((state) => state.currentWorkspace?.id);
  return useQuery({
    queryKey: ['agents', 'tag-options', workspaceId],
    queryFn: api.fetchAgentTagOptions,
    enabled: Boolean(workspaceId),
    staleTime: 60_000,
  });
}

export function useUpdateAgentTags() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, payload }: { agentId: number; payload: api.UpdateAgentTagsRequest }) =>
      api.updateAgentTags(agentId, payload),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: ['agent', updated.id] });
    },
  });
}

export function useAddRepoPerm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, repoId, permLevel, allowedBranchPatterns }: { agentId: number; repoId: number; permLevel: string; allowedBranchPatterns?: string[] }) =>
      api.addRepoPerm(agentId, repoId, permLevel, allowedBranchPatterns),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useRemoveRepoPerm() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, repoId }: { agentId: number; repoId: number }) =>
      api.removeRepoPerm(agentId, repoId),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useAddSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, skillId }: { agentId: number; skillId: number }) =>
      api.addSkill(agentId, skillId),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useRemoveSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, skillId }: { agentId: number; skillId: number }) =>
      api.removeSkill(agentId, skillId),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useAddMemoryRef() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, memoryId, source }: { agentId: number; memoryId: number; source: string }) =>
      api.addMemoryRef(agentId, memoryId, source),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useRemoveMemoryRef() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, memoryId }: { agentId: number; memoryId: number }) =>
      api.removeMemoryRef(agentId, memoryId),
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['agent', v.agentId] }),
  });
}

export function useAddEnvironmentVariableRef() {
  return useMutation({
    mutationFn: ({ agentId, environmentVariableId }: { agentId: number; environmentVariableId: number }) =>
      api.addEnvironmentVariableRef(agentId, environmentVariableId),
  });
}

export function useRemoveEnvironmentVariableRef() {
  return useMutation({
    mutationFn: ({ agentId, environmentVariableId }: { agentId: number; environmentVariableId: number }) =>
      api.removeEnvironmentVariableRef(agentId, environmentVariableId),
  });
}

export function usePendingReviews() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: PENDING_REVIEWS_QUERY_KEY,
    queryFn: api.listPendingReviews,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

  // Only subscribes to the badge cache without issuing extra requests (the badge query is maintained by the persistent sidebar);
  // a disabled observer is needed to pick up new values after badge polling/focus refetches.
  const { data: pendingCount } = useQuery({
    queryKey: PENDING_REVIEW_COUNT_QUERY_KEY,
    queryFn: api.getPendingReviewCount,
    enabled: false,
  });

  // If the refreshed list disagrees with the badge cache, make the badge refetch the server truth.
  // The reverse linkage is in the effect below: both sides invalidate only when both datasets are already cached and still disagree, avoiding request loops.
  const pendingList = query.data;
  useEffect(() => {
    if (!pendingList) return;
    const cachedCount = queryClient.getQueryData<number>(PENDING_REVIEW_COUNT_QUERY_KEY);
    if (typeof cachedCount === 'number' && cachedCount !== pendingList.length) {
      void queryClient.invalidateQueries({ queryKey: PENDING_REVIEW_COUNT_QUERY_KEY });
    }
  }, [pendingList, queryClient]);

  // If badge polling/focus refetches disagree with the cached list length, make the list refetch the server truth.
  // Only reacts to actual changes of the badge value (the first value and identical values do not trigger); the linkage exists only inside the review page, naturally a single instance.
  const lastObservedCount = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (typeof pendingCount !== 'number') return;
    const previousCount = lastObservedCount.current;
    lastObservedCount.current = pendingCount;
    if (previousCount === undefined || previousCount === pendingCount) return;
    if (!pendingList || pendingList.length === pendingCount) return;
    void queryClient.invalidateQueries({ queryKey: PENDING_REVIEWS_QUERY_KEY });
  }, [pendingCount, pendingList, queryClient]);

  return query;
}

export function useAgentWorkitems(agentId: number) {
  return useQuery({
    queryKey: ['agent', agentId, 'workitems'],
    queryFn: async () => {
      const page = await listWorkitems({ page: 1, size: 100, assigneeType: 'AGENT', assigneeRef: agentId });
      return page.list;
    },
    enabled: agentId > 0,
  });
}

export function useAgentMemories(agentId: number) {
  return useQuery({
    queryKey: ['agent', agentId, 'memories'],
    queryFn: () => api.listAgentMemories(agentId),
    enabled: agentId > 0,
  });
}

export function useAgentPendingReviewCount() {
  const hasAccess = useAuthStore((s) => s.hasAccess);
  return useQuery({
    queryKey: PENDING_REVIEW_COUNT_QUERY_KEY,
    queryFn: api.getPendingReviewCount,
    refetchInterval: 60_000,
    staleTime: 0,
    refetchOnWindowFocus: true,
    enabled: hasAccess('READ_WRITE'),
  });
}
