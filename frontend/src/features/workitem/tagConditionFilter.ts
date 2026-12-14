/** Tag logic operators: AND = contains all, OR/IN = matches any, NOT = excludes all. */
export type WorkitemTagConditionOp = 'AND' | 'OR' | 'IN' | 'NOT';

export interface WorkitemTagCondition {
  op: WorkitemTagConditionOp;
  tags: string[];
}

/** rowId is only a React list key; it is stripped during serialization and never sent in the request. */
export interface WorkitemTagConditionDraft extends WorkitemTagCondition {
  rowId: number;
}

/** Full set of valid operators: shared by the UI dropdown and URL parsing to avoid enum drift between the two. */
export const TAG_CONDITION_OPS: readonly WorkitemTagConditionOp[] = ['AND', 'OR', 'IN', 'NOT'];

export const TAG_CONDITION_LIMIT = 30;
export const TAG_CONDITIONS_MAX_LENGTH = 4000;

export function createEmptyTagCondition(rowId: number): WorkitemTagConditionDraft {
  return { rowId, op: 'AND', tags: [] };
}

/** Serialize to the server parameter: conditions are always AND-ed; an empty array means no filtering. */
export function serializeTagConditions(conditions: WorkitemTagConditionDraft[]): string | undefined {
  if (conditions.length === 0) {
    return undefined;
  }
  return JSON.stringify(conditions.map(({ op, tags }) => ({ op, tags })));
}

export function hasIncompleteTagCondition(conditions: WorkitemTagCondition[]): boolean {
  return conditions.some((condition) => condition.tags.length === 0);
}

/** GET URL protection: the page does not submit the query when the serialized result exceeds the limit. */
export function isTagConditionsTooLong(conditions: WorkitemTagConditionDraft[]): boolean {
  const serialized = serializeTagConditions(conditions);
  return serialized !== undefined && serialized.length > TAG_CONDITIONS_MAX_LENGTH;
}
