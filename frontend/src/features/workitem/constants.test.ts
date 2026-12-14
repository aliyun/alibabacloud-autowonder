import { describe, expect, it } from 'vitest';
import {
  CANCELED_STATUS_COLUMN,
  STATUS_COLUMNS,
  STATUS_FILTER_COLUMNS,
  statusCategoryOf,
  getPriorityMeta,
  priorityMap,
  UNKNOWN_PRIORITY,
  type WorkitemStatusInput,
} from './constants';

describe('priority display mapping', () => {
  it('maps stored values 0-3 to display labels with distinguishable colors', () => {
    expect(priorityMap[0]).toEqual({ color: 'red', label: 'Urgent' });
    expect(priorityMap[1]).toEqual({ color: 'orange', label: 'High' });
    expect(priorityMap[2]).toEqual({ color: 'blue', label: 'Medium' });
    expect(priorityMap[3]).toEqual({ color: 'default', label: 'Low' });
    expect(new Set([0, 1, 2, 3].map(p => priorityMap[p].color)).size).toBe(4);
  });

  it('resolves every known value through getPriorityMeta', () => {
    expect(getPriorityMeta(0).label).toBe('Urgent');
    expect(getPriorityMeta(1).label).toBe('High');
    expect(getPriorityMeta(2).label).toBe('Medium');
    expect(getPriorityMeta(3).label).toBe('Low');
  });

  it('shows Unknown priority for unknown values instead of mapping them to low priority', () => {
    expect(getPriorityMeta(4)).toBe(UNKNOWN_PRIORITY);
    expect(getPriorityMeta(-1).label).toBe('Unknown priority');
    expect(getPriorityMeta(99).color).toBe(UNKNOWN_PRIORITY.color);
    expect(getPriorityMeta(4).label).not.toBe(priorityMap[3].label);
  });
});

describe('statusCategoryOf', () => {
  it('returns the server-provided category as-is', () => {
    expect(statusCategoryOf({ statusCategory: 'NEW' })).toBe('NEW');
    expect(statusCategoryOf({ statusCategory: 'IN_PROGRESS' })).toBe('IN_PROGRESS');
    expect(statusCategoryOf({ statusCategory: 'PENDING_DECISION' })).toBe('PENDING_DECISION');
    expect(statusCategoryOf({ statusCategory: 'DONE' })).toBe('DONE');
    expect(statusCategoryOf({ statusCategory: 'CANCELED' })).toBe('CANCELED');
  });

  it('falls back to NEW when the server category is missing', () => {
    expect(statusCategoryOf({})).toBe('NEW');
    expect(statusCategoryOf({ statusCategory: null })).toBe('NEW');
    expect(statusCategoryOf({ statusCategory: undefined })).toBe('NEW');
    expect(statusCategoryOf(undefined as WorkitemStatusInput | undefined)).toBe('NEW');
  });

  it('never classifies by status name (spec 3.1: names are display-only)', () => {
    const namedItem = { statusName: 'In Development' } as unknown as WorkitemStatusInput;
    expect(statusCategoryOf(namedItem)).toBe('NEW');
  });
});

describe('STATUS_COLUMNS', () => {
  it('keeps exactly the four visible columns; CANCELED gets no column (spec 3.1, priority 0)', () => {
    expect(STATUS_COLUMNS.map(col => col.key)).toEqual(
      ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE'],
    );
  });
});

describe('STATUS_FILTER_COLUMNS', () => {
  it('appends Canceled so cancelled workitems can be filtered without adding a board column', () => {
    expect(STATUS_FILTER_COLUMNS.map(col => col.key)).toEqual(
      ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE', 'CANCELED'],
    );
    expect(STATUS_FILTER_COLUMNS[4]).toBe(CANCELED_STATUS_COLUMN);
    expect(CANCELED_STATUS_COLUMN.title).toBe('Canceled');
  });
});
