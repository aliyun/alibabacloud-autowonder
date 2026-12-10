import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import type { WorkitemStatusCategory } from './api';
import { STATUS_FILTER_COLUMNS, workTypeMap } from './constants';
import { EMPTY_CREATED_TIME_RANGE } from './createdTimeFilter';
import type { WorkitemAdvancedFilterState } from './components/WorkitemAdvancedFilter';
import {
  TAG_CONDITION_LIMIT,
  TAG_CONDITION_OPS,
  isTagConditionsTooLong,
  serializeTagConditions,
  type WorkitemTagConditionDraft,
  type WorkitemTagConditionOp,
} from './tagConditionFilter';

/** Ownership scope at the top of the list page; corresponds to the backend's pendingDecisionOnly / mineScope. */
export type WorkitemListScope = 'ALL' | 'PENDING' | 'CREATED' | 'ASSIGNED' | 'WATCHED' | 'COMMENTED';

const WORKITEM_LIST_SCOPES: readonly WorkitemListScope[] = [
  'ALL', 'PENDING', 'CREATED', 'ASSIGNED', 'WATCHED', 'COMMENTED',
];

/**
 * URL parameter names stay consistent with the server-side /api/workitems query parameters for easy
 * cross-reference and manual link building. Two exceptions:
 * - scope is a UI-side scope aggregation; the backend expresses it via pendingDecisionOnly / mineScope;
 * - created time in the URL is the page-selected date (YYYY-MM-DD), converted to ISO boundaries by
 *   toCreatedTimeQuery at request time.
 */
export const WORKITEM_LIST_URL_PARAM = {
  scope: 'scope',
  workType: 'workType',
  statusCategory: 'statusCategory',
  keyword: 'keyword',
  tag: 'tag',
  createdFrom: 'createdFrom',
  createdTo: 'createdTo',
  creatorIds: 'creatorIds',
  tagConditions: 'tagConditions',
  squadIds: 'squadIds',
  unassignedSquad: 'unassignedSquad',
} as const;

export interface WorkitemListUrlFilters {
  scope: WorkitemListScope;
  workType?: string;
  statusCategory?: WorkitemStatusCategory;
  keyword?: string;
  tag?: string;
  advancedFilter: WorkitemAdvancedFilterState;
}

/** A single filter change; explicitly passing undefined clears that condition, absent keys keep their original values. */
export interface WorkitemListFilterPatch {
  scope?: WorkitemListScope;
  workType?: string;
  statusCategory?: WorkitemStatusCategory;
  keyword?: string;
  tag?: string;
  advancedFilter?: WorkitemAdvancedFilterState;
}

/**
 * Merges one filter change into the current conditions. Filter handlers use this as the baseline to
 * write the address synchronously, so consecutive operations (e.g. changing the scope then immediately
 * clearing the keyword) do not depend on React Router's not-yet-committed address.
 */
export function mergeWorkitemListFilters(
  current: WorkitemListUrlFilters,
  patch: WorkitemListFilterPatch,
): WorkitemListUrlFilters {
  return {
    scope: patch.scope ?? current.scope,
    workType: 'workType' in patch ? patch.workType : current.workType,
    statusCategory: 'statusCategory' in patch ? patch.statusCategory : current.statusCategory,
    keyword: 'keyword' in patch ? patch.keyword : current.keyword,
    tag: 'tag' in patch ? patch.tag : current.tag,
    advancedFilter: patch.advancedFilter ?? current.advancedFilter,
  };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ID_ONLY = /^\d+$/;

function emptyAdvancedFilter(): WorkitemAdvancedFilterState {
  return {
    created: { ...EMPTY_CREATED_TIME_RANGE },
    creatorIds: [],
    tagConditions: [],
    squadIds: [],
    unassignedSquad: false,
  };
}

function parseText(raw: string | null): string | undefined {
  return raw === null || raw === '' ? undefined : raw;
}

function parseScope(raw: string | null, fallback: WorkitemListScope): WorkitemListScope {
  return WORKITEM_LIST_SCOPES.includes(raw as WorkitemListScope) ? raw as WorkitemListScope : fallback;
}

function parseWorkType(raw: string | null): string | undefined {
  return raw !== null && Object.prototype.hasOwnProperty.call(workTypeMap, raw) ? raw : undefined;
}

function parseStatusCategory(raw: string | null): WorkitemStatusCategory | undefined {
  return STATUS_FILTER_COLUMNS.some((column) => column.key === raw)
    ? raw as WorkitemStatusCategory
    : undefined;
}

/** Comma-separated local ID list: non-positive integers and duplicates are silently dropped. */
function parseIdList(raw: string | null): number[] {
  if (!raw) {
    return [];
  }
  const ids = new Set<number>();
  raw.split(',').forEach((part) => {
    const value = part.trim();
    if (!ID_ONLY.test(value)) {
      return;
    }
    const id = Number(value);
    if (Number.isSafeInteger(id) && id > 0) {
      ids.add(id);
    }
  });
  return Array.from(ids);
}

/** Created time in the URL is the page-selected date; backfill it as a draft at the start of that day, consistent with the advanced filter's date semantics. */
function parseDateBound(raw: string | null): Dayjs | null {
  if (!raw || !DATE_ONLY.test(raw)) {
    return null;
  }
  const parsed = dayjs(raw);
  return parsed.isValid() && parsed.format('YYYY-MM-DD') === raw ? parsed.startOf('day') : null;
}

function parseTagConditions(raw: string | null): WorkitemTagConditionDraft[] {
  if (!raw) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const conditions: WorkitemTagConditionDraft[] = [];
  for (const item of parsed) {
    if (conditions.length >= TAG_CONDITION_LIMIT) {
      break;
    }
    if (!item || typeof item !== 'object') {
      continue;
    }
    const { op, tags } = item as { op?: unknown; tags?: unknown };
    if (typeof op !== 'string' || !TAG_CONDITION_OPS.includes(op as WorkitemTagConditionOp)) {
      continue;
    }
    if (!Array.isArray(tags)) {
      continue;
    }
    const cleanTags = tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '');
    if (cleanTags.length === 0) {
      continue;
    }
    conditions.push({ rowId: conditions.length + 1, op: op as WorkitemTagConditionOp, tags: cleanTags });
  }
  // Shares the same length guardrail as the advanced filter modal, so over-long share links cannot bypass the GET request limit
  return isTagConditionsTooLong(conditions) ? [] : conditions;
}

