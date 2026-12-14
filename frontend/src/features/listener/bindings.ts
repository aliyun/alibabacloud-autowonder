import { i18n } from '@/shared/i18n';
import { createUuidV4 } from '@/shared/lib/uuid';
import type { ListenerBinding, ListenerConfig, ListenerRoute, ListenerStepFields, ListenerTemplate } from './api';

export interface PreviousStep { code?: string | null; gatePolicyJson: string | null; name?: string; kind?: string | null }
export interface Evidence {
  key: string;
  kind: string;
  label?: string;
  cardinality: 'one' | 'many';
  requiredFields: string[];
  optionalFields?: string[];
  when?: Record<string, unknown>;
}

export function declarations(json?: string | null): Evidence[] {
  const policy = JSON.parse(json || '{}');
  const entries = policy?.evidenceDeclarations;
  if (!policy || typeof policy !== 'object' || Array.isArray(policy) ||
    (entries !== undefined && (!Array.isArray(entries) || entries.some(row => !row ||
      typeof row.key !== 'string' || !row.key || typeof row.kind !== 'string' ||
      !['one', 'many'].includes(row.cardinality) || !Array.isArray(row.requiredFields) ||
      !row.requiredFields.every((field: unknown) => typeof field === 'string') ||
      (row.optionalFields !== undefined && (!Array.isArray(row.optionalFields) ||
        !row.optionalFields.every((field: unknown) => typeof field === 'string'))))))) {
    throw new Error(i18n.t('listener:binding.invalidPolicy'));
  }
  return entries ?? [];
}

export function readEvidence(json?: string | null) {
  try { return declarations(json); } catch { return []; }
}

function reviewEvidence() {
  return {
    key: 'submission', label: i18n.t('listener:binding.submission'), kind: 'CODE_REVIEW',
    cardinality: 'many' as const, requiredFields: ['repository', 'externalId', 'commit', 'url'],
    optionalFields: ['reviewBaseSha'], onMissing: 'report',
    when: { decision: 'acceptable', handoffKind: 'human_code_review', confirmed: true },
  };
}

function isSubmission(entry: Evidence) {
  const expected = reviewEvidence();
  return entry.kind === expected.kind &&
    expected.requiredFields.every(field => entry.requiredFields.includes(field)) &&
    Object.entries(expected.when).every(([key, value]) => entry.when?.[key] === value);
}

function mapParameters(template: ListenerTemplate, entry: Evidence): Record<string, { field: string }> {
  const schema = template.definition.parameterSchema;
  return Object.fromEntries(Object.keys(schema.properties).flatMap(name => {
    const field = entry.requiredFields.includes(name) ? name : /id$/i.test(name) ? 'externalId' : name;
    if (!schema.required?.includes(name) && !entry.requiredFields.includes(field)) return [];
    return [[name, { field }] as const];
  }));
}

function defaults(template: ListenerTemplate, entry: Evidence, previous: PreviousStep[]) {
  const { templateKey, templateVersion, definition } = template;
  const onEvent: Record<string, ListenerRoute> = Object.create(null);
  definition.events.forEach(({ key, when }, index) => {
    if (definition.mode === 'wait') {
      const repair = previous.find(row => row.code && row.kind !== 'active_listener');
      onEvent[key] = index === 0 ? { action: 'continue' } : { action: 'return', stepCode: repair?.code ?? '' };
    } else {
      onEvent[key] = { action: when.field === 'state' ? 'stop_target' : 'notify' };
    }
  });
  return {
    templateRef: { templateKey, templateVersion },
    pollIntervalSeconds: definition.defaultIntervalSeconds,
    parameterBindings: mapParameters(template, entry), onEvent,
  };
}

