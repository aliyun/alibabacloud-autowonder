import { useState } from 'react';
import { Alert, Button, Input, Radio, Select, Typography } from 'antd';
import type { UseMutationResult } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '@/shared/i18n/format';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import type { ListenerDefinition, ListenerSource, Preview, previewListener } from './api';

type Request = Parameters<typeof previewListener>[0];
interface Props {
  templateKey: string;
  definition: ListenerDefinition;
  source?: ListenerSource;
  preview: UseMutationResult<Preview, Error, Request>;
  requestPreview: (request?: Request) => void;
  saving: boolean;
}

function example(definition: ListenerDefinition, registeredAt: string) {
  if (definition.mode === 'wait') return { state: definition.events[0].when.value };
  const item = definition.events.find(event => event.when.field === 'item.state')?.when.value;
  const states = [item, 'resolved', 'draft', item, item];
  return {
    state: 'open', items: states.map((state, index) => ({
      id: String(10 + index), state, revision: '1',
      changedAt: new Date(Date.parse(registeredAt) + (index * 2 - 1) * 60_000).toISOString(),
    })),
  };
}

export function TrialFields({ templateKey, definition, source, preview, requestPreview, saving }: Props) {
  const { t } = useTranslation('listener');
  const [mode, setMode] = useState<Request['mode']>('sample');
  const [registeredAt, setRegisteredAt] = useState(() => new Date(Date.now() - 900_000).toISOString());
  const [sample, setSample] = useState(() => JSON.stringify(source?.sample ?? example(definition, registeredAt), null, 2));
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const pending = preview.isPending || saving;
  const sampleMode = mode === 'sample';
  const reset = () => { setError(''); requestPreview(); };

  function run() {
    reset();
    const parameters: Record<string, unknown> = Object.create(null);
    for (const [name, field] of Object.entries(definition.parameterSchema.properties)) {
      const raw = values[name]?.trim();
      if (!raw && !definition.parameterSchema.required?.includes(name)) continue;
      const numeric = field.type === 'integer' || field.type === 'number';
      if (!raw || (numeric && !Number.isFinite(Number(raw))) ||
        (field.type === 'integer' && !Number.isSafeInteger(Number(raw))) ||
        (field.type === 'boolean' && !['true', 'false'].includes(raw))) {
        return setError(t('trial.invalidParameter', { name }));
      }
      parameters[name] = numeric ? Number(raw) : field.type === 'boolean' ? raw === 'true' : raw;
    }
    const args: Request = { templateKey, definition, parameters, mode };
    if (sampleMode) {
      try {
        const parsed = JSON.parse(sample);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
        args.sample = parsed;
        args.registeredAt = new Date(registeredAt).toISOString();
      } catch {
        return setError(t('trial.invalidSample'));
      }
    }
    requestPreview(args);
  }

  const inputs = Object.entries(definition.parameterSchema.properties).map(([name, field]) =>
    <label key={name}>{name}<Input aria-label={name} value={values[name] ?? ''} disabled={pending}
      placeholder={field.description || field.type} onChange={e => {
        setValues({ ...values, [name]: e.target.value }); reset();
      }} /></label>);
  const choices = [
    { value: 'sample', label: t('trial.sample') },
    { value: 'live_readonly', label: t('trial.live') },
  ];
  const samples = [{ value: 'default', label: t('trial.example') }, { value: 'timeout', label: t('trial.timeout') }];
  if (definition.mode === 'wait') samples.push(...definition.events.map(row => ({ value: row.key, label: row.name })));
  function selectSample(key: string) {
    const state = definition.events.find(row => row.key === key)?.when.value;
    const parsed = key === 'timeout' ? { errorCode: 'TIMEOUT' } : state ? { state } : source?.sample ??
      example(definition, Number.isFinite(Date.parse(registeredAt)) ? registeredAt : new Date().toISOString());
    setSample(JSON.stringify(parsed, null, 2));
    reset();
  }
  const result = preview.data;
  const exclusions = result?.excluded?.map((row, index) => {
    const reason = row.reason === 'HISTORY' ? t('trial.history') : row.reason === 'PROCESSED' ? t('trial.processed')
      : row.state === 'resolved' ? t('trial.resolved') : row.state === 'draft' ? t('trial.draft') :
        row.reason === 'FILTERED' ? t('trial.filtered') : row.reason;
    return <li key={index}>{t('trial.excluded', { id: row.id, reason })}</li>;
  });
  const events = result?.events?.map((event, index) => {
    const name = definition.events.find(row => row.key === event.key)?.name ?? event.key;
    const summary = [name, event.id, event.summary].filter(Boolean).join(' · ');
    return <li key={index}>{summary}</li>;
  });
  return <div className="aw-listener-stack">
    <Radio.Group options={choices} value={mode} disabled={pending} onChange={e => { setMode(e.target.value); reset(); }} />
    <Typography.Text type="secondary">{t('trial.help')}</Typography.Text>
    <div className="aw-listener-grid">{inputs}</div>
    {sampleMode && <>
      <div className="aw-listener-row">
        <Select<string> aria-label={t('trial.example')} value={undefined} placeholder={t('trial.example')} disabled={pending}
          options={samples} onChange={selectSample} />
        <label>{t('trial.registeredAt')}
          <Input value={registeredAt} disabled={pending} onChange={e => { setRegisteredAt(e.target.value); reset(); }} />
        </label>
      </div>
      <label>{t('trial.sampleJson')}
        <Input.TextArea rows={6} value={sample} disabled={pending} onChange={e => { setSample(e.target.value); reset(); }} />
      </label>
    </>}
    <Button icon={<AwStrokeIcon name="play" />} onClick={run} disabled={saving} loading={preview.isPending}>{t('trial.run')}</Button>
    {(error || preview.error) && <Alert type="error" message={error || preview.error?.message} />}
    {result && (result.complete ? (
      <Alert type="success" message={t('trial.complete', { total: result.events?.length ?? 0 })}
        description={<>
          {result.observedAt && <div>{formatDateTime(result.observedAt)}</div>}
          <ul>{events}{exclusions}</ul>
        </>} />
    ) : <Alert type="warning" message={t('trial.failed', { code: result.errorCode ?? t('loadError') })} />)}
  </div>;
}
