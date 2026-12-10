import { describe, it, expect } from 'vitest';
import { parseElicitationSchema } from './schemaForm';

// Real payload captured from qodercli 1.1.25; do not replace with synthetic fixtures:
// stuffing option explanations line by line into description is Qoder's actual practice.
const qoderSchema = {
  type: 'object',
  title: 'Answer Questions',
  properties: {
    q0: {
      type: 'string',
      title: 'Tech stack',
      description:
        'What tech stack does the project use? (The repo is currently empty; the basics must be decided first)\nNext.js full-stack (recommended): Frontend and backend in one, with built-in API routes.\nExpress + React separated: Classic separated architecture.\nOther: Please specify in Additional notes.',
      oneOf: [
        { const: 'Next.js full-stack (recommended)', title: 'Next.js full-stack (recommended)' },
        { const: 'Express + React separated', title: 'Express + React separated' },
        { const: 'Other', title: 'Other' },
      ],
    },
    q1: { type: 'string', title: 'Additional notes' },
  },
  required: ['q0'],
};

describe('parseElicitationSchema', () => {
  // F8
  it('maps oneOf string to a single-select field', () => {
    const form = parseElicitationSchema(qoderSchema);
    const q0 = form.fields.find((f) => f.name === 'q0')!;
    expect(q0.control).toBe('select');
    expect(q0.label).toBe('Tech stack');
    expect(q0.required).toBe(true);
    expect(q0.options?.map((o) => o.value)).toEqual([
      'Next.js full-stack (recommended)',
      'Express + React separated',
      'Other',
    ]);
    expect(form.fallback).toBe(false);
    expect(form.title).toBe('Answer Questions');
  });

  // F12: option explanations must be split out and attached to their options, otherwise the user sees one big blob
  // of text mixed into the question.
  it('splits option explanations out of description onto each option', () => {
    const form = parseElicitationSchema(qoderSchema);
    const q0 = form.fields.find((f) => f.name === 'q0')!;
    expect(q0.description).toBe('What tech stack does the project use? (The repo is currently empty; the basics must be decided first)');
    const next = q0.options!.find((o) => o.value === 'Next.js full-stack (recommended)')!;
    expect(next.hint).toBe('Frontend and backend in one, with built-in API routes.');
    const other = q0.options!.find((o) => o.value === 'Other')!;
    expect(other.hint).toBe('Please specify in Additional notes.');
  });

  it('keeps unmatched description lines in the question body', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        q0: {
          type: 'string',
          description: 'Pick one\nNote: this is not an option line\nA: Explanation of A\nB:\nA casual extra line',
          oneOf: [
            { const: 'a', title: 'A' },
            { const: 'b', title: 'B' },
          ],
        },
      },
    });
    const q0 = form.fields[0];
    expect(q0.description).toBe('Pick one\nNote: this is not an option line\nB:\nA casual extra line');
    expect(q0.options![0].hint).toBe('Explanation of A');
    expect(q0.options![1].hint).toBeUndefined();
  });

  it('accepts full-width colons and falls back to const when a title is absent', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        q0: {
          type: 'string',
          description: '选一个\n甲：全角冒号说明',
          oneOf: [{ const: '甲' }],
        },
      },
    });
    const q0 = form.fields[0];
    expect(q0.options![0].label).toBe('甲');
    expect(q0.options![0].hint).toBe('全角冒号说明');
    expect(q0.description).toBe('选一个');
  });

  // F9
  it('maps plain string to a text field', () => {
    const form = parseElicitationSchema(qoderSchema);
    const q1 = form.fields.find((f) => f.name === 'q1')!;
    expect(q1.control).toBe('text');
    expect(q1.required).toBe(false);
    expect(q1.description).toBeUndefined();
  });

  it('keeps the description as-is for fields without options', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: { q0: { type: 'string', description: 'First line\nSecond line' } },
    });
    expect(form.fields[0].description).toBe('First line\nSecond line');
    expect(form.fields[0].label).toBe('q0');
  });

  it('maps boolean to a switch and number to numeric input', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        a: { type: 'boolean', title: 'Switch' },
        b: { type: 'integer', title: 'Count' },
        c: { type: 'number', title: 'Ratio' },
      },
    });
    expect(form.fields.find((f) => f.name === 'a')!.control).toBe('boolean');
    expect(form.fields.find((f) => f.name === 'b')!.control).toBe('number');
    expect(form.fields.find((f) => f.name === 'c')!.control).toBe('number');
  });

  it('maps array of oneOf to multi-select', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        tags: {
          type: 'array',
          title: 'Tags',
          items: { oneOf: [{ const: 'x', title: 'X' }, { const: 'y', title: 'Y' }] },
        },
      },
    });
    const tags = form.fields.find((f) => f.name === 'tags')!;
    expect(tags.control).toBe('multiselect');
    expect(tags.options?.map((o) => o.label)).toEqual(['X', 'Y']);
  });

  // Captured from qodercli 1.1.31: multiselect uses items.anyOf (not oneOf), with minItems/maxItems.
  // The old parser only recognized items.oneOf, so real multiselect payloads degraded to a JSON textarea — the user saw one big input box and no checkboxes.
  it('maps array of anyOf (real qodercli multiselect shape) to multi-select', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        q0: {
          type: 'array',
          title: 'Deliverables',
          description: 'Which deliverables are needed?\nCode: Implementation code.\nDocuments: Design documents.\nTests: Unit tests.',
          minItems: 1,
          maxItems: 3,
          items: {
            anyOf: [
              { const: 'Code', title: 'Code' },
              { const: 'Documents', title: 'Documents' },
              { const: 'Tests', title: 'Tests' },
            ],
          },
        },
      },
      required: ['q0'],
    });
    const q0 = form.fields.find((f) => f.name === 'q0')!;
    expect(q0.control).toBe('multiselect');
    expect(q0.options?.map((o) => o.value)).toEqual(['Code', 'Documents', 'Tests']);
  });

  // A multiselect description also stuffs option explanations line by line; they must be split onto each option's hint just like single-select.
  it('splits option explanations onto multiselect options like single-select', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        q0: {
          type: 'array',
          title: 'Deliverables',
          description: 'Which deliverables are needed?\nCode: Implementation code.\nDocuments: Design documents.',
          items: {
            anyOf: [
              { const: 'Code', title: 'Code' },
              { const: 'Documents', title: 'Documents' },
            ],
          },
        },
      },
    });
    const q0 = form.fields.find((f) => f.name === 'q0')!;
    expect(q0.control).toBe('multiselect');
    expect(q0.description).toBe('Which deliverables are needed?');
    expect(q0.options!.find((o) => o.value === 'Code')!.hint).toBe('Implementation code.');
    expect(q0.options!.find((o) => o.value === 'Documents')!.hint).toBe('Design documents.');
  });

  // When a single field is unrecognizable, degrade only that field; the other questions remain answerable.
  it('degrades only the unrecognised property to a json field', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        q0: { type: 'string' },
        weird: { type: 'array', items: { type: 'string' } },
        broken: 'not-a-schema',
      },
    });
    expect(form.fallback).toBe(false);
    expect(form.fields.map((f) => f.control)).toEqual(['text', 'json', 'json']);
    expect(form.fields[1].rawSchema).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('treats an empty oneOf as a plain text field', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: { q0: { type: 'string', oneOf: [] } },
    });
    expect(form.fields[0].control).toBe('text');
  });

  it('skips oneOf entries without a const and degrades when none survive', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: {
        q0: { type: 'string', oneOf: [{ title: 'No const' }, { const: 'a', title: 'A' }] },
        q1: { type: 'string', oneOf: [{ const: null }, 'junk'] },
      },
    });
    expect(form.fields[0].control).toBe('select');
    expect(form.fields[0].options).toHaveLength(1);
    expect(form.fields[1].control).toBe('text');
  });

  it('leaves description undefined when a select carries no description', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: { q0: { type: 'string', oneOf: [{ const: 'a', title: 'A' }] } },
    });
    expect(form.fields[0].control).toBe('select');
    expect(form.fields[0].description).toBeUndefined();
  });

  // F11: an unrecognizable schema must not blank the screen; degrade to a JSON textarea so the user can still answer.
  it('falls back to a raw JSON field for unrecognised schemas', () => {
    const form = parseElicitationSchema({ type: 'array', items: { type: 'string' } });
    expect(form.fallback).toBe(true);
    expect(form.fields).toHaveLength(1);
    expect(form.fields[0].control).toBe('json');
    expect(form.fields[0].rawSchema).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('falls back for null or malformed input', () => {
    expect(parseElicitationSchema(null).fallback).toBe(true);
    expect(parseElicitationSchema(undefined).fallback).toBe(true);
    expect(parseElicitationSchema('a string').fallback).toBe(true);
    expect(parseElicitationSchema({ type: 'object' }).fallback).toBe(true);
    expect(parseElicitationSchema({ type: 'object', properties: {} }).fallback).toBe(true);
  });

  it('ignores a non-array required list', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: { q0: { type: 'string' } },
      required: 'q0',
    });
    expect(form.fields[0].required).toBe(false);
  });

  // Property order must be stable: the question order of q0/q1/q2 carries meaning.
  it('preserves property order', () => {
    const form = parseElicitationSchema({
      type: 'object',
      properties: { q2: { type: 'string' }, q0: { type: 'string' }, q1: { type: 'string' } },
    });
    expect(form.fields.map((f) => f.name)).toEqual(['q2', 'q0', 'q1']);
  });

  it('exposes the original schema for the folded raw view', () => {
    const form = parseElicitationSchema(qoderSchema);
    expect(form.raw).toBe(qoderSchema);
  });
});
