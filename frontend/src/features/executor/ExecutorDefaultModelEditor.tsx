import { useEffect, useMemo, useRef, useState } from 'react';
import { Select } from '@/shared/ui/AdaptiveSelect';
import { Alert, Button, Form, Modal, Space, Tooltip, Typography, message } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/shared/auth/store';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useLocalizedValidation } from '@/shared/i18n/useLocalizedValidation';
import { ApiError } from '@/shared/types/common';
import {
  applyExecutorLaunchCommand,
  getExecutorLaunchConfig,
  getExecutorModelCatalog,
  updateExecutorLaunchConfig,
  type ExecutorLaunchConfig,
  type ExecutorRestartMode,
  type ExecutorVO,
} from './api';
import {
  chooseQoderModel,
  qoderOptionsForModel,
  qoderProviderForClientKind,
  resolveQoderLaunchOptions,
  resolveQoderModelOptions,
} from './qoderOptions';
import { ModelCatalogRefreshButton } from './ModelCatalogRefreshButton';

const ERROR_KEYS: Record<string, string> = {
  '17001': 'executorMissing',
  '17005': 'configChanged',
  '17006': 'modelUnavailable',
  '17007': 'configIncomplete',
  '17008': 'temporaryOverrideUnsupported',
  '17011': 'clientKindMissingError',
};

interface DefaultModelFormValues {
  clientKind?: string;
  model?: string;
  reasoningEffort?: string;
  contextWindow?: string;
}

function errorText(error: unknown, fallback: string, translate: (key: string) => string): string {
  if (error instanceof ApiError) {
    if (Object.prototype.hasOwnProperty.call(ERROR_KEYS, error.code)) return translate(ERROR_KEYS[error.code]);
    if (error.code === '10000') return fallback;
    return error.message || fallback;
  }
  return fallback;
}

export function ExecutorDefaultModelEditor({ executor, restartPending = false }: {
  executor: ExecutorVO;
  restartPending?: boolean;
}) {
  const kindMissing = !executor.clientKind || !executor.clientKind.trim();
  const knownProvider = qoderProviderForClientKind(executor.clientKind);
  if (!kindMissing && !knownProvider) return null;
  return <DefaultModelEditor executor={executor} restartPending={restartPending} kindMissing={kindMissing} knownProvider={knownProvider} />;
}

