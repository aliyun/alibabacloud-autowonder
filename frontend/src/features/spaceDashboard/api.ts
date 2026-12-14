import { apiClient } from '@/shared/api/client';
import type { SpaceDashboardOverview } from './types';

export interface SpaceDashboardParams {
  deliveryStart: string;
  deliveryEnd: string;
  /** Selected work item types; an empty array means all (the request omits workTypes). */
  workTypes: string[];
  costStart: string;
  costEnd: string;
}

export async function getSpaceDashboardOverview(params: SpaceDashboardParams): Promise<SpaceDashboardOverview> {
  const resp = await apiClient.get<SpaceDashboardOverview>('/api/space-dashboard/overview', {
    params: {
      deliveryStart: params.deliveryStart,
      deliveryEnd: params.deliveryEnd,
      workTypes: params.workTypes.length > 0 ? params.workTypes.join(',') : undefined,
      costStart: params.costStart,
      costEnd: params.costEnd,
    },
  });
  return resp.data;
}