function parseAdvancedFilter(params: URLSearchParams): WorkitemAdvancedFilterState {
  const advancedFilter = emptyAdvancedFilter();
  const createdFrom = parseDateBound(params.get(WORKITEM_LIST_URL_PARAM.createdFrom));
  const createdTo = parseDateBound(params.get(WORKITEM_LIST_URL_PARAM.createdTo));
  if (createdFrom) {
    advancedFilter.created.from = createdFrom;
  }
  if (createdTo) {
    advancedFilter.created.to = createdTo;
  }
  advancedFilter.creatorIds = parseIdList(params.get(WORKITEM_LIST_URL_PARAM.creatorIds));
  advancedFilter.tagConditions = parseTagConditions(params.get(WORKITEM_LIST_URL_PARAM.tagConditions));
  if (params.get(WORKITEM_LIST_URL_PARAM.unassignedSquad) === 'true') {
    advancedFilter.unassignedSquad = true;
  } else {
    advancedFilter.squadIds = parseIdList(params.get(WORKITEM_LIST_URL_PARAM.squadIds));
  }
  return advancedFilter;
}

/**
 * Parses list filter conditions from the address bar. Invalid enums, invalid dates and corrupted tag
 * condition JSON are all silently dropped, so hand-broken share links still open the page and degrade
 * to a looser query.
 */
export function parseWorkitemListSearchParams(
  params: URLSearchParams,
  fallbackScope: WorkitemListScope = 'ALL',
): WorkitemListUrlFilters {
  return {
    scope: parseScope(params.get(WORKITEM_LIST_URL_PARAM.scope), fallbackScope),
    workType: parseWorkType(params.get(WORKITEM_LIST_URL_PARAM.workType)),
    statusCategory: parseStatusCategory(params.get(WORKITEM_LIST_URL_PARAM.statusCategory)),
    keyword: parseText(params.get(WORKITEM_LIST_URL_PARAM.keyword)),
    tag: parseText(params.get(WORKITEM_LIST_URL_PARAM.tag)),
    advancedFilter: parseAdvancedFilter(params),
  };
}

/** Fixed-order serialization; empty conditions are not written. scope is always kept so share links are unaffected by the recipient's local preferences. */
export function toWorkitemListSearchParams(filters: WorkitemListUrlFilters): URLSearchParams {
  const params = new URLSearchParams();
  const { scope, workType, statusCategory, keyword, tag, advancedFilter } = filters;
  params.set(WORKITEM_LIST_URL_PARAM.scope, scope);
  if (workType) {
    params.set(WORKITEM_LIST_URL_PARAM.workType, workType);
  }
  if (statusCategory) {
    params.set(WORKITEM_LIST_URL_PARAM.statusCategory, statusCategory);
  }
  if (keyword) {
    params.set(WORKITEM_LIST_URL_PARAM.keyword, keyword);
  }
  if (tag) {
    params.set(WORKITEM_LIST_URL_PARAM.tag, tag);
  }
  if (advancedFilter.created.from) {
    params.set(WORKITEM_LIST_URL_PARAM.createdFrom, advancedFilter.created.from.format('YYYY-MM-DD'));
  }
  if (advancedFilter.created.to) {
    params.set(WORKITEM_LIST_URL_PARAM.createdTo, advancedFilter.created.to.format('YYYY-MM-DD'));
  }
  if (advancedFilter.creatorIds.length > 0) {
    params.set(WORKITEM_LIST_URL_PARAM.creatorIds, advancedFilter.creatorIds.join(','));
  }
  const tagConditions = serializeTagConditions(advancedFilter.tagConditions);
  if (tagConditions) {
    params.set(WORKITEM_LIST_URL_PARAM.tagConditions, tagConditions);
  }
  if (advancedFilter.unassignedSquad) {
    params.set(WORKITEM_LIST_URL_PARAM.unassignedSquad, 'true');
  } else if (advancedFilter.squadIds.length > 0) {
    params.set(WORKITEM_LIST_URL_PARAM.squadIds, advancedFilter.squadIds.join(','));
  }
  return params;
}
