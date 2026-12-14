import { useState } from 'react';
import { Alert, Button, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { formatNumber } from '@/shared/i18n/format';
import { Table } from '@/shared/theme/ThemedTable';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { useTemplates } from './api';
import type { ListenerTemplate } from './api';
import { ListenerEditor } from './ListenerEditor';
import { ListenerRuns } from './ListenerRuns';

export function ListenerLibrary() {
  const { t } = useTranslation('listener');
  const access = useAccessCommand();
  const { data, isLoading, isError } = useTemplates();
  const [editing, setEditing] = useState<ListenerTemplate>();
  const latest = new Map<string, ListenerTemplate>();
  data?.forEach(row => {
    if (!latest.has(row.templateKey) || latest.get(row.templateKey)!.templateVersion < row.templateVersion) {
      latest.set(row.templateKey, row);
    }
  });
  const close = () => setEditing(undefined);
  const edit = (row: ListenerTemplate) => access('READ_WRITE', t('edit'), () => setEditing(row), 'SKILL');
  return <div className="aw-listener-stack">
    {isError ? <Alert type="error" message={t('loadError')} /> :
      <Table<ListenerTemplate> rowKey="templateKey" loading={isLoading} dataSource={Array.from(latest.values())}
        pagination={false} scroll={{ x: 790 }} columns={[
          { title: t('name'), render: (_, row) => <Space direction="vertical" size={0}>
            <b>{t('version', { name: row.definition.name, version: row.templateVersion })}</b>
            <Typography.Text type="secondary">{row.definition.description || row.templateKey}</Typography.Text>
          </Space> },
          { title: t('mode'), render: (_, row) => <Tag color="blue">{t(row.definition.mode)}</Tag> },
          { title: t('source.kind'), render: (_, row) => t(`source.${row.definition.sourceRef.kind}`) },
          { title: t('interval'), render: (_, row) => formatNumber(row.definition.defaultIntervalSeconds / 60) },
          { title: t('concurrency'), render: (_, row) => formatNumber(row.definition.maxConcurrency) },
          { title: t('actions'), render: (_, row) => <Space>
            <Button type="text" aria-label={t('editNamed', { name: row.definition.name })}
              icon={<AwStrokeIcon name="edit" />} onClick={() => edit(row)} />
            <Button type="link" href="/sdlcs">{t('configure')}</Button>
          </Space> },
        ]} />}
    {editing && <ListenerEditor template={editing} onClose={close} onSaved={close} />}
    <ListenerRuns />
  </div>;
}
