import { useState } from 'react';
import { Alert, Button, Checkbox, Input, InputNumber, Modal, Radio, Select, Spin, Steps, Typography, message } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useAuthStore } from '@/shared/auth/store';
import { createUuidV4 } from '@/shared/lib/uuid';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { i18n } from '@/shared/i18n';
import { validInterval } from './bindings';
import { fieldNames, getTemplate, listSources, previewListener, registerTemplate } from './api';
import type { ListenerDefinition, ListenerEvent, ListenerMode, ListenerSource, ListenerTemplate, SourceRef, TemplateRef } from './api';
import { TrialFields } from './TrialFields';
import './listener.css';

const sourceId = (ref: SourceRef) => `${ref.kind}:${ref.key}@${ref.version}`;
const validKey = (key: string) => /^[a-zA-Z0-9._-]{1,96}$/.test(key);
const supports = (source: ListenerSource, mode: ListenerMode) => !source.modes || source.modes.includes(mode);
const eventOf = (key: string, name: string, value: string, field: ListenerEvent['when']['field'] = 'state'): ListenerEvent =>
  ({ key, name, when: { field, op: 'eq', value } });

function defaults(source: ListenerSource, mode: ListenerMode): ListenerDefinition {
  const continuous = mode === 'continuous';
  return {
    name: '', description: '', mode,
    defaultIntervalSeconds: continuous ? 900 : 300, maxConcurrency: 10,
    sourceRef: source.sourceRef,
    parameterSchema: { required: [], additionalProperties: false, ...source.parameterSchema },
    fieldMap: continuous ? {
      state: '/state', items: '/items', id: '/id', revision: '/revision', changedAt: '/changedAt',
      itemState: '/state', summary: '/summary', ...source.fieldMap,
    } : { state: source.fieldMap?.state ?? '/state' },
    ...(continuous ? { startBoundary: 'registration', trackRevision: source.supportsRevision !== false } as const : {}),
    events: continuous ? [
      eventOf('feedback', i18n.t('listener:event.feedback'), 'published_unresolved', 'item.state'),
      eventOf('merged', i18n.t('listener:event.merged'), 'merged'),
      eventOf('closed', i18n.t('listener:event.closed'), 'closed'),
    ] : [
      eventOf('success', i18n.t('listener:event.success'), 'success'),
      eventOf('failed', i18n.t('listener:event.failed'), 'failed'),
    ],
  };
}

interface Props { template?: TemplateRef; onClose: () => void; onSaved: () => void }
export function ListenerEditor(props: Props) {
  const { t } = useTranslation('listener');
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const { template, onClose } = props;
  const sources = useQuery({ queryKey: ['listener-sources', workspace], queryFn: listSources });
  const editor = useQuery({
    queryKey: ['listener-template', workspace, template?.templateKey, template?.templateVersion],
    queryFn: () => getTemplate(template!), enabled: !!template,
  });
  if (sources.data?.length && (!template || editor.data)) {
    return <Wizard {...props} sources={sources.data} initial={editor.data} />;
  }
  const failed = sources.isError || editor.isError;
  return <Modal open title={t('type')} footer={null} onCancel={onClose}>
    {!failed && (sources.isLoading || editor.isLoading) ? <Spin /> :
      <Alert type="warning" message={t(failed ? 'loadError' : 'source.missing')} />}
  </Modal>;
}

