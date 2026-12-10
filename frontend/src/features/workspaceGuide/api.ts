import { apiClient } from '@/shared/api/client';

export type WorkspaceGuideStatus = 'PENDING' | 'IN_PROGRESS' | 'SKIPPED' | 'COMPLETED';

export interface WorkspaceGuide {
  eligible: boolean;
  status: WorkspaceGuideStatus | null;
  stage: number | null;
  substep: number | null;
  conversationId: number | null;
  clientMessageId: string | null;
  version: number | null;
  globallyDisabled: boolean;
  /** Whether the 57450 initialization capability is installed with the platform skill catalog; without it we cannot claim relay readiness. */
  capabilityReady: boolean;
}

export interface UpdateWorkspaceGuideBody {
  status: 'IN_PROGRESS' | 'COMPLETED';
  stage: number;
  substep: number;
  version: number;
  conversationId?: number | null;
  clientMessageId?: string | null;
}

const base = '/api/workspace-guide';

export async function getWorkspaceGuide(): Promise<WorkspaceGuide> {
  return (await apiClient.get<WorkspaceGuide>(base)).data;
}

export async function advanceWorkspaceGuide(body: UpdateWorkspaceGuideBody): Promise<WorkspaceGuide> {
  return (await apiClient.put<WorkspaceGuide>(base, body)).data;
}

export async function skipWorkspaceGuide(version: number): Promise<WorkspaceGuide> {
  return (await apiClient.post<WorkspaceGuide>(`${base}/skip`, { version })).data;
}

export function workspaceGuideQueryKey(workspaceId: number | null | undefined, userId?: number | null) {
  return ['workspace-guide', workspaceId, userId ?? null] as const;
}

/** Account-level "don't remind again" preference; separate from a plain skip, stored in user settings so it applies across devices. */
export const GUIDE_DISABLED_SETTING_KEY = 'workspace_guide.disabled';

/** Error code dedicated to account-preference read failures; guide-table, auth and network failures keep their own codes and must not be attributed to the preference. */
export const GUIDE_PREFERENCE_UNAVAILABLE_CODE = '40005';
