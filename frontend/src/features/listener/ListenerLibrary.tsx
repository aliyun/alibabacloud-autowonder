import { useState } from 'react';
import { Alert, Button, Drawer, Modal, Spin, Tag } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useAuthStore } from '@/shared/auth/store';
import { createUuidV4 } from '@/shared/lib/uuid';
import { Table } from '@/shared/theme/ThemedTable';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { listAllSdlcTemplatesFlat } from '../sdlc/api';
import { deployTemplate, useTemplates } from './api';
import type { ListenerTemplate } from './api';
import { refKey } from './bindings';
import { keyLabel } from './definition';
import { ListenerEditor } from './ListenerEditor';
import { EventLabels } from './ScriptFields';

type View = 'edit' | 'test' | 'detail' | 'deploy' | 'configure';
const ready = (row: ListenerTemplate) => row.deployed && row.ready;

export function ListenerLibrary({ onCreate, overview = false }: {
  onCreate: (example: boolean) => void; overview?: boolean;
}) {
  const { t } = useTranslation('listener');
  const access = useAccessCommand();
  const { data = [], isLoading, isError } = useTemplates(!overview);
  const [dialog, setDialog] = useState<{ view: View; row: ListenerTemplate }>();
  const latest = new Map<string, ListenerTemplate>();
  data.forEach(row => {
    if (!latest.has(row.templateKey) || latest.get(row.templateKey)!.templateVersion < row.templateVersion) {
      latest.set(row.templateKey, row);
    }
  });
  const close = () => setDialog(undefined);
  function open(row: ListenerTemplate, view: View) {
    const show = () => setDialog({ view, row });
    if (view === 'detail') show();
    else if (view === 'configure') access('READ_WRITE', t('configure'), show, 'SDLC');
    else access('READ_WRITE', t(view === 'deploy' ? 'library.deploy' : view === 'edit' ? 'edit' : 'phase.trial'), show, 'SKILL');
  }
  const action = (row: ListenerTemplate, primary = false) => <Button type={primary ? 'primary' : 'link'}
    onClick={() => open(row, ready(row) ? 'configure' : 'deploy')}>{t(ready(row) ? 'configure' : 'library.deploy')}</Button>;
  const start = <section className="aw-listener-stage">
    <div><strong>{t('library.title')}</strong><small>{t('library.help')}</small></div>
    <Button type="link" onClick={() => onCreate(true)}>{t('library.example')}</Button>
    <Button onClick={() => onCreate(false)}>{t('library.add')}<AwStrokeIcon name="chev-r" /></Button>
  </section>;
  if (overview) return start;
  const { row, view } = dialog ?? {};
  const editor = view === 'edit' || view === 'test';
  const details = view === 'detail';
  const deploying = view === 'deploy';
  const configuring = view === 'configure';
  const versions = row ? data.filter(item => item.templateKey === row.templateKey)
    .sort((a, b) => b.templateVersion - a.templateVersion) : [];
  return <div className="aw-listener-stack">
    {start}
    {isError ? <Alert type="error" message={t('loadError')} /> :
      <Table<ListenerTemplate> rowKey="templateKey" loading={isLoading} dataSource={Array.from(latest.values())}
        pagination={false} scroll={{ x: 850 }} columns={[
          { title: t('name'), render: (_, item) => <strong>{item.definition.name}</strong> },
          { title: t('description'), render: (_, item) => item.definition.description },
          { title: t('library.access'), render: () => t('library.language') },
          { title: t('library.version'), render: (_, item) => t('tag', { version: item.templateVersion }) },
          { title: t('library.status'), render: (_, item) => <Tag color={ready(item) ? 'green' : undefined}>
            {t(ready(item) ? 'library.ready' : item.deployed ? 'library.waiting' : 'library.pending')}
          </Tag> },
          { title: t('actions'), render: (_, item) => <div className="aw-listener-row">
            <Button type="link" onClick={() => open(item, 'detail')}>{t('library.detail')}</Button>
            <Button type="link" onClick={() => open(item, 'test')}>{t('phase.trial')}</Button>
            <Button type="link" aria-label={t('editNamed', { name: item.definition.name })}
              onClick={() => open(item, 'edit')}>{t('library.edit')}</Button>
            {action(item)}
          </div> },
        ]} />}
    {row && editor &&
      <ListenerEditor template={row} onClose={close} onSaved={close} testOnly={view === 'test'} nextAction={action(row, true)} />}
    {row && details && <Details row={row} versions={versions} onClose={close} onView={version => open(version, 'detail')}
      footer={<div className="aw-listener-row">
        <Button onClick={() => open(row, 'test')}>{t('phase.trial')}</Button>{action(row, true)}
      </div>} />}
    {row && deploying && <Deployment row={row} onClose={close} />}
    {row && configuring && <Workflows row={row} onClose={close} />}
  </div>;
}