function Wizard({ sources, initial, onClose, onSaved }: Props & { sources: ListenerSource[]; initial?: ListenerTemplate }) {
  const { t } = useTranslation('listener');
  const client = useQueryClient();
  const access = useAccessCommand();
  const [phase, setPhase] = useState(0);
  const [definition, setDefinition] = useState(() => initial?.definition ?? defaults(sources[0], sources[0].modes?.[0] ?? 'continuous'));
  const [key, setKey] = useState(() => initial?.templateKey ?? createUuidV4());
  const [saveKey, setSaveKey] = useState(createUuidV4);
  const [error, setError] = useState('');
  const preview = useMutation({ mutationFn: previewListener });
  // Mutation notifications are batched. Invalidate the matching request in the same render as the input edit.
  const [trial, setTrial] = useState<Parameters<typeof previewListener>[0]>();
  const canSave = !!trial && trial === preview.variables && preview.data?.complete === true;
  function requestPreview(request?: Parameters<typeof previewListener>[0]) {
    setTrial(request);
    if (request) preview.mutate(request);
    else preview.reset();
  }
  const save = useMutation({
    mutationFn: registerTemplate,
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['listener-templates'] });
      message.success(t('saved'));
      onSaved();
    },
  });
  const source = sources.find(row => sourceId(row.sourceRef) === sourceId(definition.sourceRef));
  const continuous = definition.mode === 'continuous';
  const pending = save.isPending || preview.isPending;

  function change(patch: Partial<ListenerDefinition>) {
    setDefinition(current => ({ ...current, ...patch }));
    setError('');
    setSaveKey(createUuidV4());
    save.reset();
    requestPreview();
  }

  function selectSource(next: ListenerSource, mode: ListenerMode) {
    const nextDef = defaults(next, mode);
    const isSameMode = definition.mode === mode;
    change({
      startBoundary: undefined, trackRevision: undefined, ...nextDef, name: definition.name, description: definition.description, maxConcurrency: definition.maxConcurrency,
      ...(isSameMode && { events: definition.events, defaultIntervalSeconds: definition.defaultIntervalSeconds }),
    });
  }

  function advance() {
    if (phase === 0) {
      if (!definition.name.trim() || !validKey(key)) return setError(t('invalidName'));
      if (!validInterval(definition.defaultIntervalSeconds)) return setError(t('invalidInterval'));
      if (!Number.isInteger(definition.maxConcurrency) || definition.maxConcurrency < 1 || definition.maxConcurrency > 10000) {
        return setError(t('invalidConcurrency'));
      }
    }
    if (phase === 1) {
      if (!source || !supports(source, definition.mode) || !Object.keys(definition.parameterSchema.properties).length) return setError(t('source.missing'));
      if (!definition.fieldMap.state || !Object.values(definition.fieldMap).every(path => path.startsWith('/'))) {
        return setError(t('source.invalidFields'));
      }
      if (continuous && definition.fieldMap.items && (!definition.fieldMap.id || !definition.fieldMap.itemState)) {
        return setError(t('source.invalidFields'));
      }
    }
    if (phase === 2) {
      const keys = new Set(definition.events.map(event => event.key));
      if (keys.size !== definition.events.length || definition.events.some(event => !validKey(event.key) ||
        !event.name?.trim() || !event.when.value.trim() || (event.when.field === 'item.state' && !definition.fieldMap.items)) ||
        !definition.events.some(event => event.when.field === 'state')) return setError(t('event.invalid'));
      if (continuous && definition.fieldMap.items && (
        (definition.startBoundary === 'registration' && (!definition.fieldMap.changedAt || source?.supportsRegistration === false)) ||
        (definition.trackRevision && !definition.fieldMap.revision))) return setError(t('source.boundaryError'));
    }
    setError('');
    setPhase(phase + 1);
  }

  function publish() {
    if (!canSave) return;
    access('READ_WRITE', t('save'), () => save.mutate({
      templateKey: key, expectedVersion: initial?.templateVersion ?? 0, idempotencyKey: saveKey, definition,
    }), 'SKILL');
  }
  const stages = ['basic', 'source', 'events', 'trial'] as const;
  const title = t(initial ? 'edit' : 'create');
  const last = phase === stages.length - 1;
  const modes: ListenerMode[] = ['continuous', 'wait'];
  const basics = <div className="aw-listener-stack">
    <div className="aw-listener-grid">
      <label>{t('name')}<Input maxLength={128} value={definition.name} onChange={e => change({ name: e.target.value })} /></label>
      <label>{t('templateKey')}<Input value={key} disabled={!!initial} onChange={e => { setKey(e.target.value); change({}); }} /></label>
      <label>{t('interval')}
        <InputNumber min={1} max={1440} value={definition.defaultIntervalSeconds / 60}
          onChange={minutes => change({ defaultIntervalSeconds: (minutes ?? 0) * 60 })} />
      </label>
      <label>{t('concurrency')}
        <InputNumber aria-label={t('concurrency')} min={1} max={10000} value={definition.maxConcurrency} onChange={value => change({ maxConcurrency: value ?? 0 })} />
      </label>
    </div>
    <Typography.Text type="secondary">{t('capacityHelp')}</Typography.Text>
    <label>{t('description')}
      <Input.TextArea rows={2} value={definition.description} onChange={e => change({ description: e.target.value })} />
    </label>
    <Radio.Group aria-label={t('mode')} disabled={!!initial} value={definition.mode}
      options={modes.map(mode => ({ value: mode, label: t(mode), disabled: !sources.some(row => supports(row, mode)) }))}
      onChange={e => {
        const next = sources.find(row => supports(row, e.target.value));
        if (next) selectSource(next, e.target.value);
      }} />
    <Alert type="info" showIcon message={t(continuous ? 'binding.background' : 'binding.waitHelp')} />
  </div>;

  return <Modal open width={720} title={title} maskClosable={false} onCancel={onClose} closable={!pending}
    footer={[
      <Button key="cancel" onClick={onClose} disabled={pending}>{t('cancel')}</Button>,
      phase > 0 && <Button key="back" disabled={pending} onClick={() => { setError(''); setPhase(phase - 1); requestPreview(); }}>{t('back')}</Button>,
      last ? <Button key="save" type="primary" loading={save.isPending} disabled={!canSave}
        onClick={publish}>{t(initial ? 'upgrade' : 'save')}</Button> :
        <Button key="next" type="primary" onClick={advance}>{t('next')}</Button>,
    ]}>
    <div className="aw-listener-stack">
      <Steps size="small" current={phase} items={stages.map(stage => ({ title: t(`phase.${stage}`) }))} />
      {phase === 0 && basics}
      {phase === 1 && <SourceFields {...{ sources, source, definition, change }} choose={next => selectSource(next, definition.mode)} />}
      {phase === 2 && <Events {...{ source, definition, change }} />}
      {last && <TrialFields templateKey={key} definition={definition} source={source} preview={preview}
        requestPreview={requestPreview} saving={save.isPending} />}
      {(error || save.error) && <Alert type="error" showIcon message={error || save.error?.message} />}
    </div>
  </Modal>;
}

