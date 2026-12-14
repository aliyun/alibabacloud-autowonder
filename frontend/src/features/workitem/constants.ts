import { i18n } from '@/shared/i18n';
import type { StatusColorKey } from '@/shared/ui/StatusTag';

/** Dashboard category → StatusTag palette key; shared by the list status column and dashboard cards. */
export const STATUS_CATEGORY_TAG_COLOR: Record<string, StatusColorKey> = {
  NEW: 'gray',
  IN_PROGRESS: 'blue',
  PENDING_DECISION: 'amber',
  DONE: 'green',
  CANCELED: 'gray',
};

export const workTypeMap: Record<string, { color: string; label: string }> = {
  REQ: { color: 'blue', get label() { return i18n.t('workitem:workType.requirement'); } },
  TASK: { color: 'green', get label() { return i18n.t('workitem:workType.task'); } },
  BUG: { color: 'red', get label() { return i18n.t('workitem:workType.bug'); } },
};

/**
 * Priority display mapping, consistent with the create form's P0–P3 (urgent/high/medium/low) semantics:
 * shared by list, dashboard and detail; stored values map directly to display labels, numbers are no
 * longer shown separately.
 */
export const priorityMap: Record<number, { color: string; label: string }> = {
  0: { color: 'red', get label() { return i18n.t('workitem:priority.urgent'); } },
  1: { color: 'orange', get label() { return i18n.t('workitem:priority.high'); } },
  2: { color: 'blue', get label() { return i18n.t('workitem:priority.medium'); } },
  3: { color: 'default', get label() { return i18n.t('workitem:priority.low'); } },
};

export const UNKNOWN_PRIORITY: { color: string; label: string } = {
  color: 'default',
  get label() { return i18n.t('workitem:priority.unknown'); },
};

/** Unknown priority values display "Unknown priority"; not mapped to low priority, data unchanged. */
export function getPriorityMeta(priority: number): { color: string; label: string } {
  return priorityMap[priority] ?? UNKNOWN_PRIORITY;
}

export interface StatusColumn {
  key: string;
  title: string;
  color: string;
}

export interface WorkitemStatusInput {
  /** Dashboard category delivered by the server under the unified basis (spec 3.1). */
  statusCategory?: string | null;
}

/** The four columns of the default dashboard; CANCELED is only a filter value and does not enter the default dashboard (spec 3.1, priority 0). */
export const STATUS_COLUMNS: StatusColumn[] = [
  { key: 'NEW', get title() { return i18n.t('workitem:status.new'); }, color: 'var(--aw-border)' },
  { key: 'IN_PROGRESS', get title() { return i18n.t('workitem:status.inProgress'); }, color: 'var(--aw-accent-text)' },
  { key: 'PENDING_DECISION', get title() { return i18n.t('workitem:status.pendingDecision'); }, color: 'var(--aw-warning-deep)' },
  { key: 'DONE', get title() { return i18n.t('workitem:status.done'); }, color: 'var(--aw-success-deep)' },
];

/** The canceled column is shown only when "Canceled" is explicitly selected in the status filter. */
export const CANCELED_STATUS_COLUMN: StatusColumn = {
  key: 'CANCELED', get title() { return i18n.t('workitem:status.canceled'); }, color: 'var(--aw-muted)',
};

/** Status filter dropdown: the four dashboard columns + canceled, for viewing canceled work items hidden by the default dashboard. */
export const STATUS_FILTER_COLUMNS: StatusColumn[] = [...STATUS_COLUMNS, CANCELED_STATUS_COLUMN];

/** Read the dashboard category delivered by the server; fall back to New when missing (spec 3.1: status names do not participate in the decision). */
export function statusCategoryOf(item?: WorkitemStatusInput | null): string {
  if (!item || !item.statusCategory) return 'NEW';
  return item.statusCategory;
}
