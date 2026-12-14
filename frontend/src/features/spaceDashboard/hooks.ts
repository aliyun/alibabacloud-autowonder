import { useQuery } from '@tanstack/react-query';
import { getSpaceDashboardOverview, type SpaceDashboardParams } from './api';

/** Dashboard data is not realtime: one request covers all three sections, with no refetch within 60 seconds. */
export function useSpaceDashboardOverview(params: SpaceDashboardParams) {
  return useQuery({
    queryKey: [
      'space-dashboard-overview',
      params.deliveryStart,
      params.deliveryEnd,
      params.workTypes.join(','),
      params.costStart,
      params.costEnd,
    ],
    queryFn: () => getSpaceDashboardOverview(params),
    staleTime: 60 * 1000,
    // Keep the previous result when switching the time window or types, so the filter controls are not unmounted with the skeleton.
    placeholderData: (previous) => previous,
    // 403 no-permission and parameter errors will not succeed on retry either; let the page render the matching empty state.
    retry: false,
  });
}