function DefaultModelEditor({
  executor,
  restartPending,
  kindMissing,
  knownProvider,
}: {
  executor: ExecutorVO;
  restartPending: boolean;
  kindMissing: boolean;
  knownProvider: ReturnType<typeof qoderProviderForClientKind>;
}) {
  const { t } = useTranslation('executor');
  const queryClient = useQueryClient();
  const runAccessCommand = useAccessCommand();
  const [form] = Form.useForm<DefaultModelFormValues>();
  useLocalizedValidation(form, true);
  const accessLevel = useAuthStore((state) => state.accessLevel);
  const readOnlyDomains = useAuthStore((state) => state.readOnlyDomains);
  const canEdit = (accessLevel === 'READ_WRITE' || accessLevel === 'ADMIN')
    && !readOnlyDomains.includes('EXECUTOR');
  const formClientKind = Form.useWatch('clientKind', form);
  const provider = kindMissing ? qoderProviderForClientKind(formClientKind) : knownProvider;
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [policyModalOpen, setPolicyModalOpen] = useState(false);
  const initialized = useRef(false);
  const configQuery = useQuery({
    queryKey: ['executor-launch-config', executor.id],
    queryFn: () => getExecutorLaunchConfig(executor.id),
    retry: false,
  });
  const catalogQuery = useQuery({
    queryKey: ['executor-model-catalog', provider],
    queryFn: () => getExecutorModelCatalog(provider!),
    enabled: Boolean(provider),
    retry: false,
  });
  const baseOptions = useMemo(
    () => resolveQoderModelOptions(catalogQuery.isError ? undefined : catalogQuery.data?.models),
    [catalogQuery.data, catalogQuery.isError, t],
  );
  const savedModel = configQuery.data?.model ?? null;
  const modelOptions = useMemo(
    () => (savedModel && !baseOptions.some((option) => option.value === savedModel)
      ? [...baseOptions, { value: savedModel, label: savedModel }]
      : baseOptions),
    [baseOptions, savedModel],
  );
  const formModel = Form.useWatch('model', form) ?? 'auto';
  const qoderOptions = qoderOptionsForModel(formModel);
  const clientKindOptions = useMemo(() => [
    { value: 'QODER_CLI', label: t('clientKindQoder') },
    { value: 'QODER_CN_CLI', label: t('clientKindQoderCn') },
  ], [t]);
  const savedModelUnavailable = Boolean(
    provider
    && savedModel
    && catalogQuery.isSuccess
    && !baseOptions.some((option) => option.value === savedModel),
  );
  const applyBlockReason = executor.status !== 'ONLINE' ? t('onlineCommandOffline')
    : !executor.launchCommandSupported ? t('onlineCommandUnsupported')
      : !executor.restartPolicySupported ? t('onlineRestartPolicyUnsupported')
        : restartPending ? t('onlineCommandPending')
          : null;

  useEffect(() => {
    if (configQuery.data && !initialized.current) {
      form.setFieldsValue({
        model: configQuery.data.model ?? undefined,
        reasoningEffort: configQuery.data.reasoningEffort ?? undefined,
        contextWindow: configQuery.data.contextWindow ?? undefined,
      });
      initialized.current = true;
    }
  }, [configQuery.data, form]);

  useEffect(() => {
    if (!kindMissing || !provider) return;
    const current = form.getFieldValue('model');
    if (current && (catalogQuery.isLoading || baseOptions.some((option) => option.value === current))) return;
    const next = chooseQoderModel(baseOptions, current);
    if (next && next !== current) {
      form.setFieldsValue(resolveQoderLaunchOptions(next, form.getFieldsValue()));
    }
  }, [kindMissing, provider, catalogQuery.isLoading, baseOptions, form]);

  const syncSavedConfig = (saved: ExecutorLaunchConfig) => {
    queryClient.setQueryData(['executor-launch-config', executor.id], saved);
    queryClient.setQueryData(['executor-model-upgrade-policy', executor.id], saved);
    void queryClient.invalidateQueries({ queryKey: ['executor-launch-command', executor.id] });
  };

  const handleModelChange = (model: string) => {
    form.setFieldsValue(resolveQoderLaunchOptions(model, form.getFieldsValue()));
  };

  const resetDraft = () => {
    const data = configQuery.data;
    form.setFieldsValue({
      clientKind: undefined,
      model: data?.model ?? undefined,
      reasoningEffort: data?.reasoningEffort ?? undefined,
      contextWindow: data?.contextWindow ?? undefined,
    });
    form.setFields([
      { name: 'clientKind', errors: [] },
      { name: 'model', errors: [] },
      { name: 'reasoningEffort', errors: [] },
      { name: 'contextWindow', errors: [] },
    ]);
  };

  const persistModelConfig = async (): Promise<ExecutorLaunchConfig | null> => {
    let values: DefaultModelFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return null;
    }
    const config = configQuery.data;
    if (!config) {
      message.error(t('configReadSaveFailed'));
      return null;
    }
    const sameValues = !kindMissing
      && (config.model ?? null) === (values.model ?? null)
      && (config.reasoningEffort ?? null) === (values.reasoningEffort ?? null)
      && (config.contextWindow ?? null) === (values.contextWindow ?? null);
    if (sameValues) return config;
    setSaving(true);
    try {
      const saved = await updateExecutorLaunchConfig(executor.id, {
        ...(kindMissing ? { clientKind: values.clientKind } : {}),
        model: values.model,
        reasoningEffort: values.reasoningEffort,
        contextWindow: values.contextWindow,
        memoryMode: config.memoryMode ?? 'platform',
        maxConcurrentDispatches: config.maxConcurrentDispatches ?? 10,
        version: config.version,
      });
      syncSavedConfig(saved);
      if (kindMissing) void queryClient.invalidateQueries({ queryKey: ['executors'] });
      return saved;
    } catch (error) {
      if (error instanceof ApiError && error.code === '17005') {
        message.error(t('configChanged'));
        await configQuery.refetch();
      } else if (error instanceof ApiError && error.code === '17006') {
        message.error(t('modelUnavailable'));
        await configQuery.refetch();
      } else {
        message.error(errorText(error, t('configSaveFailed'), t));
      }
      return null;
    } finally {
      setSaving(false);
    }
  };

  const saveModel = () => {
    runAccessCommand('READ_WRITE', t('accessSaveDefaultModel'), async () => {
      if (saving || applying) return;
      if (await persistModelConfig()) message.success(t('defaultModelSaved'));
    }, 'EXECUTOR');
  };

  const applyDefaultModel = (mode: ExecutorRestartMode) => {
    runAccessCommand('READ_WRITE', t('accessApplyDefaultModel'), async () => {
      if (applyBlockReason || applying || saving) return;
      setPolicyModalOpen(false);
      const saved = await persistModelConfig();
      if (!saved) return;
      setApplying(true);
      try {
        const result = await applyExecutorLaunchCommand(executor.id, saved.version, mode);
        void queryClient.invalidateQueries({ queryKey: ['executors'] });
        if (result?.status === 'FAILED') message.error(t('defaultModelApplyFailed'));
        else message.success(t('defaultModelApplyRequested'));
      } catch (error) {
        if (error instanceof ApiError && error.code === '17005') {
          message.error(t('configChanged'));
          await configQuery.refetch();
        } else {
          message.error(t('defaultModelSavedApplyFailedWithReason', {
            reason: errorText(error, t('restartRequestFailed'), t),
          }));
        }
      } finally {
        setApplying(false);
      }
    }, 'EXECUTOR');
  };

  return (
    <section className="executor-default-model" aria-label={t('defaultModelLabel')}>
      <div className="executor-section-head">
        <Typography.Title level={5}>{t('defaultModelLabel')}</Typography.Title>
        <ModelCatalogRefreshButton provider={provider} size="small" />
      </div>
      <Typography.Paragraph type="secondary">{t('defaultModelHelp')}</Typography.Paragraph>
      {configQuery.isError && (
        <Alert
          type="error"
          showIcon
          message={t('configReadFailed')}
          action={<Button onClick={() => configQuery.refetch()}>{t('modelUpgradePolicyRetry')}</Button>}
        />
      )}
      {configQuery.isLoading && <Typography.Paragraph type="secondary">{t('configLoading')}</Typography.Paragraph>}
      {configQuery.data && (
        <>
          {savedModelUnavailable && (
            <Alert type="warning" showIcon message={t('modelUnavailable')} style={{ marginBottom: 12 }} />
          )}
          {!configQuery.data.model && !formModel && (
            <Alert type="warning" showIcon message={t('defaultModelNotConfigured')} style={{ marginBottom: 12 }} />
          )}
          <Form
            form={form}
            layout="vertical"
            disabled={!canEdit || saving || applying}
            onFinish={saveModel}
          >
            {kindMissing && (
              <Form.Item
                name="clientKind"
                label={t('clientKind')}
                rules={[{ required: true, message: t('selectClient') }]}
                extra={t('missingKindExtra')}
              >
                <Select options={clientKindOptions} />
              </Form.Item>
            )}
            <div className="executor-model-field">
              <Form.Item
                name="model"
                label={t('qoderModel')}
                rules={[
                  { required: true, message: t('selectModel') },
                  {
                    validator: async (_rule, value) => {
                      if (!value) return;
                      if (provider && catalogQuery.isSuccess && !baseOptions.some((option) => option.value === value)) {
                        throw new Error(t('modelUnavailable'));
                      }
                    },
                  },
                ]}
              >
                <Select<string>
                  showSearch
                  optionFilterProp="label"
                  options={modelOptions}
                  loading={catalogQuery.isLoading}
                  placeholder={t('selectModel')}
                  onChange={handleModelChange}
                />
              </Form.Item>
              <ModelCatalogRefreshButton provider={provider} />
            </div>
            <div className="executor-form-row">
              <Form.Item name="reasoningEffort" label={t('reasoning')} rules={[{ required: true, message: t('required') }]}>
                <Select options={qoderOptions.reasoningEfforts} />
              </Form.Item>
              <Form.Item name="contextWindow" label={t('context')} rules={[{ required: true, message: t('required') }]}>
                <Select options={qoderOptions.contextWindows} />
              </Form.Item>
            </div>
            {canEdit && (
              <div className="executor-policy-actions">
                <Button onClick={resetDraft} disabled={saving || applying}>{t('modelUpgradePolicyCancel')}</Button>
                <span className="executor-policy-actions-spacer" />
                <Tooltip title={applyBlockReason}>
                  <span>
                    <Button
                      onClick={() => setPolicyModalOpen(true)}
                      disabled={saving || applying || Boolean(applyBlockReason)}
                    >
                      {t('saveAndApplyDefaultModel')}
                    </Button>
                  </span>
                </Tooltip>
                <Button type="primary" htmlType="submit" loading={saving}>{t('saveConfig')}</Button>
              </div>
            )}
          </Form>
        </>
      )}
      <Modal
        className="executor-modal"
        title={t('restartPolicyTitle')}
        open={policyModalOpen}
        closable={{ 'aria-label': t('close') }}
        onCancel={() => setPolicyModalOpen(false)}
        footer={(
          <Space wrap>
            <Button onClick={() => setPolicyModalOpen(false)}>{t('cancel')}</Button>
            <Button
              danger
              disabled={Boolean(applyBlockReason) || applying || saving}
              onClick={() => applyDefaultModel('FORCE')}
            >
              {t('restartForce')}
            </Button>
            <Button
              type="primary"
              disabled={Boolean(applyBlockReason) || applying || saving}
              onClick={() => applyDefaultModel('WHEN_IDLE')}
            >
              {t('restartWhenIdle')}
            </Button>
          </Space>
        )}
      >
        <Typography.Paragraph>{t('restartWhenIdleHelp')}</Typography.Paragraph>
        <Alert type="warning" showIcon message={t('restartForceHelp')} />
      </Modal>
    </section>
  );
}
