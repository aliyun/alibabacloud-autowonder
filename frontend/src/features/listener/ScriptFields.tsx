import { useRef, useState } from 'react';
import { Alert, Button, Checkbox, Drawer, Input, Modal, Select, Spin, Tag } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/shared/auth/store';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { listContext } from './api';
import type { ListenerDefinition, ListenerEvent, ListenerProperty } from './api';
import { conflict, keyLabel, SCRIPT_BYTES } from './definition';

const types = ['string', 'integer', 'number', 'boolean'] as const;
const contextKeys = ['workitemId', 'workitemCreatedAt', 'stepCompletedAt', 'since', 'lastSuccessAt'] as const;

function useContextFields() {
  const workspace = useAuthStore(state => state.currentWorkspace?.id);
  const { t } = useTranslation('listener');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['listener-context', workspace], queryFn: listContext, staleTime: 60_000,
  });
  const fields = data?.map(({ key, type }) => {
    const name = contextKeys.find(k => k === key);
    return { key, title: name ? t(`context.${name}`) : key, description: name ? t(`contextHint.${name}`) : type };
  });
  return { fields, isLoading, isError };
}

export function EventLabels({ events }: { events: ListenerEvent[] }) {
  const { t } = useTranslation('listener');
  return <div className="aw-listener-row">
    <small>{t('event.defined')}</small>
    {events.map(({ name, key }) => <span key={key}><Tag color="blue">{name}</Tag><code>{key}</code></span>)}
  </div>;
}

export function testContext(started: number, later = false) {
  const start = new Date(started).toISOString();
  return {
    workitemId: '1001',
    workitemCreatedAt: new Date(started - 3600_000).toISOString(),
    stepCompletedAt: start,
    since: start,
    lastSuccessAt: later ? new Date(started + 900_000).toISOString() : start,
  };
}

export function ScriptGuide({ definition: def, input }: { definition: ListenerDefinition; input: string }) {
  const { t } = useTranslation('listener');
  const [open, setOpen] = useState(false);
  const example = `async function check(params) {
  return { events: [{ type: '${def.events[0]?.key}', id: 'item-101' }] };
}`;
  return <>
    <Button type="link" icon={<AwStrokeIcon name="book" />} onClick={() => setOpen(true)}>{t('script.help')}</Button>
    <Drawer open={open} title={t('script.help')} onClose={() => setOpen(false)} width={610}>
      <div className="aw-listener-stack">
        <span>{t('script.guide')}</span>
        <pre>{input}</pre>
        <span>{t('script.time')}</span>
        <span>{t('script.query')}</span>
        <pre>{example}</pre>
        <span>{t('script.return')}</span>
      </div>
    </Drawer>
  </>;
}

interface Props {
  definition: ListenerDefinition;
  generated: boolean;
  change: (patch: Partial<ListenerDefinition>, automatic?: boolean) => void;
  values: Record<string, string>;
}

