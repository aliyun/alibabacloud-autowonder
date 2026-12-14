import { Button, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { EventDisplayPreparationStatus } from './types';

/**
 * Exception feedback shared by the three entry points; normal syncing does not occupy the message area.
 *
 * <p>On failure, keep the already displayed content and only add a retry entry; unavailable events are explicitly marked by the server.
 */
export function EventSyncStatus({ preparationStatus, error, onRetry }: {
  preparationStatus: EventDisplayPreparationStatus;
  syncing: boolean;
  error: boolean;
  onRetry?: () => void;
}) {
  const { t } = useTranslation('workitem');
  if (error) {
    return (
      <div role="status" style={{ fontSize: 12 }}>
        <Typography.Text type="danger">{t('clarification.detailsFailed')}</Typography.Text>
        {onRetry && (
          <Button size="small" type="link" style={{ padding: '0 4px' }} onClick={onRetry}>
            {t('clarification.detailsRetry')}
          </Button>
        )}
      </div>
    );
  }
  if (preparationStatus === 'UNAVAILABLE') {
    return (
      <Typography.Text type="warning" style={{ fontSize: 12, display: 'block' }}>
        {t('clarification.eventsUnavailable')}
      </Typography.Text>
    );
  }
  return null;
}
