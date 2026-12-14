import { useState } from 'react';
import { Alert, Button, Checkbox, Collapse, Input, Modal, Space, Tag, Typography } from 'antd';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useAuthStore } from '@/shared/auth/store';
import { useRecoveryState } from '../workitem/components/RecoveryControls';
import { Table } from '@/shared/theme/ThemedTable';
import { formatDateTime } from '@/shared/i18n/format';
import { controlRun, getRun, listRuns, useListenerCapability } from './api';
import type { ControlAction, ListenerRun } from './api';
import './listener.css';

interface Props { workitemId?: string; canControl?: boolean }
const missing = '—';
const targetLabel = (row: ListenerRun) =>
  Object.entries(row.target ?? {}).map(([name, value]) => `${name}: ${value}`).join(' · ') || row.listenerRunId;
const date = (value?: number) => value ? formatDateTime(value) : missing;

export function ListenerRuns(props: Props) {
  const { t } = useTranslation('listener');
  const available = useListenerCapability();
  if (!available) return null;
  return <Collapse destroyOnHidden items={[{
    key: 'records', label: t('runs.title'), children: <Records {...props} />,
  }]} />;
}

function Records({ workitemId, canControl }: Props) {
  const { t } = useTranslation('listener');
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const recovery = useRecoveryState(workitemId);
  const [queued, setQueued] = useState(false);
  const list = useInfiniteQuery({
    queryKey: ['listener-runs', workspace, workitemId, queued],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listRuns(workitemId, queued ? 'QUEUED' : undefined, pageParam),
    getNextPageParam: page => page.nextCursor,
    refetchInterval: 15_000,
  });
  const labels: Record<string, string> = {
    ACTIVE: t('runs.active'), WAITING: t('runs.waiting'), STOPPED: t('runs.stopped'), PAUSED: t('runs.paused'),
    IDLE: t('runs.idle'), QUEUED: t('runs.queued'), RUNNING: t('runs.running'), MANUAL: t('runs.manual'),
    WORKITEM_CLOSED: t('runs.closed'), REGISTRATION_PENDING: t('runs.registering'), EVIDENCE_INVALID: t('runs.invalid'),
    EVIDENCE_CARDINALITY: t('runs.cardinality'), WAIT_EVIDENCE_REQUIRED: t('binding.previous'),
    handoff: t('action.handoff'), comment: t('action.comment'), notify: t('action.notify'), continue: t('action.continue'),
    return: t('action.return'), request_human_review: t('action.request_human_review'),
    NO_EXECUTOR: t('runs.noExecutor'), BUSY: t('runs.busy'), TIMEOUT: t('trial.timeout'),
  };
  const status = (value?: string) => value ? labels[value] ?? value : missing;
  const issues = recovery.data?.registrationIssues?.map((entry, index) =>
    <Alert key={index} type="warning" message={t('runs.issue', { dispatch: entry.dispatchId, code: status(entry.code) })} />);
  const renderStatus = (row: ListenerRun) => {
    const color = row.state === 'STOPPED' ? 'default' : row.state === 'PAUSED' ? 'gold' : 'blue';
    return <Space direction="vertical" size={2}>
      <Tag color={color}>{status(row.state)}</Tag>
      <span>{status(row.queryState)}</span>
      {row.reason && <span>{status(row.reason)}</span>}
      {row.lastError && <Typography.Text type="warning">{status(row.lastError)}</Typography.Text>}
    </Space>;
  };
  const renderTarget = (row: ListenerRun) => (
    <Space direction="vertical" size={2}>
      {!workitemId && <Typography.Link href={`/workitems/${row.workitemId}`}>{t('runs.workitem', { id: row.workitemId })}</Typography.Link>}
      <b>{targetLabel(row)}</b>
      <Typography.Text type="secondary">{t('version', { name: row.templateKey, version: row.templateVersion })}</Typography.Text>
      <span>{t('runs.round', { number: row.round })}</span>
    </Space>
  );
  return <div className="aw-listener-stack">
    {issues}
    <div className="aw-listener-row">
      <Checkbox checked={queued} onChange={e => setQueued(e.target.checked)}>{t('runs.filter')}</Checkbox>
      <Button size="small" onClick={() => list.refetch()} loading={list.isRefetching}>{t('runs.refresh')}</Button>
    </div>
    {list.isError && <Alert type="error" message={t('loadError')} />}
    <Table<ListenerRun> rowKey="listenerRunId" size="small" loading={list.isLoading} pagination={false}
      dataSource={list.data?.pages.flatMap(page => page.items)} scroll={{ x: 790 }} columns={[
        { title: t('binding.target'), width: 195, render: (_, row) => renderTarget(row) },
        { title: t('runs.status'), render: (_, row) => renderStatus(row) },
        { title: t('runs.lastSuccess'), render: (_, row) => date(row.lastSuccessAt) },
        { title: t('runs.nextCheck'), render: (_, row) => date(row.nextCheckAt) },
        { title: t('runs.receipt'), render: (_, row) => row.pendingAction ? t('runs.pending') :
          row.downstreamDispatchId ?? status(row.receipt) },
        { title: t('actions'), width: 173, render: (_, row) => <RunControls row={row} allowed={!!canControl} /> },
      ]} />
    {list.hasNextPage && <Button onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>{t('runs.more')}</Button>}
  </div>;
}