interface StageProps {
  source?: ListenerSource;
  definition: ListenerDefinition;
  change: (patch: Partial<ListenerDefinition>) => void;
}

function SourceFields({ sources, source, definition, change, choose }: StageProps & {
  sources: ListenerSource[]; choose: (row: ListenerSource) => void;
}) {
  const { t } = useTranslation('listener');
  const available = sources.filter(row => supports(row, definition.mode));
  const schema = definition.parameterSchema;
  const params = Object.entries(source?.parameterSchema.properties ?? {}).map(([name, spec]) => {
    const field = schema.properties[name];
    const required = source?.parameterSchema.required?.includes(name);
    function update(include: boolean, description?: string) {
      const properties = { ...schema.properties };
      if (include) properties[name] = { ...(field ?? spec), description };
      else delete properties[name];
      change({ parameterSchema: { ...schema, properties, required: schema.required?.filter(key => key in properties) ?? [] } });
    }
    return <div key={name} className="aw-listener-row">
      <Checkbox disabled={required} checked={!!field} onChange={e => update(e.target.checked, spec.description)}>
        {t(required ? 'source.required' : 'source.optional', { name, type: spec.type })}
      </Checkbox>
      <Input aria-label={t('source.parameter', { name })} disabled={!field} value={field?.description ?? ''}
        placeholder={t('description')} onChange={e => update(true, e.target.value)} />
    </div>;
  });
  const fields = definition.mode === 'wait' ? fieldNames.slice(0, 1) : fieldNames;
  const pointers = fields.map(name => {
    function update(path: string) {
      const fieldMap = { ...definition.fieldMap };
      if (path) fieldMap[name] = path;
      else delete fieldMap[name];
      change({ fieldMap });
    }
    return <label key={name}>{t(`field.${name}`)}
      <Input value={definition.fieldMap[name] ?? ''} onChange={e => update(e.target.value)} />
    </label>;
  });
  return <div className="aw-listener-stack">
    <label>{t('source.authorized')}
      <Select showSearch optionFilterProp="label" value={source && sourceId(source.sourceRef)}
        options={available.map(row => ({
          value: sourceId(row.sourceRef),
          label: t('source.option', { name: row.name, kind: t(`source.${row.sourceRef.kind}`), version: row.sourceRef.version }),
        }))}
        onChange={id => {
          const next = available.find(row => sourceId(row.sourceRef) === id);
          if (next) choose(next);
        }} />
    </label>
    {!source && <Alert type="warning" message={t('source.missing')} />}
    <Typography.Text type="secondary">{t('source.help')}</Typography.Text>
    {params}
    <b>{t('source.pointers')}</b>
    <div className="aw-listener-grid">{pointers}</div>
  </div>;
}

