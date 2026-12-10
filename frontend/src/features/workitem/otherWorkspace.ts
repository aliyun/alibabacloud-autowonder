import { ApiError, ErrorCodes } from '@/shared/types/common';

export interface WorkitemOwningWorkspace {
  workspaceId: number;
  workspaceName: string;
}

/**
 * Parse the owning project from the 13023 (work item belongs to another project) error payload.
 *
 * The server only sends this code and payload when the user still has access to the owning project;
 * returns null when the payload is missing or has invalid types. The caller falls back to the generic
 * "work item not found" error state and does not guess the target project.
 */
export function readWorkitemOwningWorkspace(error: unknown): WorkitemOwningWorkspace | null {
  if (!(error instanceof ApiError) || error.code !== ErrorCodes.WORKITEM_IN_OTHER_WORKSPACE) {
    return null;
  }
  const data = error.data as { workspaceId?: unknown; workspaceName?: unknown } | null | undefined;
  if (!data || typeof data !== 'object') return null;
  const workspaceId = typeof data.workspaceId === 'string' ? Number(data.workspaceId) : data.workspaceId;
  if (typeof workspaceId !== 'number' || !Number.isSafeInteger(workspaceId) || workspaceId <= 0) {
    return null;
  }
  if (typeof data.workspaceName !== 'string' || !data.workspaceName.trim()) return null;
  return { workspaceId, workspaceName: data.workspaceName };
}
