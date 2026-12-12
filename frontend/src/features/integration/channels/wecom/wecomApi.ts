import { apiClient } from '@/shared/api/client';

export interface WeComBindingRequest {
  groupId: string;
  agentId: number;
  status: 'ENABLED' | 'DISABLED';
  version?: number;
}
export interface WeComBinding extends WeComBindingRequest {
  id: number;
  platformConfigId: number;
  routeVersion: number;
  version: number;
  lastSuccessAt: string | null;
  lastError: string | null;
}
const BASE = '/api/integrations/wecom/bindings';
export async function listWeComBindings(): Promise<WeComBinding[]> {
  return (await apiClient.get<WeComBinding[]>(BASE)).data;
}
export async function saveWeComBinding(id: number | undefined, request: WeComBindingRequest): Promise<WeComBinding> {
  return (id == null ? await apiClient.post<WeComBinding>(BASE, request)
    : await apiClient.put<WeComBinding>(`${BASE}/${id}`, request)).data;
}
export async function deleteWeComBinding(id: number): Promise<void> {
  await apiClient.delete(`${BASE}/${id}`);
}