function Events({ source, definition, change }: StageProps) {
  const { t } = useTranslation('listener');
  const { events } = definition;
  const continuous = definition.mode === 'continuous';
  const fields = [{ value: 'state', label: t('field.state') }];
  if (continuous && definition.fieldMap.items) fields.push({ value: 'item.state', label: t('field.itemState') });
  const rows = events.map(({ key, name, when }, i) => {
    const update = (patch: Partial<ListenerEvent>) => change({
      events: events.map((event, index) => index === i ? { ...event, ...patch } : event),
    });
    return <div className="aw-listener-row" key={i}>
      <label>{t('event.name')}<Input value={name} onChange={e => update({ name: e.target.value })} /></label>
      <label>{t('event.key')}<Input value={key} onChange={e => update({ key: e.target.value })} /></label>
      <label>{t('event.field')}<Select value={when.field} options={fields} onChange={field => update({ when: { ...when, field } })} /></label>
      <label>{t('event.value')}<Input value={when.value} onChange={e => update({ when: { ...when, value: e.target.value } })} /></label>
      <Button type="text" danger aria-label={t('event.remove')} icon={<AwStrokeIcon name="trash" />}
        disabled={events.length === 1} onClick={() => change({ events: events.filter((_, index) => index !== i) })} />
    </div>;
  });
  const registration = definition.startBoundary === 'registration';
  return <div className="aw-listener-stack">
    {rows}
    <Button type="dashed" disabled={events.length >= 32} onClick={() => change({ events: [...events, eventOf('', '', '')] })}>
      {t('event.add')}
    </Button>
    {continuous && definition.fieldMap.items ? <>
      <Radio.Group aria-label={t('event.start')} value={definition.startBoundary} onChange={e => change({ startBoundary: e.target.value })}
        options={[
          { value: 'registration', label: t('event.registration'), disabled: source?.supportsRegistration === false },
          { value: 'snapshot', label: t('event.snapshot') },
        ]} />
      <Alert type={registration ? 'info' : 'warning'} message={t(registration ? 'event.delta' : 'event.snapshotHelp')} />
      <Checkbox checked={definition.trackRevision} disabled={source?.supportsRevision === false}
        onChange={e => change({ trackRevision: e.target.checked })}>{t('event.revision')}</Checkbox>
    </> : <Typography.Text type="secondary">{t('event.stateHelp')}</Typography.Text>}
  </div>;
}
