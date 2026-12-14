import { useState } from 'react';
import { Alert, Button, Collapse, Form, Input, InputNumber, Popover, Select, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { useAuthStore } from '@/shared/auth/store';
import { listAllAgents } from '../agent/api';
import { listAllSdlcTemplatesFlat } from '../sdlc/api';
import { useTemplates } from './api';
import type { ListenerBinding, ListenerConfig, ListenerRoute, ListenerStepFields, ListenerTemplate, TemplateRef } from './api';
import { attachTemplate, readEvidence, waitForTemplate } from './bindings';
import type { Evidence, PreviousStep } from './bindings';
import './listener.css';

type Binding = ListenerBinding | ListenerConfig;
type Draft = ListenerStepFields & { code?: string };
interface EditorProps {
  wait: boolean;
  previous: PreviousStep[];
  value?: Draft;
  onChange?: (value: Draft) => void;
}
const refKey = ({ templateKey, templateVersion }: TemplateRef) => `${templateKey}@${templateVersion}`;

export function ListenerSummary({ step }: { step: ListenerStepFields }) {
  const { t } = useTranslation('listener');
  const items: Binding[] = step.listenerConfig ? [step.listenerConfig] : step.listenerBindings ?? [];
  if (!items.length) return null;
  const summary = items.map(row => (
    <div key={'bindingKey' in row ? row.bindingKey : refKey(row.templateRef)}>
      <b>{t('version', { name: row.templateRef.templateKey, version: row.templateRef.templateVersion })}</b>
      <div>{t('binding.period', { minutes: row.pollIntervalSeconds / 60 })}</div>
      {Object.entries(row.onEvent).map(([event, route]) =>
        <div key={event}>{t('binding.route', { event, action: t(`action.${route.action}`) })}</div>)}
    </div>
  ));
  return <Popover trigger={['hover', 'click', 'focus']} content={summary}>
    <Button size="small" type="text" aria-label={t('binding.summary')} icon={<AwStrokeIcon name="bell" />} />
  </Popover>;
}

export function ListenerStepEditor(props: EditorProps) {
  const { t } = useTranslation('listener');
  const label = props.wait ? t('binding.wait') : t('binding.optional');
  return <Collapse key={String(props.wait)} size="small" defaultActiveKey={props.wait ? ['bind'] : []}
    items={[{ key: 'bind', label, children: <StepFields {...props} /> }]} />;
}

function StepFields({ value = {}, onChange, previous, wait }: EditorProps) {
  const { t } = useTranslation('listener');
  const form = Form.useFormInstance();
  const json = Form.useWatch('gatePolicyJson', form) ?? form.getFieldValue('gatePolicyJson') ?? '';
  const { data = [], isLoading, isError } = useTemplates();
  const templates = data.filter(row => row.definition.mode === (wait ? 'wait' : 'continuous'));
  const evidence = wait ? readEvidence(previous.at(-1)?.gatePolicyJson).filter(entry => entry.cardinality === 'one') : readEvidence(json);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string>();
  const [targetKey, setTargetKey] = useState<string>();
  const bindings = value.listenerBindings ?? [];
  const active: Binding[] = wait ? value.listenerConfig ? [value.listenerConfig] : [] : bindings;
  const choices = templates.map(row => ({
    value: refKey(row), label: t('version', { name: row.definition.name, version: row.templateVersion }),
  }));
  const chosen = templates.find(row => refKey(row) === selected) ?? templates[0];
  const target = evidence.find(row => row.key === targetKey) ?? evidence[0];
  const showAdd = !wait || !value.listenerConfig;

  function replace(index: number, binding: Binding) {
    if ('targets' in binding) {
      const next = bindings.slice();
      next[index] = binding;
      onChange?.({ code: value.code, listenerBindings: next });
    } else {
      onChange?.({ code: value.code, listenerConfig: binding });
    }
  }

  function apply(template: ListenerTemplate, index: number, entry?: Evidence) {
    setError('');
    if (wait) {
      if (!entry) return setError(t('binding.previous'));
      replace(index, waitForTemplate(template, entry, previous));
      if (!form.getFieldValue('timeoutSeconds')) form.setFieldValue('timeoutSeconds', 3600);
      return;
    }
    try {
      const { binding, policyJson } = attachTemplate(template, json, entry);
      if (json !== policyJson) form.setFieldValue('gatePolicyJson', policyJson);
      if (bindings[index]) binding.bindingKey = bindings[index].bindingKey;
      replace(index, binding);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('binding.invalidPolicy'));
    }
  }

  const evidenceOptions = evidence.map(entry => ({
    value: entry.key, label: t(entry.cardinality === 'many' ? 'binding.many' : 'binding.one', { name: entry.label ?? entry.key }),
  }));
  const templateSelect = (key: string, change: (template: ListenerTemplate) => void) =>
    <Select showSearch optionFilterProp="label" aria-label={t('type')} value={key}
      loading={isLoading} options={choices} onChange={id => {
        const next = templates.find(row => refKey(row) === id);
        if (next) change(next);
      }} />;
  const addButton = <Button icon={<AwStrokeIcon name="plus" />} disabled={!chosen || (wait && !target)}
    onClick={() => apply(chosen, active.length, wait ? target : undefined)}>{t('binding.add')}</Button>;

  const editors = active.map((binding, index) => {
      const id = refKey(binding.templateRef);
      const template = templates.find(row => refKey(row) === id);
      const ordinary = 'targets' in binding;
      const key = ordinary ? binding.targets.key : binding.target.key;
      const entry = evidence.find(row => row.key === key);
      const review = entry?.kind === 'CODE_REVIEW';
      const change = (next: Binding) => replace(index, next);
      const remove = () => onChange?.({ code: value.code, listenerBindings: bindings.filter((_, i) => i !== index) });
      const changeTarget = (next: string) => template && apply(template, index, evidence.find(row => row.key === next));
      return <div className="aw-listener-stack aw-listener-binding" key={ordinary ? binding.bindingKey : id}>
        <div className="aw-listener-grid">
          <label>{t('type')}{templateSelect(id, next => apply(next, index, entry))}</label>
          <label>{t('binding.interval')}
            <InputNumber min={1} max={1440} value={binding.pollIntervalSeconds / 60}
              onChange={minutes => change({ ...binding, pollIntervalSeconds: (minutes ?? 0) * 60 })} />
          </label>
          <label>{t('binding.target')}
            <Select aria-label={t('binding.target')} disabled={review} value={key} options={evidenceOptions} onChange={changeTarget} />
          </label>
        </div>
        {!isLoading && (!template || !entry) && <Alert type="warning" message={t('binding.checkEvidence')} />}
        {template && entry && <BindingFields {...{ binding, template, entry, previous, change }} />}
        {ordinary && <Button type="link" danger onClick={remove}>{t('binding.remove')}</Button>}
      </div>;
  });
  return <div className="aw-listener-stack">
    <Typography.Text type="secondary">{t(wait ? 'binding.waitHelp' : 'binding.background')}</Typography.Text>
    {isError && <Alert type="error" message={t('loadError')} />}
    {error && <Alert type="error" message={error} />}
    {wait && !target && <Alert type="warning" message={t('binding.previous')} />}
    {editors}
    {showAdd && !isLoading && !isError && (chosen ? (
      <div className="aw-listener-row">
        {templateSelect(refKey(chosen), row => setSelected(refKey(row)))}
        {wait && <Select aria-label={t('binding.target')} value={target?.key} options={evidenceOptions} onChange={setTargetKey} />}
        {addButton}
      </div>
    ) : <Typography.Link href="/skills">{t('binding.library')}</Typography.Link>)}
    <label>{t('binding.code')}
      <Input value={value.code} onChange={e => onChange?.({ ...value, code: e.target.value })} placeholder={t('binding.codeHint')} />
    </label>
  </div>;
}

