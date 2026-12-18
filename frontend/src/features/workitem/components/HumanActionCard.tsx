import { useRef, useState } from 'react';
import { Alert, Button, Collapse, Input, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { MarkdownView } from '@/shared/ui/MarkdownView';
import type { Workitem } from '@/shared/types/workitem';
import { HumanInterventionAlert } from './HumanInterventionBadge';

export interface HumanAction {
  eventId: number;
  dispatchId: number;
  expectedVersion: number;
  returnAgentId: number;
  returnAgentName: string;
  summaryMd: string | null;
  documents: Array<{ id: number; name: string; contentMd: string | null }>;
  canContinue: boolean;
  blockedReason: string | null;
}

export function HumanActionCard({ item, canWrite, isAssignee }: {
  item: Workitem; canWrite: boolean; isAssignee: boolean;
}) {
  const { t } = useTranslation('workitem');
  const query = useQuery({
    queryKey: ['workitem', String(item.id), 'human-action', item.version],
    queryFn: async () => (await apiClient.get<HumanAction | null>(`/api/workitems/${item.id}/human-action`)).data,
    enabled: isAssignee,
    refetchInterval: current => current.state.data?.canContinue === false ? 15000 : false,
  });
  if (!isAssignee) return <HumanInterventionAlert item={item} />;
  if (!query.data) return <>
    <HumanInterventionAlert item={item} />
    {query.isError && <Alert type="error" message={t('humanAction.loadFailed')}
      action={<Button onClick={() => query.refetch()}>{t('humanAction.reload')}</Button>} />}
  </>;
  return <HumanActionForm key={`${item.id}:${query.data.eventId}`} item={item} action={query.data}
    canWrite={canWrite} refresh={() => query.refetch()} />;
}

function HumanActionForm({ item, action, canWrite, refresh }: {
  item: Workitem; action: HumanAction; canWrite: boolean; refresh: () => unknown;
}) {
  const { t } = useTranslation('workitem');
  const queryClient = useQueryClient();
  const [response, setResponse] = useState('');
  const [failure, setFailure] = useState('');
  const [completed, setCompleted] = useState(false);
  const submitting = useRef(false);
  const mutation = useMutation({
    mutationFn: async () => (await apiClient.post(`/api/workitems/${item.id}/human-action/continue`, {
      eventId: action.eventId, expectedVersion: action.expectedVersion, response: response.trim(),
    })).data,
    onSuccess: async () => {
      setCompleted(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workitem', String(item.id)] }),
        queryClient.invalidateQueries({ queryKey: ['workitems'] }),
      ]);
    },
  });
  async function submit() {
    if (submitting.current || completed || !response.trim() || !canWrite || !action.canContinue) return;
    submitting.current = true; setFailure('');
    try { await mutation.mutateAsync(); }
    catch { setFailure(t('humanAction.submitFailed')); refresh(); }
    finally { submitting.current = false; }
  }
  if (completed) return <Alert type="success" showIcon style={{ marginBottom: 16 }}
    message={t('humanAction.submitted', { name: action.returnAgentName })} />;
  const responseId = `human-action-response-${action.eventId}`;
  return <Alert className="aw-human-action" type="warning" showIcon
    message={t('humanAction.title')}
    description={<Space direction="vertical" size={12} style={{ width: '100%' }}>
      {action.summaryMd && <MarkdownView content={action.summaryMd} />}
      <Typography.Text strong>{t('humanAction.returnTo', { name: action.returnAgentName })}</Typography.Text>
      <Typography.Text type="secondary">{t('humanAction.returnHelp')}</Typography.Text>
      {action.documents.length > 0 && <Collapse style={{ width: '100%' }}
        defaultActiveKey={action.summaryMd ? [] : [String(action.documents[0].id)]}
        items={action.documents.map(doc => ({ key: String(doc.id),
          label: t('humanAction.details', { name: doc.name.split('/').pop() }),
          children: doc.contentMd ? <MarkdownView content={doc.contentMd} />
            : <Typography.Text type="danger">{t('humanAction.reportUnavailable')}</Typography.Text>,
        }))} />}
      <label htmlFor={responseId}>{t('humanAction.responseLabel')}</label>
      <Input.TextArea id={responseId} value={response} onChange={event => setResponse(event.target.value)}
        placeholder={t('humanAction.responsePlaceholder')} maxLength={8000} autoSize={{ minRows: 3, maxRows: 8 }}
        disabled={!canWrite || mutation.isPending} />
      {!canWrite && <Typography.Text>{t('humanAction.readOnly')}</Typography.Text>}
      {action.blockedReason && <Typography.Text type="danger">{action.blockedReason}</Typography.Text>}
      {failure && <Alert type="error" message={failure} showIcon />}
      <Button type="primary" onClick={submit} loading={mutation.isPending}
        disabled={!canWrite || !action.canContinue || !response.trim()}>{t('humanAction.continue')}</Button>
    </Space>}
    style={{ marginBottom: 16 }} />;
}
