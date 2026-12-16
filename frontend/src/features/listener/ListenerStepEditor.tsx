import { useState } from 'react';
import { Alert, Button, Dropdown, Modal, Popover, Select, Spin } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { useAuthStore } from '@/shared/auth/store';
import { listAllAgents } from '../agent/api';
import { listAllSdlcTemplatesFlat } from '../sdlc/api';
import { useTemplates } from './api';
import type { ListenerBinding, ListenerRoute, ListenerStepFields, ListenerTemplate } from './api';
import { attachTemplate, refKey } from './bindings';
import './listener.css';

interface EditorProps {
  value?: ListenerStepFields;
  onChange?: (value: ListenerStepFields) => void;
}

export function ListenerSummary({ step }: { step: ListenerStepFields }) {
  const { t } = useTranslation('listener');
  const items = step.listenerBindings ?? [];
  const { data } = useTemplates(items.length > 0);
  if (!items.length) return null;
  const summary = items.map(row => {
    const ref = refKey(row.templateRef);
    const def = data?.find(template => refKey(template) === ref)?.definition;
    const stopped = def?.events.filter(event => event.stop).map(event => event.name).join(', ');
    return <div className="aw-listener-stack" key={ref}>
      <strong>{t('version', { name: def?.name ?? row.templateRef.templateKey, version: row.templateRef.templateVersion })}</strong>
      {def && <span>{t('library.schedule', { minutes: def.defaultIntervalSeconds / 60, max: def.maxConcurrency })}</span>}
      {Object.entries(row.onEvent).map(([key, route]) => <div key={key}>
        {t('binding.route', { event: def?.events.find(item => item.key === key)?.name ?? key, action: t(`action.${route.action}`) })}
      </div>)}
      <span>{t('event.stop')}{stopped || t('binding.manual')}</span>
    </div>;
  });
  return <Popover trigger={['hover', 'click', 'focus']} content={summary}>
    <Button size="small" type="link" aria-label={t('binding.summary')} icon={<AwStrokeIcon name="bell" />} />
  </Popover>;
}

export function ListenerStepEditor({ value, onChange }: EditorProps) {
  const { t } = useTranslation('listener');
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const { data = [], isLoading, isError } = useTemplates();
  const templates = data.filter(row => row.deployed && row.ready).sort((a, b) => b.templateVersion - a.templateVersion);
  const bindings = value?.listenerBindings ?? [];
  const replace = (index: number, binding: ListenerBinding) => {
    const next = bindings.slice();
    next[index] = binding;
    onChange?.({ listenerBindings: next });
  };
  if (isLoading) return <Spin />;
  if (isError) return <Alert type="error" message={t('loadError')} />;
  if (!bindings.length) return <div className="aw-listener-empty">
    <AwStrokeIcon name="bell" size={24} />
    <strong>{t('binding.empty')}</strong>
    <span>{t('binding.emptyHelp')}</span>
    {!templates.length && <span>{t('binding.notReady')}</span>}
    <div className="aw-listener-row">
      <Button type="primary" icon={<AwStrokeIcon name="plus" />} disabled={!templates.length}
        onClick={() => replace(0, attachTemplate(templates[0]))}>{t('binding.add')}</Button>
      <Button type="link" onClick={() => setLeaving(true)}>{t('binding.library')}</Button>
    </div>
    <Modal open={leaving} title={t('binding.library')} okText={t('binding.library')} cancelText={t('cancel')}
      onCancel={() => setLeaving(false)} onOk={() => navigate('/skills')}>{t('binding.leave')}</Modal>
  </div>;
  return <div className="aw-listener-stack">
    {bindings.map((binding, index) => {
      const ref = refKey(binding.templateRef);
      const selected = data.find(template => refKey(template) === ref);
      return <BindingEditor key={ref} binding={binding} selected={selected} templates={templates}
        onChange={next => replace(index, next)} />;
    })}
  </div>;
}

function ListenerPicker({ templates, binding, onChange }: {
  templates: ListenerTemplate[]; binding: ListenerBinding; onChange: (binding: ListenerBinding) => void;
}) {
  const { t } = useTranslation('listener');
  const [open, setOpen] = useState(false);
  const current = refKey(binding.templateRef);
  const items = templates.map(template => {
    const key = refKey(template);
    const checked = key === current;
    return { key, role: 'menuitemradio', 'aria-checked': checked,
      label: <span className="aw-listener-option">
        <span>{template.definition.name}</span>
        <code>{t('tag', { version: template.templateVersion })}</code>
        {checked && <AwStrokeIcon name="check" />}
      </span> };
  });
  return <Dropdown open={open} onOpenChange={setOpen} placement="bottomRight" trigger={['click']}
    disabled={!items.length} overlayClassName="aw-listener-menu" autoFocus
    menu={{ items, selectable: true, selectedKeys: [current], 'aria-label': t('binding.menu'),
      onKeyDown: event => {
        if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
      },
      onClick: ({ key }) => {
        setOpen(false);
        const selected = templates.find(item => refKey(item) === key);
        if (key !== current && selected) onChange(attachTemplate(selected));
      },
    }}>
    <Button type="link" aria-label={t('binding.picker')} aria-haspopup="menu" aria-expanded={open}
      onKeyDown={event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setOpen(true); }
        if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); }
      }}>
      {t('binding.change')}<AwStrokeIcon name="chev-d" size={13} />
    </Button>
  </Dropdown>;
}

const actions = ['handoff', 'complete', 'notify', 'comment', 'record'] as const;
const icons = { handoff: 'user', complete: 'check-c', notify: 'bell', comment: 'msg', record: 'file' };
type Handoff = Extract<ListenerRoute, { action: 'handoff' }>;
function useDestinations(enabled: boolean) {
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const agents = useQuery({ queryKey: ['listener-agents', workspace], queryFn: () => listAllAgents({ status: 'ONLINE' }), enabled });
  const flows = useQuery({ queryKey: ['listener-flows', workspace], queryFn: listAllSdlcTemplatesFlat, enabled });
  return { agents, flows };
}