interface DetailsProps {
  binding: Binding;
  template: ListenerTemplate;
  entry: Evidence;
  previous: PreviousStep[];
  change: (binding: Binding) => void;
}

function BindingFields({ binding, template, entry, previous, change }: DetailsProps) {
  const { t } = useTranslation('listener');
  const [preview, setPreview] = useState(false);
  const wait = 'target' in binding;
  const fields = [...entry.requiredFields, ...(entry.optionalFields ?? [])].map(value => ({ value, label: value }));
  const repairs = previous.filter(row => row.code && row.kind !== 'active_listener').map(row => ({
    label: row.name ?? row.code, value: row.code!,
  }));
  const mappings = Object.keys(template.definition.parameterSchema.properties).map(name => {
    const optional = !template.definition.parameterSchema.required?.includes(name);
    const update = (field: string | undefined) => {
      const parameterBindings = { ...binding.parameterBindings };
      if (field) parameterBindings[name] = { field };
      else delete parameterBindings[name];
      change({ ...binding, parameterBindings });
    };
    return <label key={name}>{name}
      <Select aria-label={name} options={fields} allowClear={optional} value={binding.parameterBindings[name]?.field} onChange={update} />
    </label>;
  });
  const routes = template.definition.events.map(event => {
    const route = binding.onEvent[event.key];
    if (!route) return <Alert key={event.key} type="error" message={t('binding.modeMismatch')} />;
    const options: ListenerRoute['action'][] = wait ? ['continue', 'return'] : ['notify', 'comment', 'handoff'];
    if (!wait && event.when.field === 'state') options.push('stop_target');
    const setRoute = (next: ListenerRoute) => change({ ...binding, onEvent: { ...binding.onEvent, [event.key]: next } });
    const choose = (action: ListenerRoute['action']) => {
      if (action === 'handoff') setRoute({ action, agentRef: '', sdlcRef: '', busyPolicy: 'coalesce', instruction: '' });
      else if (action === 'return') setRoute({ action, stepCode: repairs[0]?.value ?? '' });
      else setRoute({ action });
    };
    const returning = route.action === 'return';
    const handingOff = route.action === 'handoff';
    return <div key={event.key} className="aw-listener-stack">
      <div className="aw-listener-row">
        <b>{event.name}</b>
        <Select aria-label={event.name} value={route.action} onChange={choose}
          options={options.map(value => ({ value, label: t(`action.${value}`) }))} />
        {returning && <Select aria-label={t('binding.repair')} value={route.stepCode || undefined}
          options={repairs} placeholder={t('binding.repair')} onChange={stepCode => setRoute({ ...route, stepCode })} />}
      </div>
      {handingOff && <HandoffFields route={route} onChange={setRoute} />}
    </div>;
  });
  return <>
    {routes}
    {wait && <Typography.Text type="secondary">{t('binding.timeout')}</Typography.Text>}
    <details>
      <summary>{t('binding.mapping')}</summary>
      <div className="aw-listener-grid">{mappings}</div>
    </details>
    <Button type="link" aria-expanded={preview} onClick={() => setPreview(!preview)}>{t('binding.preview')}</Button>
    {preview && <BindingPreview binding={binding} template={template} />}
  </>;
}

