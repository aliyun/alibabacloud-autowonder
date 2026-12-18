import { expect, it } from 'vitest';
import { emptyDefinition, skeleton, trialParameters, validateDefinition } from './definition';

const property = { name: 'code', type: 'integer' as const, primaryKey: true, required: true };
const event = { key: 'change', name: 'Update', stop: false };
const def = { ...emptyDefinition(), name: 'Feed', events: [event], script: 'async function check() { return { events: [] }; }' };

it('validates names, identifiers, scheduling and compound primary keys before the trial', () => {
  expect(validateDefinition(def, 2)).toBeUndefined();
  for (const patch of [
    { maxConcurrency: 1.5 }, { maxConcurrency: 2147483648 }, { script: '测'.repeat(11000) }, { defaultIntervalSeconds: 61 }, { defaultIntervalSeconds: 86460 }, { events: [] },
    { events: [event, { ...event, key: 'other' }] }, { events: [event, { ...event, name: 'Other' }] },
    { events: [{ ...event, key: '__proto__' }] }, { properties: [{ ...property, primaryKey: false }] },
    { properties: [property, property] }, { properties: [{ ...property, required: false }] },
    { properties: [{ ...property, name: 'since' }], context: ['since'] },
  ]) expect(validateDefinition({ ...def, ...patch }, 2)).toBeTruthy();
  expect(validateDefinition({ ...def, properties: [property, { ...property, name: 'since' }] }, 2)).toBeUndefined();
});

it('sends only chosen context and typed, assigned properties, including false and zero', () => {
  const definition = { ...def, context: ['since'], properties: [
    property, { ...property, name: 'open', type: 'boolean' as const },
    { ...property, name: 'memo', required: false, primaryKey: false, type: 'string' as const },
  ] };
  const since = '2026-01-01T00:00:00.000Z';
  expect(trialParameters(definition, { code: '0', open: 'false', memo: '  ', stale: 'old' }, { since, workitemId: '12' }))
    .toEqual({ since, code: 0, open: false });
  for (const code of ['', ' ', '1.2', 'NaN', '9e99']) {
    expect(() => trialParameters(definition, { code, open: 'false' }, {})).toThrow();
  }
});

it('generates a single check with declared events without introducing invalid variable bindings', () => {
  const script = skeleton({ ...def, context: ['since'], properties: [property, { ...property, name: 'class' }] });
  expect(script).toContain('const { since, code } = params');
  expect(script).toContain('params.class');
  expect(script).toContain("type: 'change'");
});
