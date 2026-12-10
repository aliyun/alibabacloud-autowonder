import { runtimeStatusLabel } from '../runtimeLabels';
import { useTranslation } from 'react-i18next';
import { Button, Card, List, Space, Tag, Typography, Spin } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { useQuery } from '@tanstack/react-query';
import { listDebugLogs } from '../api';
import type { DebugLogEntry } from '../api';

const { Text } = Typography;

const STATUS_COLOR: Record<string, string> = {
  SUCCEEDED: 'green',
  FAILED: 'red',
  TIMEOUT: 'orange',
  CANCELED: 'default',
  UPLOADED: 'green',
  PENDING: 'blue',
};

function formatSize(sizeBytes: number | null): string {
  if (sizeBytes == null) return '-';
  if (sizeBytes >= 1024 * 1024) return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  if (sizeBytes >= 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${sizeBytes} B`;
}

interface DebugLogListProps {
  workitemId: string;
}

/** Squad debug logs (see design doc §4.7): the whole card is not rendered when there is no data, so work items without debug enabled are not disturbed. */
export function DebugLogList({ workitemId }: DebugLogListProps) {
  const { t } = useTranslation('workitem');
  const { data, isLoading } = useQuery({
    queryKey: ['workitem-debug-logs', workitemId],
    queryFn: () => listDebugLogs(workitemId),
  });
  const logs = data ?? [];
  if (!isLoading && logs.length === 0) {
    return null;
  }
  return (
    <Card size="small" title={t('debug.title')} styles={{ body: { padding: '8px 12px' } }}>
      {isLoading ? (
        <div style={{ textAlign: 'center', padding: 16 }}>
          <Spin size="small" />
        </div>
      ) : (
        <List
          size="small"
          dataSource={logs}
          renderItem={(log: DebugLogEntry) => (
            <List.Item
              key={log.id}
              actions={log.downloadUrl ? [
                <Button
                  key="download"
                  type="link"
                  size="small"
                  icon={<AwStrokeIcon name="dl" />}
                  href={log.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('artifacts.download')}
                </Button>,
              ] : []}
            >
              <Space direction="vertical" size={2} style={{ width: '100%' }}>
                <Space size={6}>
                  <Text style={{ fontSize: 13 }}>{t('delivery.round', { number: log.runNo })}</Text>
                  {/* dispatchStatus may be a non-terminal transient value (RUNNING, the relay backfill path); display it as-is */}
                  <Tag color={STATUS_COLOR[log.dispatchStatus] ?? 'default'}>{runtimeStatusLabel(log.dispatchStatus)}</Tag>
                  <Tag color={STATUS_COLOR[log.status] ?? 'default'}>{runtimeStatusLabel(log.status)}</Tag>
                  {log.truncated ? <Tag color="orange">{t('debug.truncated')}</Tag> : null}
                </Space>
                <Text type="secondary" style={{ fontSize: 11 }}>
                  dispatch #{log.dispatchId} · {formatSize(log.sizeBytes)}
                  {log.uploadChannel ? ` · ${log.uploadChannel}` : ''}
                </Text>
                {/* S9/S12 contract: errorMessage on UPLOADED rows is a Writer Close wrap-up note and
                    must render as warning; only FAILED rows are danger. Never infer failure from a non-empty error. */}
                {log.errorMessage ? (
                  <Text
                    type={log.status === 'FAILED' ? 'danger' : 'warning'}
                    style={{ fontSize: 11 }}
                  >
                    {log.errorMessage}
                  </Text>
                ) : null}
              </Space>
            </List.Item>
          )}
        />
      )}
    </Card>
  );
}