export function attachTemplate(template: ListenerTemplate, json: string, selected?: Evidence) {
  const entries = declarations(json);
  const params = Object.keys(template.definition.parameterSchema.properties);
  const review = params.includes('repository') && params.some(name => /^(mrId|reviewId|externalId)$/i.test(name));
  const proposal = reviewEvidence();
  let entry = selected;
  let policyJson = json;
  if (review) {
    const related = entries.filter(row => row.kind === proposal.kind || row.key === proposal.key);
    if (related.length > 1 || (related.length === 1 && !isSubmission(related[0]))) {
      throw new Error(i18n.t('listener:binding.conflict'));
    }
    entry = related[0] ?? proposal;
    if (!related.length) {
      policyJson = JSON.stringify({ ...JSON.parse(json || '{}'), evidenceDeclarations: [...entries, proposal] }, null, 2);
    }
  } else {
    entry ??= entries.find(row => Object.values(mapParameters(template, row)).every(p => row.requiredFields.includes(p.field))) ?? entries[0];
  }
  if (!entry) throw new Error(i18n.t('listener:binding.needsDeclaration'));
  const base = defaults(template, entry, []);
  const identity = Object.values(base.parameterBindings).map(p => p.field).filter(field => entry.requiredFields.includes(field));
  const binding: ListenerBinding = {
    ...base, bindingKey: createUuidV4(),
    targets: {
      from: 'evidence', key: entry.key, each: entry.cardinality === 'many',
      keyFields: review ? ['repository', 'externalId'] : identity.length ? [...new Set(identity)] : entry.requiredFields,
    },
  };
  return { binding, policyJson };
}

export function waitForTemplate(template: ListenerTemplate, entry: Evidence, previous: PreviousStep[]): ListenerConfig {
  return {
    ...defaults(template, entry, previous),
    target: { from: 'previous_evidence', key: entry.key }, onTimeout: { action: 'request_human_review' },
  };
}

export function validInterval(seconds: number) {
  return Number.isInteger(seconds / 60) && seconds >= 60 && seconds <= 86400;
}

type EditedStep = ListenerStepFields & { kind?: string | null; timeoutSeconds?: number | null };
export function validateListeners(step: EditedStep, policyJson: string, previous: PreviousStep[]) {
  const { listenerBindings = [], listenerConfig } = step;
  const wait = step.kind === 'active_listener';
  if (wait && (!listenerConfig || listenerBindings.length || !(Number(step.timeoutSeconds) > 0))) {
    return i18n.t('listener:binding.waitRequired');
  }
  if (!wait && listenerConfig) return i18n.t('listener:binding.modeMismatch');
  const source = wait ? previous.at(-1)?.gatePolicyJson : policyJson;
  const entries = readEvidence(source);
  for (const binding of listenerConfig ? [listenerConfig] : listenerBindings) {
    if (!validInterval(binding.pollIntervalSeconds)) return i18n.t('listener:invalidInterval');
    const key = 'targets' in binding ? binding.targets.key : binding.target.key;
    const matches = entries.filter(entry => entry.key === key);
    const entry = matches[0];
    if (matches.length !== 1 || (wait && entry.cardinality !== 'one') ||
      (!wait && entry.kind === 'CODE_REVIEW' && !isSubmission(entry)) ||
      Object.values(binding.parameterBindings).some(p => !entry.requiredFields.includes(p.field) && !entry.optionalFields?.includes(p.field)) ||
      ('targets' in binding && binding.targets.keyFields.some(field => !entry.requiredFields.includes(field)))) {
      return i18n.t('listener:binding.checkEvidence');
    }
    const routes = Object.values(binding.onEvent);
    if (!routes.some(route => route.action === (wait ? 'continue' : 'stop_target'))) return i18n.t('listener:binding.terminal');
    for (const route of routes) {
      if (route.action === 'return' && (!route.stepCode || previous.filter(row => row.code === route.stepCode && row.kind !== 'active_listener').length !== 1)) {
        return i18n.t('listener:binding.repairRequired');
      }
      if (route.action === 'handoff' && (!route.agentRef || !route.sdlcRef || !route.instruction?.trim())) {
        return i18n.t('listener:binding.handoffRequired');
      }
    }
  }
}