function RunControls({ row, allowed }: { row: ListenerRun; allowed: boolean }) {
  const { t } = useTranslation('listener');
  const access = useAccessCommand();
  const client = useQueryClient();
  const [details, setDetails] = useState(false);
  const [confirm, setConfirm] = useState<{ ref: string; snapshot: ListenerRun }>();
  const [reason, setReason] = useState('');
  const detailKey = ['listener-run', row.listenerRunId];
  const detail = useQuery({ queryKey: detailKey, queryFn: () => getRun(row.listenerRunId), enabled: details });
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['listener-runs'] }),
    client.invalidateQueries({ queryKey: detailKey }),
  ]);
  const mutation = useMutation({
    mutationFn: ({ action, snapshot, ref }: { action: ControlAction; snapshot: ListenerRun; ref?: string }) =>
      controlRun(snapshot, action, reason.trim() || t(`control.${action}`), ref),
    onSuccess: async (result, params) => {
      if (result.code === 'CONFIRMATION_REQUIRED' && result.confirmationRef) {
        setConfirm({ ref: result.confirmationRef, snapshot: params.snapshot });
      } else {
        setConfirm(undefined);
        setReason('');
        await refresh();
      }
    },
    onError: () => { setConfirm(undefined); void refresh(); },
  });

  const submit = (action: ControlAction, confirmation?: typeof confirm) => {
    access('READ_WRITE', t(`control.${action}`), () =>
      mutation.mutate({ action, snapshot: confirmation?.snapshot ?? row, ref: confirmation?.ref }), 'WORKITEM');
  };
  const actions: ControlAction[] = row.state === 'PAUSED' ? ['resume', 'stop'] :
    row.state === 'ACTIVE' || row.state === 'WAITING' ? ['check_now', 'pause', 'stop'] : [];
  const controls = actions.filter(action => !row.availableActions || row.availableActions.includes(action)).map(action =>
    <Button size="small" type="link" danger={action === 'stop'} key={action} disabled={mutation.isPending || !!confirm}
      onClick={() => submit(action)}>{t(`control.${action}`)}</Button>);
  const data = detail.data;
  return <Space wrap size={8}>
    <Button size="small" type="link" onClick={() => setDetails(true)}>{t('runs.detail')}</Button>
    {allowed && controls}
    {mutation.error && <Typography.Text type="danger">{mutation.error.message}</Typography.Text>}
    {confirm && <Modal open title={t('runs.confirm')} okText={t('runs.confirm')} cancelText={t('cancel')}
      confirmLoading={mutation.isPending} okButtonProps={{ danger: true }}
      onOk={() => submit('stop', confirm)} onCancel={() => { setConfirm(undefined); setReason(''); }}>
      <p>{targetLabel(confirm.snapshot)}</p>
      <p>{t('runs.stopHelp')}</p>
      <Input value={reason} maxLength={500} placeholder={t('runs.reason')} onChange={e => setReason(e.target.value)} />
    </Modal>}
    {details && <Modal open title={t('runs.detail')} footer={null} onCancel={() => setDetails(false)} loading={detail.isLoading}>
      {detail.isError && <Alert type="error" message={t('loadError')} />}
      {data && <div className="aw-listener-stack">
        <b>{targetLabel(data)}</b>
        <span>{data.listenerRunId}</span>
        <span>{t('runs.actionId', { id: data.lastActionId ?? missing })}</span>
        <span>{t('runs.dispatch', { id: data.downstreamDispatchId ?? missing })}</span>
        {!!data.deadline && <span>{t('runs.deadline', { date: date(data.deadline) })}</span>}
      </div>}
    </Modal>}
  </Space>;
}
