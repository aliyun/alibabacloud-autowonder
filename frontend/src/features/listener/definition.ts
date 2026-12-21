import { i18n } from '@/shared/i18n';
import type { ListenerDefinition, ListenerProperty, ListenerTemplate, ParametersMap } from './api';

export const SCRIPT_BYTES = 32 * 1024;
export const emptyEvent = () => ({ key: '', name: '', stop: false });
export function emptyDefinition(): ListenerDefinition {
  return { name: '', defaultIntervalSeconds: 900, maxConcurrency: 10, events: [emptyEvent()],
    properties: [], context: [], script: '' };
}

export function exampleDefinition(): ListenerDefinition {
  const t = i18n.getFixedT(null, 'listener');
  return {
    ...emptyDefinition(), name: t('example.name'), description: t('example.description'), objectName: t('example.object'),
    properties: [
      { name: 'buildId', type: 'string', description: t('example.id'), required: true, primaryKey: true },
      { name: 'status', type: 'string', description: t('example.status'), required: true, primaryKey: false },
    ],
    events: [
      { key: 'ready', name: t('example.ready'), stop: true },
      { key: 'failed', name: t('example.failed'), stop: true },
    ],
    script: `async function check(params) {
  const { buildId, status } = params;
  if (status === 'running') return { events: [] };
  if (!['ready', 'failed'].includes(status)) throw Error('INVALID_STATUS');
  return { events: [{ type: status, id: buildId, summary: status }] };
}`,
  };
}

const validKey = (name: string) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) &&
  !['__proto__', 'constructor', 'prototype'].includes(name);
const duplicate = (names: string[]) => new Set(names).size !== names.length;
export const keyLabel = (definition: ListenerDefinition) =>
  definition.properties.filter(p => p.primaryKey).map(p => p.name).join(' + ');
export const conflict = (definition: ListenerDefinition) =>
  definition.properties.find(p => definition.context.includes(p.name))?.name;

export function validateDefinition(def: ListenerDefinition, phase: number, templates: ListenerTemplate[] = [], key?: string) {
  const { name, events, properties, defaultIntervalSeconds, maxConcurrency } = def;
  const t = i18n.getFixedT(null, 'listener');
  if (!name.trim()) return t('invalidName');
  if (templates.some(item => item.templateKey !== key && item.definition.name === name.trim())) return t('duplicateName');
  if (!Number.isInteger(defaultIntervalSeconds / 60) || defaultIntervalSeconds < 60 || defaultIntervalSeconds > 86400) {
    return t('invalidInterval');
  }
  if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 2147483647) return t('invalidConcurrency');
  if (phase < 1) return;
  if (!events.length) return t('event.minimum');
  if (events.some(e => !e.name.trim())) return t('event.missing');
  if (events.some(e => !validKey(e.key))) return t('event.invalid');
  if (duplicate(events.map(e => e.key))) return t('event.duplicateKey');
  if (duplicate(events.map(e => e.name.trim()))) return t('event.duplicateName');
  if (phase < 2) return;
  const clash = conflict(def);
  if (clash) return t('object.conflict', { name: clash });
  if (properties.some(p => !validKey(p.name))) return t('object.invalid');
  if (duplicate(properties.map(p => p.name))) return t('object.duplicate');
  if (properties.length && (!keyLabel(def) || properties.some(p => p.primaryKey && !p.required))) return t('object.noKey');
  if (!def.script.trim()) return t('script.missing');
  if (new TextEncoder().encode(def.script).byteLength > SCRIPT_BYTES) return t('script.tooLarge');
}

const reserved = new Set(('arguments eval await yield enum true false null break case catch class const continue debugger ' +
  'default delete do else export extends finally for function if implements import in instanceof interface let new package ' +
  'private protected public return static super switch this throw try typeof var void while with params events').split(' '));

export function skeleton(def: ListenerDefinition) {
  const names = [...new Set([...def.context, ...def.properties.map(p => p.name)].filter(validKey))];
  const unpack = names.filter(key => !reserved.has(key));
  return ['async function check(params) {',
    ...(unpack.length ? ['  const { ' + unpack.join(', ') + ' } = params;'] : []),
    ...names.filter(key => reserved.has(key)).map(key => '  // params.' + key),
    '  const events = [];', '  // ' + i18n.t('listener:script.stub'),
    ...def.events.filter(e => validKey(e.key)).map(e => "  // events.push({ type: '" + e.key + "', id: 'item-101' });"),
    '  return { events };', '}'].join('\n');
}

function typed(p: ListenerProperty, value?: string) {
  if (!value?.trim()) {
    if (!p.required && !p.primaryKey) return;
  } else {
    if (p.type === 'string') return value;
    if (p.type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
    if (p.type === 'integer' && Number.isSafeInteger(Number(value))) return Number(value);
    if (p.type === 'number' && Number.isFinite(Number(value))) return Number(value);
  }
  throw new Error(i18n.t('listener:trial.invalidParameter', { name: p.name }));
}

export function trialParameters(def: ListenerDefinition, values: Record<string, string>, context: Record<string, string>) {
  const params: ParametersMap = Object.fromEntries(def.context.filter(k => context[k] != null).map(k => [k, context[k]]));
  for (const property of def.properties) {
    const value = typed(property, Object.hasOwn(values, property.name) ? values[property.name] : undefined);
    if (value !== undefined) params[property.name] = value;
  }
  return params;
}
