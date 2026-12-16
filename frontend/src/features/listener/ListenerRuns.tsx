import { useState } from 'react';
import { Alert, Button, Checkbox, Collapse, Empty, Spin, Input, Modal, Space, Tag, Typography } from 'antd';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useAuthStore } from '@/shared/auth/store';
import { useRecoveryState } from '../workitem/components/RecoveryControls';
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
    ACTIVE: t('runs.active'), STOPPED: t('runs.stopped'), PAUSED: t('runs.paused'),
    IDLE: t('runs.idle'), QUEUED: t('runs.queued'), RUNNING: t('runs.running'), MANUAL: t('runs.manual'),
    WORKITEM_CLOSED: t('runs.closed'), REGISTRATION_PENDING: t('runs.registering'), EVIDENCE_INVALID: t('runs.invalid'),
    CREATED: t('runs.new'), UPDATED: t('runs.updated'), REUSED: t('runs.reused'), VERSION_PINNED: t('runs.pinned'),
    NO_EXECUTOR: t('runs.noExecutor'), BUSY: t('runs.busy'), TIMEOUT: t('trial.timeout'),
    OBJECTS_INCOMPLETE: t('runs.incomplete'), APPROVAL_PENDING: t('runs.approval'), WORKITEM_BUSY: t('runs.workitemBusy'),
    REGISTRATION_AMBIGUOUS: t('runs.ambiguous'), CHECK_PENDING: t('runs.checkPending'),
    PENDING: t('runs.waitingAction'), FAILED: t('runs.failed'), CANCELED: t('runs.canceled'),
    RECORDED: t('runs.recorded'), SUCCEEDED: t('runs.done'),
    handoff: t('action.handoff'), comment: t('action.comment'), notify: t('action.notify'),
    record: t('action.record'), complete: t('action.complete'),
  };
  const status = (value: string) => Object.hasOwn(labels, value) ? labels[value] : value;
  const issues = recovery.data?.registrationIssues?.map((entry, index) =>
    <Alert key={index} type="warning" message={t('runs.issue', { dispatch: entry.dispatchId, code: status(entry.code) })} />);
  const records = list.data?.pages.flatMap(page => page.items).map(row => {
    const color = row.state === 'STOPPED' ? 'default' : row.state === 'PAUSED' ? 'gold' : 'green';
    const idle = row.queryState === 'IDLE';
    return <section className="aw-listener-object" key={row.listenerRunId}>
      <div className="aw-listener-between">
        <strong>{targetLabel(row)}</strong>
        <div>
          <Tag color={color}>{status(row.state)}</Tag>
          {!idle && <Tag color="blue">{status(row.queryState)}</Tag>}
        </div>
      </div>
      <div className="aw-listener-row">
        {row.registrationResult && <small>{status(row.registrationResult)}</small>}
        <small>{t('runs.registered')} {date(row.registeredAt)}</small>
        <small>{t('runs.lastSuccess')} {date(row.lastSuccessAt)}</small>
        {row.lastEventCount != null && <small>{t('runs.latest', { total: row.lastEventCount })}</small>}
      </div>
      <div className="aw-listener-between">
        {row.reason ? <span>{status(row.reason)}</span> : <span>{t('runs.nextCheck')} {date(row.nextCheckAt)}</span>}
        <RunControls row={row} allowed={!!canControl} status={status} />
      </div>
      {row.lastError && <Typography.Text type="warning">{t('runs.queryError', { error: status(row.lastError) })}</Typography.Text>}
      {row.pendingAction && <span>{t('runs.pendingCount', { total: row.pendingEventCount ?? 1 })}</span>}
      {row.actionReason && <span>{status(row.actionReason)}</span>}
      {row.actionError && <Typography.Text type="danger">{t('runs.actionError', { error: status(row.actionError) })}</Typography.Text>}
      {row.downstreamDispatchId && <small>{t('runs.dispatch', { id: row.downstreamDispatchId })}</small>}
    </section>;
  });
  return <div className="aw-listener-stack">
    {issues}
    <div className="aw-listener-between">
      <Checkbox checked={queued} onChange={e => setQueued(e.target.checked)}>{t('runs.filter')}</Checkbox>
      <Button size="small" onClick={() => list.refetch()} loading={list.isRefetching}>{t('runs.refresh')}</Button>
    </div>
    {list.isError ? <Alert type="error" message={t('loadError')} /> : list.isLoading ? <Spin /> :
      records?.length ? <div>{records}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />}
    {list.hasNextPage && <Button onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>{t('runs.more')}</Button>}
  </div>;
}