interface Props { row: ListenerTemplate; onClose: () => void }
function Deployment({ row, onClose }: Props) {
  const { t } = useTranslation('listener');
  const client = useQueryClient();
  const access = useAccessCommand();
  const [idempotencyKey] = useState(createUuidV4);
  const { definition: def, templateKey, templateVersion } = row;
  const deploy = useMutation({
    mutationFn: deployTemplate,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['listener-templates'] });
      onClose();
    },
  });
  return <Modal open title={t('library.deploy')} okText={t('library.confirm')} cancelText={t('cancel')}
    confirmLoading={deploy.isPending} onCancel={onClose} onOk={() => access('READ_WRITE', t('library.deploy'),
      () => deploy.mutate({ templateKey, templateVersion, idempotencyKey }), 'SKILL')}>
    <div className="aw-listener-stack">
      <strong>{t('version', { name: def.name, version: templateVersion })}</strong>
      <span>{t('library.schedule', { minutes: def.defaultIntervalSeconds / 60, max: def.maxConcurrency })}</span>
      <div className="aw-listener-note">{t('library.deployHelp')}</div>
      {deploy.error && <Alert type="error" message={deploy.error.message} />}
    </div>
  </Modal>;
}

function Workflows({ row, onClose }: Props) {
  const { t } = useTranslation('listener');
  const navigate = useNavigate();
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const flows = useQuery({ queryKey: ['listener-flows', workspace], queryFn: listAllSdlcTemplatesFlat });
  const options = flows.data?.map(flow => <Button key={flow.id} type="link" onClick={() => {
    navigate('/sdlcs/' + flow.id, { state: { listenerRef: refKey(row) } });
  }}>{flow.name}</Button>);
  return <Drawer title={t('configure')} open width={520} onClose={onClose}>
    <div className="aw-listener-stack">
      <strong>{t('version', { name: row.definition.name, version: row.templateVersion })}</strong>
      {flows.isLoading ? <Spin /> : flows.isError ? <Alert type="error" message={t('loadError')} /> :
        options?.length ? options : <Button href="/sdlcs">{t('configure')}</Button>}
    </div>
  </Drawer>;
}

function Details({ row, versions, footer, onClose, onView }: Props & {
  versions: ListenerTemplate[]; footer: React.ReactNode; onView: (row: ListenerTemplate) => void;
}) {
  const { t } = useTranslation('listener');
  const def = row.definition;
  const history = versions.map(item => <Button key={item.templateVersion} type="link" onClick={() => onView(item)}>
    {t('version', { name: item.definition.name, version: item.templateVersion })}
  </Button>);
  const info = [
    [t('library.settings'), t('library.schedule', { minutes: def.defaultIntervalSeconds / 60, max: def.maxConcurrency })],
    [t('library.status'), t(ready(row) ? 'library.ready' : row.deployed ? 'library.waiting' : 'library.pending')],
    [t('binding.target'), def.objectName || t('binding.target')],
    [t('object.primary'), keyLabel(def) || t('library.single')],
    [t('context.title'), def.context.join(', ') || t('library.none')],
    [t('event.stop'), def.events.filter(item => item.stop).map(item => item.name).join(', ') || t('binding.manual')],
  ].map(([title, value]) => <div key={title}><small>{title}</small><div>{value}</div></div>);
  const properties = def.properties.map(item => <div key={item.name} className="aw-listener-row">
    <code>{item.name}</code><span>{t(`object.${item.type}`)}</span>
    {item.required && <Tag>{t('object.required')}</Tag>}
    {item.primaryKey && <Tag color="blue">{t('object.primary')}</Tag>}
    <span>{item.description}</span>
  </div>);
  return <Drawer title={t('version', { name: def.name, version: row.templateVersion })} open width={610}
    onClose={onClose} footer={footer}>
    <div className="aw-listener-stack">
      {def.description}
      {info}
      <small>{t('object.properties')}</small>
      {properties.length ? properties : t('library.none')}
      <EventLabels events={def.events} />
      <details open><summary>{t('library.script')}</summary><pre>{def.script}</pre></details>
      <details><summary>{t('library.history')}</summary><div className="aw-listener-stack">{history}</div></details>
    </div>
  </Drawer>;
}
