import { describe, expect, it } from 'vitest';
import { displayNameWithoutId, stripAssigneeIdSuffix } from './nameDisplay';

describe('stripAssigneeIdSuffix', () => {
  it('strips half-width and full-width id suffixes with optional spaces', () => {
    expect(stripAssigneeIdSuffix('Cai He(10000)')).toBe('Cai He');
    expect(stripAssigneeIdSuffix('Cai He（10000）')).toBe('Cai He');
    expect(stripAssigneeIdSuffix('Tao Fei (10018)')).toBe('Tao Fei');
    expect(stripAssigneeIdSuffix('AW Full-stack Developer(40013) ')).toBe('AW Full-stack Developer');
    expect(stripAssigneeIdSuffix('Human（ 40013 ）')).toBe('Human');
  });

  it('keeps bracket content that is not a pure id suffix', () => {
    expect(stripAssigneeIdSuffix('Zhang San(R&D)')).toBe('Zhang San(R&D)');
    expect(stripAssigneeIdSuffix('External Collaboration(Frontend)')).toBe('External Collaboration(Frontend)');
    expect(stripAssigneeIdSuffix('Cai He')).toBe('Cai He');
    expect(stripAssigneeIdSuffix('Zhang San(P0)')).toBe('Zhang San(P0)');
  });

  it('falls back to the original name when stripping leaves nothing', () => {
    expect(stripAssigneeIdSuffix('(10000)')).toBe('(10000)');
    expect(stripAssigneeIdSuffix('（10000）')).toBe('（10000）');
  });
});

describe('displayNameWithoutId', () => {
  it('prefers the display name and strips its id suffix', () => {
    expect(displayNameWithoutId('Cai He(10000)', 'caihe')).toBe('Cai He');
    expect(displayNameWithoutId('AW Full-stack Developer(40013)', null)).toBe('AW Full-stack Developer');
    expect(displayNameWithoutId(undefined, 'No Suffix')).toBe('No Suffix');
  });

  it('falls back to the login name and strips it too', () => {
    expect(displayNameWithoutId(null, 'Tao Fei(10018)')).toBe('Tao Fei');
    expect(displayNameWithoutId('', 'fallback')).toBe('fallback');
  });

  it('returns null when both names are empty', () => {
    expect(displayNameWithoutId(null, null)).toBeNull();
    expect(displayNameWithoutId(undefined, undefined)).toBeNull();
    expect(displayNameWithoutId('', '')).toBeNull();
  });
});
