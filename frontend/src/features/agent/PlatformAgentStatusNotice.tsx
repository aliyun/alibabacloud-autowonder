import { useTranslation } from 'react-i18next';
import { NoticeTip } from '@/shared/ui/NoticeTip';
import { platformAgentIssue, usePlatformAgentStatus } from './usePlatformAgentStatus';

/**
 * In-page notice on the executor page: it only appears on the page where the issue can be fixed.
 * Other entry points carry the same status via the Chief badge; no more site-wide persistent banner.
 */
export function PlatformAgentStatusNotice() {
  const { t } = useTranslation('shell');
  const { data } = usePlatformAgentStatus();
  const issue = platformAgentIssue(data?.state);
  if (!issue) return null;
  return (
    <NoticeTip
      kind="warning"
      style={{ marginBottom: 16 }}
      title={t(issue === 'NOT_CONFIGURED' ? 'banner.notConfigured' : 'banner.offline')}
      detail={t(issue === 'NOT_CONFIGURED' ? 'banner.notConfiguredHint' : 'banner.offlineHint')}
    />
  );
}
