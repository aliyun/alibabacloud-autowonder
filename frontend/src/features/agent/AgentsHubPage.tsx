import { useTranslation } from 'react-i18next';
import { Badge } from 'antd';
import { Navigate, useSearchParams } from 'react-router-dom';
import { AgentListPage } from './AgentListPage';
import { AgentReviewPage } from './AgentReviewPage';
import { useAgentPendingReviewCount } from './hooks';
import { HubPageShell, resolveHubTab, useHubTabParam } from '@/shared/ui/HubPage';

export const AGENTS_HUB_TAB_KEYS = ['list', 'reviews'] as const;
export const DEFAULT_AGENTS_HUB_TAB = 'list';

export function resolveAgentsHubTab(tabParam: string | null): string {
  return resolveHubTab(tabParam, AGENTS_HUB_TAB_KEYS, DEFAULT_AGENTS_HUB_TAB);
}

export function AgentsHubPage() {
  const { t } = useTranslation('agent');
  const descriptions = new Map([['list', t('display.hubListDescription')], ['reviews', t('display.hubReviewsDescription')]]);
  const { activeTab, setTab } = useHubTabParam(AGENTS_HUB_TAB_KEYS, DEFAULT_AGENTS_HUB_TAB);
  const { data: pendingReviewCount = 0 } = useAgentPendingReviewCount();
  const [searchParams] = useSearchParams();

  // Squads now have their own page: forward legacy links /agents?tab=squads (possibly with squadId / workspaceId) there.
  if (searchParams.get('tab') === 'squads') {
    const rest = new URLSearchParams(searchParams);
    rest.delete('tab');
    const query = rest.toString();
    return <Navigate to={query ? `/squads?${query}` : '/squads'} replace />;
  }

  const reviewsLabel = pendingReviewCount > 0 ? (
    <span className="hub-tab-label">
      {t('display.reviews')}
      <Badge count={pendingReviewCount} overflowCount={99} />
    </span>
  ) : t('display.reviews');

  return (
    <HubPageShell
      title={t('display.hubTitle')}
      description={descriptions.get(activeTab)}
      activeTab={activeTab}
      onTabChange={setTab}
      items={[
        { key: 'list', label: t('display.agents'), children: <AgentListPage /> },
        // Mount the review panel only while active: Tabs keeps mounted panels by default, so reactivating does not remount,
        // which means usePendingReviews' refetchOnMount:'always' would not fire and switching back to the tab would show a stale list.
        { key: 'reviews', label: reviewsLabel, children: activeTab === 'reviews' ? <AgentReviewPage /> : null },
      ]}
    />
  );
}