function HandoffFields({ route, destinations: { agents, flows }, onChange }: {
  route: Handoff; destinations: ReturnType<typeof useDestinations>; onChange: (route: Handoff) => void;
}) {
  const { t } = useTranslation('listener');
  const selected = agents.data?.find(agent => String(agent.id) === route.agentRef);
  const allowed = flows.data?.filter(row => row.status === 'ENABLED' && (!selected?.sdlcId || String(row.id) === String(selected.sdlcId)));
  if (agents.isError || flows.isError) return <Alert type="error" message={t('loadError')} />;
  return <div className="aw-listener-grid">
    <div className="aw-listener-field">
      <span>{t('binding.worker')}</span>
      <Select aria-label={t('binding.worker')} showSearch optionFilterProp="label" loading={agents.isLoading}
        placeholder={t('binding.worker')} value={route.agentRef || undefined}
        options={agents.data?.map(row => ({ value: String(row.id), label: row.name }))}
        onChange={agentRef => onChange({ ...route, agentRef, sdlcRef: '' })} />
    </div>
    <div className="aw-listener-field">
      <span>{t('binding.flow')}</span>
      <Select aria-label={t('binding.flow')} showSearch optionFilterProp="label" loading={flows.isLoading}
        placeholder={t('binding.flow')} value={route.sdlcRef || undefined} disabled={!selected}
        options={allowed?.map(row => ({ value: String(row.id), label: row.name }))}
        onChange={sdlcRef => onChange({ ...route, sdlcRef })} />
    </div>
  </div>;
}

function BindingEditor({ selected, templates, binding, onChange }: {
  selected?: ListenerTemplate; templates: ListenerTemplate[];
  binding: ListenerBinding; onChange: (binding: ListenerBinding) => void;
}) {
  const { t } = useTranslation('listener');
  const def = selected?.definition;
  const [expanded, setExpanded] = useState<string>();
  const routes = Object.values(binding.onEvent);
  const destinations = useDestinations(routes.some(route => route.action === 'handoff'));
  const renderRows = def?.events.map(event => {
    const route = binding.onEvent[event.key] ?? { action: 'record' };
    const open = expanded === event.key;
    const update = (next: ListenerRoute) => onChange({ ...binding, onEvent: { ...binding.onEvent, [event.key]: next } });
    const agent = route.action === 'handoff' && destinations.agents.data?.find(row => String(row.id) === route.agentRef);
    const flow = route.action === 'handoff' && destinations.flows.data?.find(row => String(row.id) === route.sdlcRef);
    const choices = actions.map(action => <Button key={action} aria-label={t(`action.${action}`)}
      disabled={action === 'complete' && !event.stop} type={route.action === action ? 'primary' : 'default'} aria-pressed={route.action === action}
      icon={<AwStrokeIcon name={icons[action]} />} onClick={() => {
        if (route.action !== action) update(action === 'handoff' ? { action, agentRef: '', sdlcRef: '' } : { action });
      }}>{t(`choice.${action}`)}</Button>);
    const handoff = route.action === 'handoff';
    const panel = <div className="aw-listener-route-panel">
      {event.description && <small>{event.description}</small>}
      <div role="group" aria-label={t('binding.actions')} className="aw-listener-actions">{choices}</div>
      {handoff && <HandoffFields route={route} destinations={destinations} onChange={update} />}
    </div>;
    return <div key={event.key} className="aw-listener-route" onKeyDown={e => {
      if (e.key === 'Escape' && open && !e.defaultPrevented) {
        e.stopPropagation();
        setExpanded(undefined);
        e.currentTarget.querySelector('button')?.focus();
      }
    }}>
      <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? undefined : event.key)}>
        <span>{event.name}{event.stop && <small>{t('event.stop')}</small>}</span>
        <svg viewBox="0 0 24 16" width="24" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"
          strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M2 8h19m-5-5 5 5-5 5" /></svg>
        <span>
          <span className="aw-listener-symbol" data-action={route.action}><AwStrokeIcon name={icons[route.action]} size={16} /></span>
          <span>{agent ? t('binding.handoff', { name: agent.name }) : t(`action.${route.action}`)}
            {flow && <small>{flow.name}</small>}</span>
        </span>
        <AwStrokeIcon name="chev-d" />
      </button>
      {open && panel}
    </div>;
  });

  const completing = routes.some(route => route.action === 'complete');
  return <section>
    <div className="aw-listener-heading">
      <span className="aw-listener-symbol"><AwStrokeIcon name="activity" size={21} /></span>
      <div>
        <div className="aw-listener-row">
          <strong>{def?.name ?? binding.templateRef.templateKey}</strong>
          <code>{t('tag', { version: binding.templateRef.templateVersion })}</code>
        </div>
        {def && <small>{def.properties.length ? t('binding.object', { name: def.objectName || t('binding.target') }) :
          t('binding.current')}<span>{t('binding.period', { minutes: def.defaultIntervalSeconds / 60 })}</span></small>}
      </div>
      <ListenerPicker binding={binding} templates={templates} onChange={onChange} />
    </div>
    {!selected?.ready && <Alert type="warning" message={t('binding.notReady')} />}
    <h3 className="aw-listener-route-title">{t('binding.routes')}</h3>
    <div className="aw-listener-routes">{renderRows}</div>
    {completing && <small className="aw-listener-completion">
      <AwStrokeIcon name="info" size={14} />{t('binding.completeHint')}
    </small>}
  </section>;
}
