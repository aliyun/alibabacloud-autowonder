import { describe, expect, it } from 'vitest';
import { attachTemplate, validateListeners } from './bindings';
import type { ListenerTemplate } from './api';

const template: ListenerTemplate = {
  templateKey: 'reviews', templateVersion: 2,
  definition: {
    name: 'Reviews', mode: 'continuous', defaultIntervalSeconds: 900, maxConcurrency: 10,
    sourceRef: { kind: 'script', key: 'comments', version: 2 },
    parameterSchema: { type: 'object', properties: { repository: { type: 'string' }, mrId: { type: 'string' } },
      required: ['repository', 'mrId'], additionalProperties: false },
    fieldMap: { state: '/state', items: '/items' },
    events: [
      { key: 'change', name: 'Change', when: { field: 'item.state', op: 'eq', value: 'new' } },
      { key: 'end', name: 'End', when: { field: 'state', op: 'eq', value: 'closed' } },
    ],
  },
};

describe('listener attachments', () => {
  it('merges a conditional declaration, reuses it even with a custom key, and pins the selected version', () => {
    const policy = { requiredEvidence: [{ kind: 'MANUAL' }], requiredArtifacts: ['doc.md'], custom: true };
    const { binding, policyJson } = attachTemplate(template, JSON.stringify(policy));
    const result = JSON.parse(policyJson);
    expect(result).toMatchObject({ ...policy, evidenceDeclarations: [{
      key: 'submission', kind: 'CODE_REVIEW', cardinality: 'many',
      when: { decision: 'acceptable', handoffKind: 'human_code_review', confirmed: true },
      requiredFields: ['repository', 'externalId', 'commit', 'url'], onMissing: 'report',
    }] });
    expect(binding).toMatchObject({
      templateRef: { templateKey: 'reviews', templateVersion: 2 },
      targets: { from: 'evidence', key: 'submission', each: true, keyFields: ['repository', 'externalId'] },
      parameterBindings: { repository: { field: 'repository' }, mrId: { field: 'externalId' } },
      pollIntervalSeconds: 900, onEvent: { end: { action: 'stop_target' } },
    });
    expect(binding).not.toHaveProperty('maxConcurrency');
    result.evidenceDeclarations[0].key = 'existing';
    const original = JSON.stringify(result);
    const reused = attachTemplate(template, original);
    expect(reused.policyJson).toBe(original);
    expect(reused.binding.targets.key).toBe('existing');
  });

  it('fails closed for malformed, conflicting and ambiguous evidence without rewriting the policy', () => {
    const proposal = JSON.parse(attachTemplate(template, '{}').policyJson).evidenceDeclarations[0];
    for (const bad of ['[', '[]', '{"evidenceDeclarations":42}',
      JSON.stringify({ evidenceDeclarations: [{ ...proposal, when: { confirmed: false } }] }),
      JSON.stringify({ evidenceDeclarations: [proposal, { ...proposal, key: 'copy' }] }),
    ]) expect(() => attachTemplate(template, bad)).toThrow();
  });

  it('rejects stale mapping, non-minute intervals, missing terminal actions and incomplete handoff', () => {
    const { binding, policyJson } = attachTemplate(template, '{}');
    const check = (patch = {}) => validateListeners({ listenerBindings: [{ ...binding, ...patch }] }, policyJson, []);
    expect(check()).toBeUndefined();
    expect(check({ pollIntervalSeconds: 100 })).toBeTruthy();
    expect(check({ pollIntervalSeconds: 86460 })).toBeTruthy();
    expect(check({ parameterBindings: { repository: { field: 'missing' } } })).toBeTruthy();
    expect(check({ onEvent: { change: { action: 'notify' } } })).toBeTruthy();
    expect(check({ onEvent: { ...binding.onEvent, change: { action: 'handoff' } } })).toBeTruthy();
    expect(validateListeners({ listenerBindings: [binding] }, '{}', [])).toBeTruthy();
  });

  it('validates wait mode against a single previous evidence, positive timeout and reachable repair step', () => {
    const listenerConfig = {
      templateRef: { templateKey: 'checks', templateVersion: 1 },
      target: { from: 'previous_evidence' as const, key: 'build' },
      parameterBindings: { buildId: { field: 'externalId' } },
      pollIntervalSeconds: 300, onTimeout: { action: 'request_human_review' as const },
      onEvent: { ready: { action: 'continue' as const }, failed: { action: 'return' as const, stepCode: 'repair' } },
    };
    const check = (cardinality: string, code: string, timeoutSeconds: number) => validateListeners({
      listenerConfig, kind: 'active_listener', timeoutSeconds,
    }, '{}', [{ code, gatePolicyJson: JSON.stringify({
      evidenceDeclarations: [{ key: 'build', kind: 'BUILD', cardinality, requiredFields: ['externalId'] }],
    }) }]);
    expect(check('one', 'repair', 3600)).toBeUndefined();
    expect(check('many', 'repair', 3600)).toBeTruthy();
    expect(check('one', 'missing', 3600)).toBeTruthy();
    expect(check('one', 'repair', 0)).toBeTruthy();
  });
});
