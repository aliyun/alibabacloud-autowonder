import { describe, expect, it } from 'vitest';
import type { Artifact } from '@/shared/types/workitem';
import { artifactCategories, artifactCategory, artifactReadingCategory, artifactsForReadingCategory } from './artifactGrouping';

const artifact = (id: number, dispatchId: number): Artifact => ({ id, dispatchId, workitemId: 1, name: 'artifacts/output/deliverables/report.md', type: 'MARKDOWN', size: null, gmtCreate: '' });

describe('artifact grouping and categories', () => {
  it('prioritizes conclusions and reports while folding metadata and preserving snapshots', () => {
    const files = [
      { name: 'evidence/triage-report.md', type: 'EVIDENCE' },
      { name: 'handoff/summary.md', type: 'HANDOFF' },
      { name: 'deliverables/runtime-source-revision.json', type: 'DELIVERABLE' },
      { name: 'handoff/metadata.json', type: 'HANDOFF' },
      { name: 'attempts/1/handoff/summary.md', type: 'SNAPSHOT' },
      { name: 'evidence/check.log', type: 'EVIDENCE' },
      { name: 'new-report.md', type: 'FUTURE_TYPE' },
    ].map((file, index) => ({ ...artifact(index, 10), ...file }));
    expect(files.map(artifactReadingCategory)).toEqual(['evidence', 'handoff', 'runtime', 'runtime', 'runtime', 'evidence', 'other']);
    expect(artifactsForReadingCategory([...files].reverse(), 'evidence').map(file => file.name)).toEqual(['evidence/triage-report.md', 'evidence/check.log']);
    expect(artifactsForReadingCategory(files, 'handoff').map(file => file.name)).toEqual(['handoff/summary.md']);
    expect(artifactCategories.flatMap(category => artifactsForReadingCategory(files, category.key)).map(file => file.id).sort()).toEqual(files.map(file => file.id).sort());
  });

  it('uses server types regardless of filenames, retaining future and missing types', () => {
    const types = ['DELIVERABLE', 'PATCH', 'HANDOFF', 'EVIDENCE', 'LEARNING', 'SNAPSHOT', 'RUNTIME', 'NEW_KIND', 'FILE', ''];
    expect(types.map(type => artifactCategory({ type }))).toEqual(['deliverables', 'patch', 'handoff', 'evidence', 'learning', 'runtime', 'runtime', 'other', 'other', 'other']);
    expect(artifactCategory({ type: ' evidence ' })).toBe('evidence');
    expect(artifactCategories.map(category => types.filter(type => artifactCategory({ type }) === category.key).length).reduce((a, b) => a + b)).toBe(types.length);
  });
});