export function ScriptFields({ definition: def, change, generated, values }: Props) {
  const { t } = useTranslation('listener');
  const { properties, context } = def;
  const { fields, isLoading, isError } = useContextFields();
  const [samples] = useState<Record<string, string>>(() => testContext(Date.now()));
  const [confirm, setConfirm] = useState<{ name: string; content: string } | 'generate'>();
  const [fileError, setFileError] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const key = keyLabel(def);
  const clash = conflict(def);
  const params = JSON.stringify(Object.fromEntries([
    ...context.map(name => [name, samples[name]]),
    ...properties.filter(p => p.name).map(p => [p.name, values[p.name] || '<' + p.type + '>']),
  ]), null, 2);
  const options = types.map(value => ({ value, label: t(`object.${value}`) }));
  const rows = properties.map((property, index) => {
    const set = (patch: Partial<ListenerProperty>) => change({
      properties: properties.map((item, i) => i === index ? { ...item, ...patch } : item),
    });
    return <div className="aw-listener-fields aw-listener-properties" key={index}>
      <label className="aw-listener-field">
        <span>{t('object.property')}</span>
        <Input aria-label={t('object.property')} spellCheck={false} maxLength={64} value={property.name}
          placeholder={t('object.property')} onChange={e => set({ name: e.target.value })} />
      </label>
      <div className="aw-listener-field">
        <span>{t('object.type')}</span>
        <Select aria-label={t('object.type')} value={property.type} options={options} onChange={type => set({ type })} />
      </div>
      <label className="aw-listener-field">
        <span>{t('object.description')}</span>
        <Input aria-label={t('object.description')} value={property.description} placeholder={t('object.descriptionHint')}
          onChange={e => set({ description: e.target.value })} />
      </label>
      <Checkbox disabled={property.primaryKey} checked={property.required}
        onChange={e => set({ required: e.target.checked })}>{t('object.required')}</Checkbox>
      <Checkbox checked={property.primaryKey} onChange={e => set({ primaryKey: e.target.checked,
        required: e.target.checked || property.required })}>{t('object.primary')}</Checkbox>
      <Button type="text" aria-label={t('object.remove', { index: index + 1 })} icon={<AwStrokeIcon name="trash" />}
        onClick={() => change({ properties: properties.filter((_, i) => i !== index) })} />
    </div>;
  });
  const contextFields = fields?.map(({ key: name, title, description }) => (
    <Checkbox key={name} title={description} className="aw-listener-context-option" checked={context.includes(name)}
      onChange={e => change({ context: e.target.checked ? [...context, name] : context.filter(item => item !== name) })}>
      <span>{title}</span><code>{name}</code>
    </Checkbox>
  ));

  async function importScript(file: File) {
    setFileError(false);
    if (!/\.js$/i.test(file.name) || !file.size || file.size > SCRIPT_BYTES) return setFileError(true);
    try {
      const content = await file.text();
      if (!content.trim()) setFileError(true);
      else setConfirm({ name: file.name, content });
    } catch {
      setFileError(true);
    }
  }

  const generating = confirm === 'generate';
  return <>
    <div className="aw-listener-between"><strong>{t('binding.target')}</strong><small>{t('object.help')}</small></div>
    <label className="aw-listener-field">
      <span>{t('object.name')}</span>
      <Input maxLength={40} value={def.objectName} placeholder={t('object.nameHint')}
        onChange={e => change({ objectName: e.target.value })} />
    </label>
    <div className="aw-listener-between">
      <strong>{t('object.properties')}</strong>
      <Button type="link" icon={<AwStrokeIcon name="plus" />} onClick={() => change({
        properties: [...properties, { name: '', type: 'string', primaryKey: false, required: true }],
      })}>{t('object.add')}</Button>
    </div>
    {rows.length > 0 && <div>{rows}</div>}
    <div className="aw-listener-note" aria-live="polite">
      {key ? t('object.keyHelp', { key }) : t(rows.length ? 'object.noKey' : 'object.none')}
    </div>
    <div className="aw-listener-between aw-listener-divider">
      <strong>{t('context.title')} <small>{t('context.help')}</small></strong>
      <small>{t('context.selection', { total: context.length })}</small>
    </div>
    {isError ? <Alert type="warning" message={t('loadError')} /> : isLoading ? <Spin /> :
      <div className="aw-listener-grid aw-listener-context">{contextFields}</div>}
    {clash && <Alert type="warning" message={t('object.conflict', { name: clash })} />}
    <EventLabels events={def.events} />

    <div className="aw-listener-between aw-listener-divider">
      <strong>{t('script.title')}</strong>
      <div className="aw-listener-row">
        <ScriptGuide definition={def} input={params} />
        <Button onClick={() => generated || !def.script.trim() ? change({}, true) : setConfirm('generate')}>
          {t('script.generate')}
        </Button>
        <Button icon={<AwStrokeIcon name="upload" />} onClick={() => fileInput.current?.click()}>
          {t('script.import')}
        </Button>
        <input type="file" hidden accept=".js,text/javascript" aria-label={t('script.import')} ref={fileInput}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) importScript(file);
          }} />
      </div>
    </div>
    {fileError && <Alert type="error" message={t('script.fileError')} />}
    <div className="aw-listener-between">
      <code>{t('script.inputs', { total: properties.length + context.length })}</code>
      <small>{t(generated ? 'script.generated' : 'script.custom')}</small>
    </div>
    <Input.TextArea rows={13} spellCheck={false} autoCapitalize="off" className="aw-listener-code"
      aria-label={t('script.code')} value={def.script} onChange={e => change({ script: e.target.value })} />
    <small>{t('script.output')}</small>
    <details><summary>{t('script.params')}</summary><pre>{params}</pre></details>
    {confirm && <Modal open title={t(generating ? 'script.regenerate' : 'script.importTitle')}
      cancelText={t('cancel')} okText={t(generating ? 'script.regenerate' : 'script.replace')}
      onCancel={() => setConfirm(undefined)}
      onOk={() => {
        if (generating) change({}, true);
        else change({ script: confirm.content }, false);
        setConfirm(undefined);
      }}>
      {generating ? t('script.overwrite') : t('script.importPrompt', { name: confirm.name })}
    </Modal>}
  </>;
}