function RunControls({ row, allowed, status }: { row: ListenerRun; allowed: boolean; status: (value: string) => string }) {
  const { t } = useTranslation('listener');
  const access = useAccessCommand();
  const client = useQueryClient();
  const [details, setDetails] = useState(false);
  const [confirm, setConfirm] = useState<{ ref: string; snapshot: ListenerRun }>();
  const [reason, setReason] = useState('');
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const detailKey = ['listener-run', workspace, row.listenerRunId];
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
    row.state === 'ACTIVE' ? ['check_now', 'pause', 'stop'] : [];
  const controls = actions.filter(action => !row.availableActions || row.availableActions.includes(action)).map(action =>
    <Button size="small" type="link" danger={action === 'stop'} key={action} disabled={mutation.isPending || !!confirm}
      onClick={() => submit(action)}>{t(`control.${action}`)}</Button>);
  const data = detail.data;
  const fields = data && [
    [t('runs.registered'), date(data.registeredAt)], [t('runs.stepCompleted'), date(data.stepCompletedAt)],
    [t('runs.lastCheck'), date(data.lastCheckAt)], [t('runs.lastSuccess'), date(data.lastSuccessAt)],
    [t('runs.nextCheck'), date(data.nextCheckAt)], [t('runs.stoppedAt'), date(data.stoppedAt)],
    [t('runs.nextAction'), date(data.nextActionAt)],
    [t('runs.duration'), data.durationMs == null ? missing : t('trial.duration', { duration: data.durationMs })],
  ].map(([label, value]) => <div key={label}><small>{label}</small><div>{value}</div></div>);
  const events = data?.events?.map((event, index) => <div className="aw-listener-object" key={index}>
    <div className="aw-listener-between">
      <strong>{t('runs.eventInfo', { type: event.type, id: event.id })}</strong>
      <small>{date(event.createdAt)}</small>
    </div>
    {event.summary && <span>{event.summary}</span>}
    <div className="aw-listener-row">
      <span>{status(event.action)}</span>
      <Tag>{status(event.status)}</Tag>
      {event.finishedAt && <small>{t('runs.finished')} {date(event.finishedAt)}</small>}
      {event.downstreamDispatchId && <small>{t('runs.dispatch', { id: event.downstreamDispatchId })}</small>}
    </div>
    {event.reason && <small>{status(event.reason)}</small>}
    {event.actionError && <Typography.Text type="danger">
      {t('runs.actionError', { error: status(event.actionError) })}
    </Typography.Text>}
  </div>);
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
    {details && <Modal open title={t('runs.detailTitle')} width={640} footer={null} onCancel={() => setDetails(false)} loading={detail.isLoading}>
      {detail.isError && <Alert type="error" message={t('loadError')} />}
      {data && <div className="aw-listener-stack">
        <b>{targetLabel(data)}</b>
        <span>{t('version', { name: data.templateKey, version: data.templateVersion })}</span>
        <div className="aw-listener-grid">{fields}</div>
        {data.reason && <span>{status(data.reason)}</span>}
        <span>{data.listenerRunId}</span>
        <span>{t('runs.actionId', { id: data.lastActionId ?? missing })}</span>
        <span>{t('runs.dispatch', { id: data.downstreamDispatchId ?? missing })}</span>
        {data.receipt && <span>{t('runs.receipt')} {status(data.receipt)}</span>}
        {data.lastResult && <details>
          <summary>{t('runs.lastResult')}</summary>
          <pre>{JSON.stringify(data.lastResult, null, 2)}</pre>
        </details>}
        <strong>{t('runs.history')}</strong>
        <div>{events?.length ? events : t('runs.noEvents')}</div>
      </div>}
    </Modal>}
  </Space>;
}
