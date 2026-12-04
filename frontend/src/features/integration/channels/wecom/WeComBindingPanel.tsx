import { GROUP_INFO_COMMAND } from '../channelProtocol';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Drawer, Form, Input, Popconfirm, Select, Space, Tag, message } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Table } from '@/shared/theme/ThemedTable';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useLocalizedValidation } from '@/shared/i18n/useLocalizedValidation';
import { listAgents } from '@/features/agent/api';
import { deleteWeComBinding, listWeComBindings, saveWeComBinding, type WeComBinding, type WeComBindingRequest } from './wecomApi';

const ENABLED_STATUS = 'ENABLED';

export function WeComBindingPanel() {
  const { t } = useTranslation('integration');
  const runWithAccess = useAccessCommand();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState<WeComBinding>();
  const [form] = Form.useForm<WeComBindingRequest>();
  useLocalizedValidation(form, open);
  const bindings = useQuery({ queryKey: ['wecom-bindings'], queryFn: listWeComBindings, refetchInterval: 15000 });
  const agents = useQuery({ queryKey: ['agents-for-binding'], queryFn: () => listAgents({ page: 1, size: 200 }) });
  const refresh = () => client.invalidateQueries({ queryKey: ['wecom-bindings'] });
  const save = useMutation({
    mutationFn: (values: WeComBindingRequest) => saveWeComBinding(record?.id, {
      groupId: values.groupId.trim(), agentId: values.agentId, status: values.status, version: record?.version,
    }),
    onSuccess: () => { void refresh(); setOpen(false); message.success(t('wecomSaved')); },
    onError: (error: Error) => message.error(error.message || t('wecomSaveFailed')),
  });
  const remove = useMutation({
    mutationFn: deleteWeComBinding,
    onSuccess: () => { void refresh(); },
    onError: (error: Error) => message.error(error.message || t('wecomDeleteFailed')),
  });
  const edit = (value?: WeComBinding) => runWithAccess('ADMIN', value ? t('wecomEdit') : t('wecomNew'), () => {
    setRecord(value); form.resetFields();
    form.setFieldsValue(value ?? { groupId: '', status: 'ENABLED' }); setOpen(true);
  });
  const submit = () => runWithAccess('ADMIN', t('wecomSave'), async () => {
    try { save.mutate(await form.validateFields()); } catch { /* Form displays field errors. */ }
  });
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert type="info" showIcon message={t('wecomGuide', { command: GROUP_INFO_COMMAND })} />
      {bindings.error && <Alert type="error" message={t('wecomLoadFailed')} description={bindings.error.message} />}
      <Button type="primary" onClick={() => edit()}>{t('wecomNew')}</Button>
      <Table<WeComBinding> rowKey="id" loading={bindings.isLoading} dataSource={bindings.data ?? []} columns={[
        { title: t('wecomGroupId'), dataIndex: 'groupId' },
        { title: t('wecomAgent'), render: (_, row) => agents.data?.find((agent) => agent.id === row.agentId)?.name ?? row.agentId },
        { title: t('wecomStatus'), render: (_, row) => <Tag color={row.status === ENABLED_STATUS ? 'green' : 'default'}>{row.status === ENABLED_STATUS ? t('wecomEnabled') : t('wecomDisabled')}</Tag> },
        { title: t('wecomActions'), render: (_, row) => <Space>
          <Button onClick={() => edit(row)}>{t('wecomEdit')}</Button>
          <Popconfirm title={t('wecomDeleteConfirm')} okText={t('wecomDelete')} cancelText={t('wecomCancel')}
            onConfirm={() => runWithAccess('ADMIN', t('wecomDelete'), () => remove.mutate(row.id))}>
            <Button danger loading={remove.isPending}>{t('wecomDelete')}</Button>
          </Popconfirm>
        </Space> },
      ]} />
      <Drawer title={record ? t('wecomEdit') : t('wecomNew')} open={open} onClose={() => { if (!save.isPending) setOpen(false); }} destroyOnClose
        extra={<Button type="primary" loading={save.isPending} onClick={submit}>{t('wecomSave')}</Button>}>
        <Form form={form} layout="vertical" disabled={save.isPending}>
          <Form.Item name="groupId" label={t('wecomGroupId')} rules={[{ required: true, whitespace: true, message: t('wecomRequired') }]}><Input maxLength={256} /></Form.Item>
          <Form.Item name="agentId" label={t('wecomAgent')} rules={[{ required: true, message: t('wecomRequired') }]}>
            <Select showSearch optionFilterProp="label" loading={agents.isLoading} options={(agents.data ?? []).map((agent) => ({ label: agent.name, value: agent.id }))} />
          </Form.Item>
          <Form.Item name="status" label={t('wecomStatus')} rules={[{ required: true, message: t('wecomRequired') }]}>
            <Select options={[{ value: 'ENABLED', label: t('wecomEnabled') }, { value: 'DISABLED', label: t('wecomDisabled') }]} />
          </Form.Item>
        </Form>
      </Drawer>
    </Space>
  );
}
