import { apiClient } from '@/shared/api/client';
import { useAuthStore } from '@/shared/auth/store';
import { resolvePostLoginPath } from '@/shared/auth/returnPath';
import type { SwitchWorkspaceResponse } from '@/shared/types/common';

/**
 * The workspace context is preserved when the session expires; after re-login, switch back to that workspace first to obtain an access token with the workspace claim and
 * restore the original page. When the workspace is unavailable (deleted/disabled/not a member), clear the binding and fall back to the workspace selection page.
 */
export async function resolvePostLoginNavigation(from: unknown): Promise<string> {
  const target = resolvePostLoginPath(from);
  const workspace = useAuthStore.getState().currentWorkspace;
  if (!workspace) return target;
  try {
    const resp = await apiClient.post<SwitchWorkspaceResponse>(
      `/api/workspaces/${workspace.id}/switch`,
    );
    useAuthStore.getState().setWorkspaceSession(resp.data.accessToken, workspace, resp.data.accessLevel);
    return target;
  } catch {
    useAuthStore.getState().clearCurrentWorkspace();
    return '/workspaces';
  }
}
