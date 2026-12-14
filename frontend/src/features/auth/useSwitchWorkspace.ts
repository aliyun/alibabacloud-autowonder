import { message } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { useAuthStore } from '@/shared/auth/store';
import { ApiError, type SwitchWorkspaceResponse, type WorkspaceInfo } from '@/shared/types/common';
import { refreshTenantScopedQueries } from '@/features/workitem/queryCache';

/**
 * Switch the current workspace and navigate: switch → refresh token/current workspace → invalidate tenant-scoped queries → navigate.
 * The workspace list page and workspace-level dashboard drill-down share this implementation to avoid drift between the two switch flows.
 */
export function useSwitchWorkspace() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setWorkspaceSession = useAuthStore((state) => state.setWorkspaceSession);

  return async (workspace: WorkspaceInfo, destination: string = '/'): Promise<boolean> => {
    try {
      const resp = await apiClient.post<SwitchWorkspaceResponse>(`/api/workspaces/${workspace.id}/switch`);
      const { accessToken, accessLevel } = resp.data;
      setWorkspaceSession(accessToken, workspace, accessLevel);
      await refreshTenantScopedQueries(queryClient);
      navigate(destination);
      return true;
    } catch (e) {
      if (e instanceof ApiError) {
        message.error(e.message);
      }
      return false;
    }
  };
}