type Handoff = Extract<ListenerRoute, { action: 'handoff' }>;
function HandoffFields({ route, onChange }: { route: Handoff; onChange: (route: Handoff) => void }) {
  const { t } = useTranslation('listener');
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const agents = useQuery({ queryKey: ['listener-agents', workspace], queryFn: () => listAllAgents({ status: 'ONLINE' }) });
  const flows = useQuery({ queryKey: ['listener-flows', workspace], queryFn: listAllSdlcTemplatesFlat });
  const selected = agents.data?.find(agent => String(agent.id) === route.agentRef);
  const allowed = flows.data?.filter(row => row.status === 'ENABLED' && (!selected?.sdlcId || String(row.id) === String(selected.sdlcId)));
  if (agents.isError || flows.isError) return <Alert type="error" message={t('loadError')} />;
  return <>
    <div className="aw-listener-grid">
      <label>{t('binding.worker')}
        <Select aria-label={t('binding.worker')} showSearch optionFilterProp="label" loading={agents.isLoading} value={route.agentRef || undefined}
          options={agents.data?.map(row => ({ value: String(row.id), label: row.name }))}
          onChange={agentRef => onChange({ ...route, agentRef, sdlcRef: '' })} />
      </label>
      <label>{t('binding.flow')}
        <Select aria-label={t('binding.flow')} showSearch optionFilterProp="label" loading={flows.isLoading} value={route.sdlcRef || undefined}
          disabled={!selected} options={allowed?.map(row => ({ value: String(row.id), label: row.name }))}
          onChange={sdlcRef => onChange({ ...route, sdlcRef })} />
      </label>
    </div>
    <label>{t('binding.instruction')}
      <Input.TextArea rows={2} maxLength={1024} value={route.instruction} onChange={e => onChange({ ...route, instruction: e.target.value })} />
    </label>
  </>;
}

function BindingPreview({ binding, template }: Pick<DetailsProps, 'binding' | 'template'>) {
  const { t } = useTranslation('listener');
  const examples = ['demo/library', 'demo/service'].slice(0, 'targets' in binding && binding.targets.each ? 2 : 1);
  const rows = examples.map((repository, index) => {
    const data: Record<string, string> = { repository, externalId: String(42 + index), commit: String(index + 1).repeat(40) };
    const mapped = Object.entries(binding.parameterBindings).map(([name, source]) =>
      `${name}: ${data[source.field] ?? `<${source.field}>`}`).join(' · ');
    return <div key={repository}>{mapped}</div>;
  });
  const actions = template.definition.events.map(event => {
    const route = binding.onEvent[event.key];
    if (!route) return null;
    const action = t(`action.${route.action}`);
    const target = route.action === 'handoff' ? [route.agentRef, route.sdlcRef].join(' / ') :
      route.action === 'return' ? route.stepCode : '';
    const routeLabel = [action, target].filter(Boolean).join(' · ');
    return <div key={event.key}>{t('binding.route', { event: event.name, action: routeLabel })}</div>;
  });
  return <Alert type="info" message={t('binding.sample')} description={<>{rows}{actions}</>} />;
}
