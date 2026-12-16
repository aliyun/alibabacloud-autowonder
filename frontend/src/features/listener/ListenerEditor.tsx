import { useState } from 'react';
import { Alert, Button, Checkbox, Input, InputNumber, Modal, Steps, Tag, message } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { createUuidV4 } from '@/shared/lib/uuid';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { registerTemplate, useTemplates } from './api';
import type { ListenerDefinition, ListenerEvent, ListenerTemplate } from './api';
import { emptyDefinition, emptyEvent, exampleDefinition, skeleton, validateDefinition } from './definition';
import { ScriptFields } from './ScriptFields';
import { TrialFields } from './TrialFields';
import './listener.css';

interface Props {
  template?: ListenerTemplate;
  example?: boolean;
  testOnly?: boolean;
  onClose: () => void;
  onSaved: () => void;
  nextAction?: React.ReactNode;
}
const phases = ['basic', 'events', 'object', 'trial'] as const;
const sample = { buildId: 'build-318', status: 'ready' };
type Values = Record<string, string>;

export function ListenerEditor({ template, example, testOnly, nextAction, onClose, onSaved }: Props) {
  const { t } = useTranslation('listener');
  const client = useQueryClient();
  const access = useAccessCommand();
  const { data: templates } = useTemplates();
  const [phase, setPhase] = useState(testOnly ? 3 : 0);
  const [key] = useState(() => template?.templateKey ?? createUuidV4());
  const [def, setDef] = useState(() => template?.definition ?? (example ? exampleDefinition() : emptyDefinition()));
  const [generated, setGenerated] = useState(!template && !example);
  const [values, setValues] = useState<Values>(example ? sample : {});
  const [trialId, setTrialId] = useState<string>();
  const [selectExample, setSelectExample] = useState(false);
  const [error, setError] = useState('');
  const expectedVersion = template?.templateVersion ?? 0;
  const version = expectedVersion + 1;
  const save = useMutation({
    mutationFn: registerTemplate,
    onSuccess: saved => {
      void client.invalidateQueries({ queryKey: ['listener-templates'] });
      message.success(t('saved', { name: saved.definition.name, version: saved.templateVersion }));
      onSaved();
    },
  });

  function change(patch: Partial<ListenerDefinition>, automatic = generated && patch.script === undefined) {
    const updated = { ...def, ...patch };
    if (automatic) updated.script = skeleton(updated);
    setGenerated(automatic);
    setDef(updated);
    setError('');
    setTrialId(undefined);
    save.reset();
  }

  function move(direction: number) {
    if (direction > 0) {
      const invalid = validateDefinition(def, phase, templates, key);
      if (invalid) return setError(invalid);
      if (phase === 0) change({ name: def.name.trim() });
      if (phase === 1) change({ events: def.events.map(event => ({ ...event, name: event.name.trim() })) });
    }
    setTrialId(undefined);
    setError('');
    save.reset();
    setPhase(phase + direction);
  }

  function publish() {
    if (!trialId) return;
    access('READ_WRITE', t('publish', { version }), () => save.mutate({
      templateKey: key, definition: def, trialId, expectedVersion,
      idempotencyKey: save.variables?.trialId === trialId ? save.variables.idempotencyKey : createUuidV4(),
    }), 'SKILL');
  }

  const last = phase === 3;
  const title = testOnly ? t('trial.title', { name: t('version', { name: def.name, version: expectedVersion }) })
    : t(template ? 'edit' : 'create');
  const footer = <div className="aw-listener-footer">
    <Button type="text" disabled={save.isPending} onClick={onClose}>{t(testOnly ? 'close' : 'cancel')}</Button>
    <span />
    {testOnly ? nextAction : <>
      {phase > 0 && <Button icon={<AwStrokeIcon name="chev-l" />} disabled={save.isPending}
        onClick={() => move(-1)}>{t('back')}</Button>}
      {last ? <Button type="primary" disabled={!trialId} loading={save.isPending}
        icon={<AwStrokeIcon name="check" />} onClick={publish}>{t('publish', { version })}</Button> :
        <Button type="primary" onClick={() => move(1)}>{t('next')}<AwStrokeIcon name="chev-r" /></Button>}
    </>}
  </div>;
  const progress = phases.map(name => ({ title: t(`phase.${name}`) }));
  const basics = <>
    <div className="aw-listener-between">
      <strong>{t('phase.basic')}</strong>
      {template ? <Tag color="blue">{t('upgrade', { version })}</Tag> :
        <Button type="link" icon={<AwStrokeIcon name="doc" />} onClick={() => setSelectExample(true)}>{t('example.fill')}</Button>}
    </div>
    <label className="aw-listener-field">
      <span>{t('name')}</span>
      <Input required maxLength={60} value={def.name} placeholder={t('nameHint')} onChange={e => change({ name: e.target.value })} />
    </label>
    <label className="aw-listener-field">
      <span>{t('description')}</span>
      <Input.TextArea rows={2} maxLength={240} value={def.description} placeholder={t('descriptionHint')}
        onChange={e => change({ description: e.target.value })} />
    </label>
    <div className="aw-listener-grid">
      <div className="aw-listener-field">
        <span>{t('interval')}</span>
        <InputNumber aria-required aria-label={t('interval')} value={def.defaultIntervalSeconds / 60 || null}
          onChange={minutes => change({ defaultIntervalSeconds: (minutes ?? 0) * 60 })} />
        <small>{t('intervalHelp')}</small>
      </div>
      <div className="aw-listener-field">
        <span>{t('concurrency')}</span>
        <InputNumber aria-required aria-label={t('concurrency')} value={def.maxConcurrency || null}
          onChange={max => change({ maxConcurrency: max ?? 0 })} />
        <small>{t('capacityHelp')}</small>
      </div>
    </div>
    <Modal open={selectExample} title={t('example.fill')} okText={t('example.confirm')} cancelText={t('cancel')}
      onCancel={() => setSelectExample(false)} onOk={() => {
        change(exampleDefinition(), false);
        setValues(sample);
        setSelectExample(false);
      }}>
      <p>{t('example.replace')}</p>
      <strong>{t('example.name')}</strong>
      <p>{t('example.description')}</p>
    </Modal>
  </>;
  return <Modal open title={title} className="aw-listener-wizard" width={last || phase === 0 ? 820 : 950}
    centered onCancel={save.isPending ? undefined : onClose} footer={footer} maskClosable={false}
    closable={!save.isPending && { 'aria-label': t('close') }}>
    <div className="aw-listener-stack" key={phase}>
      {!testOnly && <Steps size="small" responsive={false} current={phase} items={progress} />}
      {phase === 0 && basics}
      {phase === 1 && <EventFields events={def.events} change={events => change({ events })} />}
      {phase === 2 && <ScriptFields definition={def} generated={generated} change={change} values={values} />}
      {last && <TrialFields templateKey={key} definition={def} values={values} disabled={save.isPending}
        onChange={setValues} onTrial={setTrialId} />}
      {(error || save.error) && <Alert type="error" message={error || save.error?.message} />}
    </div>
  </Modal>;
}

