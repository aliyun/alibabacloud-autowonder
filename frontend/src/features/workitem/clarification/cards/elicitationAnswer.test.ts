import { describe, it, expect } from 'vitest';
import { OTHER_SENTINEL, computeElicitationContent, unansweredFields, validateElicitation } from './elicitationAnswer';
import type { ElicitationField } from './schemaForm';

const f = (over: Partial<ElicitationField>): ElicitationField =>
  ({ name: 'q0', label: 'Question', control: 'text', required: false, ...over });

describe('computeElicitationContent', () => {
  it('single-select: the other-ideas text replaces the raw value', () => {
    const fields = [f({ control: 'select', required: true, options: [{ value: 'A', label: 'A' }] })];
    expect(computeElicitationContent(fields, { q0: OTHER_SENTINEL }, { q0: 'Custom plan' }))
      .toEqual({ q0: 'Custom plan' });
  });

  it('single-select: picking a real option submits that option', () => {
    const fields = [f({ control: 'select', options: [{ value: 'A', label: 'A' }] })];
    expect(computeElicitationContent(fields, { q0: 'A' }, {})).toEqual({ q0: 'A' });
  });

  it('multiselect: the custom value is appended verbatim to the array end, without a meaning-changing prefix', () => {
    const fields = [f({ control: 'multiselect', options: [{ value: 'A', label: 'A' }] })];
    expect(computeElicitationContent(fields, { q0: ['A', OTHER_SENTINEL] }, { q0: 'cn-beijing' }))
      .toEqual({ q0: ['A', 'cn-beijing'] });
  });

  it('multiselect: without other ideas checked, only the selection is submitted', () => {
    const fields = [f({ control: 'multiselect', options: [{ value: 'A', label: 'A' }] })];
    expect(computeElicitationContent(fields, { q0: ['A'] }, {})).toEqual({ q0: ['A'] });
  });

  it('text: the raw value is submitted verbatim', () => {
    const fields = [f({ control: 'text' })];
    expect(computeElicitationContent(fields, { q0: '  verbatim  ' }, {})).toEqual({ q0: '  verbatim  ' });
  });

  it('blank/unanswered optional fields are not submitted and never produce undeclared fields', () => {
    const fields = [f({ name: 'a', control: 'text' }), f({ name: 'b', control: 'boolean' })];
    expect(computeElicitationContent(fields, { b: false }, {})).toEqual({ b: false });
  });

  it('the json control flattens a parsed object and skips invalid JSON', () => {
    const fields = [f({ name: 'j', control: 'json' })];
    expect(computeElicitationContent(fields, { j: '{"x":1}' }, {})).toEqual({ x: 1 });
    expect(computeElicitationContent(fields, { j: 'not-json' }, {})).toEqual({});
  });
});

describe('unansweredFields', () => {
  it('lists unanswered questions; answered ones (including filled-in "Other ideas") no longer count', () => {
    const fields = [
      f({ name: 'a', control: 'select' }),
      f({ name: 'b', control: 'text' }),
      f({ name: 'c', control: 'multiselect' }),
    ];
    expect(unansweredFields(fields, {}, {}).map((x) => x.name)).toEqual(['a', 'b', 'c']);
    expect(unansweredFields(fields, { a: 'A', b: 'x', c: ['C'] }, {}).map((x) => x.name)).toEqual([]);
    expect(unansweredFields([fields[0]], { a: OTHER_SENTINEL }, { a: 'Custom' })).toEqual([]);
  });

  it('the json control spreads content into arbitrary keys and must not count as unanswered', () => {
    expect(unansweredFields([f({ name: 'j', control: 'json' })], {}, {})).toEqual([]);
  });
});

describe('validateElicitation', () => {
  it('a blank required field yields "Please fill in “field name”." and marks firstInvalidIndex', () => {
    const fields = [f({ name: 'a', control: 'select', required: true }), f({ name: 'b', control: 'text', required: true })];
    const r = validateElicitation(fields, { a: 'A' }, {});
    expect(r.errors.b).toBe('Please fill in “Question”.');
    expect(r.firstInvalidIndex).toBe(1);
  });

  it('other ideas selected but input blank: required error "Please enter your other ideas."', () => {
    const fields = [f({ control: 'select', required: true })];
    const r = validateElicitation(fields, { q0: OTHER_SENTINEL }, { q0: '   ' });
    expect(r.errors.q0).toBe('Please enter your other ideas.');
    expect(r.firstInvalidIndex).toBe(0);
  });

  it('multiselect with other ideas checked but input blank: required error "Please enter your other ideas."', () => {
    const fields = [f({ control: 'multiselect', required: true })];
    const r = validateElicitation(fields, { q0: [OTHER_SENTINEL] }, { q0: '  ' });
    expect(r.errors.q0).toBe('Please enter your other ideas.');
    expect(r.firstInvalidIndex).toBe(0);
  });

  it('all answered: no errors and firstInvalidIndex is -1', () => {
    const fields = [f({ control: 'select', required: true })];
    const r = validateElicitation(fields, { q0: 'A' }, {});
    expect(r.errors).toEqual({});
    expect(r.firstInvalidIndex).toBe(-1);
  });
});
