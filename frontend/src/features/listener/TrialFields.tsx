import { useState } from 'react';
import { Alert, Button, Input, Segmented, Select } from 'antd';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { formatDateTime, formatNumber } from '@/shared/i18n/format';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { previewListener } from './api';
import type { ListenerDefinition, Preview, PreviewRequest } from './api';
import { trialParameters } from './definition';
import { EventLabels, ScriptGuide, testContext } from './ScriptFields';

interface Props {
  definition: ListenerDefinition;
  templateKey: string;
  values: Record<string, string>;
  disabled: boolean;
  onChange: (values: Record<string, string>) => void;
  onTrial: (trialId?: string) => void;
}

function validResult(definition: ListenerDefinition, result: Preview) {
  const keys = new Set(definition.events.map(e => e.key));
  return result.complete && !result.errorCode && Boolean(result.trialId) && Array.isArray(result.events) &&
    result.events.every(event => keys.has(event?.type) && typeof event.id === 'string' && event.id.trim() &&
      (event.summary == null || typeof event.summary === 'string'));
}

export function TrialFields({ definition: def, templateKey, values, disabled, onChange, onTrial }: Props) {
  const { t } = useTranslation('listener');
  const access = useAccessCommand();
  const [started] = useState(() => Date.now() - 1800_000);
  const [later, setLater] = useState(false);
  const [error, setError] = useState('');
  const [request, setRequest] = useState<PreviewRequest>();
  const trial = useMutation({ mutationFn: previewListener });
  const context: Record<string, string> = testContext(started, later);
  const canCompare = def.context.includes('lastSuccessAt');
  const shownContext = Object.fromEntries(def.context.map(key => [key, context[key]]));
  const result = request && request === trial.variables ? trial.data : undefined;

  // Reset the mutation observer so in-flight results for previous inputs cannot authorize publication.
  function invalidate() {
    onTrial(undefined);
    setError('');
    setRequest(undefined);
    trial.reset();
  }

  function run() {
    invalidate();
    try {
      const parameters = trialParameters(def, values, context);
      const next = { templateKey, definition: def, parameters };
      setRequest(next);
      trial.mutate(next, { onSuccess: data => {
        if (validResult(def, data)) onTrial(data.trialId);
      } });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('trial.invalid'));
    }
  }

  const contextFields = Object.entries(shownContext).map(([key, value]) => (
    <div key={key}><code>{key}</code><div>{value}</div></div>
  ));
  const fields = def.properties.map(property => {
    const { name, type, required } = property;
    const value = Object.hasOwn(values, name) ? values[name] : '';
    const change = (next: string) => { invalidate(); onChange({ ...values, [name]: next }); };
    const input = type === 'boolean' ?
      <Select aria-label={name} aria-required={required} disabled={disabled} allowClear={!required} value={value || undefined}
        options={['true', 'false'].map(item => ({ value: item, label: item }))} onChange={next => change(next ?? '')} /> :
      <Input aria-label={name} required={required} value={value} disabled={disabled} placeholder={t('trial.input')}
        inputMode={type === 'string' ? 'text' : 'decimal'} onChange={e => change(e.target.value)} />;
    return <div key={name} className="aw-listener-field">
      <span>{name}</span>
      {input}
      {property.description && <small>{property.description}</small>}
    </div>;
  });
  const failure = result && !validResult(def, result)
    ? (result.errorCode ? t('trial.failed', { code: result.errorCode }) : t('trial.invalid'))
    : trial.error?.message || error;
  let input: PreviewRequest['parameters'] = shownContext;
  try { input = trialParameters(def, values, context); } catch { /* Keep the context visible before entering required values. */ }
  return <>
    <div className="aw-listener-between">
      <strong>{t('trial.title', { name: def.objectName || t('binding.target') })}</strong>
      <ScriptGuide definition={def} input={JSON.stringify(input, null, 2)} />
    </div>
    {contextFields.length > 0 && <div className="aw-listener-note aw-listener-stack">
      <div className="aw-listener-between">
        <strong>{t('trial.context')}</strong>
        {canCompare && <Segmented disabled={disabled} options={[
          { value: 0, label: t('trial.first') }, { value: 1, label: t('trial.later') },
        ]} value={Number(later)} onChange={value => { invalidate(); setLater(Boolean(value)); }} />}
      </div>
      <div className="aw-listener-grid">{contextFields}</div>
    </div>}
    {!!fields.length && <div className="aw-listener-grid">{fields}</div>}
    {!fields.length && !contextFields.length && <small>{t('trial.noInput')}</small>}
    <div className="aw-listener-note">{t('trial.help')}</div>
    <div><Button type="primary" icon={<AwStrokeIcon name="play" />} disabled={disabled} loading={trial.isPending}
      onClick={() => access('READ_WRITE', t('trial.run'), run, 'SKILL')}>{t('trial.run')}</Button></div>
    {failure && <Alert type="error" message={failure} />}
    {request && result && !failure && <TrialReport result={result} request={request} />}
  </>;
}

function TrialReport({ result, request }: { result: Preview; request: PreviewRequest }) {
  const { t } = useTranslation('listener');
  const { events } = request.definition;
  return <div className="aw-listener-divider aw-listener-stack" role="status">
    <div className="aw-listener-between">
      <strong className="aw-listener-success">
        <AwStrokeIcon name="check-c" />{t('trial.complete', { total: result.events.length })}
      </strong>
      {result.observedAt && <small>{formatDateTime(result.observedAt)}</small>}
      {result.durationMs != null && <small>{t('trial.duration', { duration: formatNumber(result.durationMs) })}</small>}
    </div>
    {result.events.length ? <table className="aw-listener-results">
      <thead><tr><th>{t('trial.event')}</th><th>{t('trial.id')}</th><th>{t('trial.summary')}</th></tr></thead>
      <tbody>{result.events.map((entry, index) => <tr key={index}>
        <td>{events.find(item => item.key === entry.type)?.name}</td><td>{entry.id}</td><td>{entry.summary}</td>
      </tr>)}</tbody>
    </table> : <span>{t('trial.noChanges')}</span>}
    <EventLabels events={events} />
    <details>
      <summary>{t('trial.details')}</summary>
      <pre>{JSON.stringify(request.parameters, null, 2)}</pre>
      <pre>{JSON.stringify({ events: result.events }, null, 2)}</pre>
    </details>
  </div>;
}