function EventFields({ events, change }: { events: ListenerEvent[]; change: (events: ListenerEvent[]) => void }) {
  const { t } = useTranslation('listener');
  const preview = events.filter(e => e.name.trim()).map((e, index) => <Tag key={index} color={e.stop ? undefined : 'blue'}>
    {e.name}{e.stop && <span className="aw-listener-end">{t('event.stop')}</span>}
  </Tag>);
  const rows = events.map((event, index) => {
    const set = (patch: Partial<ListenerEvent>) => change(events.map((item, i) => i === index ? { ...item, ...patch } : item));
    return <div key={index} className="aw-listener-fields">
      <label className="aw-listener-field">
        <span>{t('event.name')}</span>
        <Input aria-label={t('event.name')} required maxLength={60} value={event.name} placeholder={t('event.nameHint')}
          onChange={e => set({ name: e.target.value })} />
      </label>
      <label className="aw-listener-field">
        <span>{t('event.key')}</span>
        <Input aria-label={t('event.key')} required maxLength={64} spellCheck={false} value={event.key}
          placeholder={t('event.keyHint')} onChange={e => set({ key: e.target.value })} />
      </label>
      <label className="aw-listener-field">
        <span>{t('event.description')}</span>
        <Input aria-label={t('event.description')} maxLength={150} value={event.description}
          placeholder={t('event.descriptionHint')} onChange={e => set({ description: e.target.value })} />
      </label>
      <div className="aw-listener-field aw-listener-stop">
        <span>{t('event.stop')}</span>
        <Checkbox aria-label={t('event.stopLabel', { index: index + 1 })} checked={event.stop}
          onChange={e => set({ stop: e.target.checked })} />
      </div>
      <Button type="text" aria-label={t('event.remove', { index: index + 1 })} icon={<AwStrokeIcon name="trash" />}
        onClick={() => change(events.filter((_, i) => i !== index))} />
    </div>;
  });
  return <>
    <div className="aw-listener-between">
      <strong>{t('phase.events')}</strong>
      <Button type="link" icon={<AwStrokeIcon name="plus" />} onClick={() => change([...events, emptyEvent()])}>
        {t('event.add')}
      </Button>
    </div>
    <small>{t('event.help')}</small>
    <div>{rows.length ? rows : t('event.minimum')}</div>
    <strong className="aw-listener-divider">{t('event.preview')}</strong>
    <div className="aw-listener-row">{preview.length ? preview : t('event.previewEmpty')}</div>
    <small>{t('event.stopHelp')}</small>
  </>;
}
