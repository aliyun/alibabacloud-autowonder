import { Button, Card } from 'antd';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';

/**
 * Empty state for lacking access to the workspace-level dashboard: shared by the API 403 and "visiting `/workspaces/dashboard` directly without management permission",
 * keeping the copy and the back action identical on both paths.
 */
export function SpaceDashboardForbidden() {
  const { t } = useTranslation('spaceDashboard');
  const navigate = useNavigate();
  return (
    <Card data-testid="space-dashboard-forbidden">
      <div className="space-dashboard-empty-title">{t('state.forbiddenTitle')}</div>
      <p className="space-dashboard-empty-text">{t('state.forbiddenDescription')}</p>
      <Button onClick={() => navigate('/workspaces')}>{t('state.backToWorkspaces')}</Button>
    </Card>
  );
}
