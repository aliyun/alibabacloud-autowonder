import type { Workitem } from '@/shared/types/workitem';

export type Translate = (key: string, options?: Record<string, unknown>) => string;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Readable duration: minutes / hours / days; under a minute gets its own label to avoid showing 0 minutes. */
export function formatElapsed(elapsedMs: number, translate: Translate): string {
  if (elapsedMs < MINUTE) {
    return translate('duration.lessThanMinute');
  }
  if (elapsedMs < HOUR) {
    return translate('duration.minutes', { value: Math.floor(elapsedMs / MINUTE) });
  }
  if (elapsedMs < DAY) {
    return translate('duration.hours', { value: Math.floor(elapsedMs / HOUR) });
  }
  return translate('duration.days', { value: Math.floor(elapsedMs / DAY) });
}

/**
 * Workbench duration cell: agents use this round's dispatch start/end; humans use the wait time since the latest assignment.
 * When a reliable start or end is missing, show only "—" (matching the prototype) without appending status explanations.
 */
export function durationText(
  item: Pick<Workitem, 'roundStartedAt' | 'roundEndedAt' | 'statusCategory'>,
  now: number,
  translate: Translate,
): string {
  const terminal = item.statusCategory === 'DONE' || item.statusCategory === 'CANCELED';
  const startedAt = item.roundStartedAt ? Date.parse(item.roundStartedAt) : null;
  const endedAt = item.roundEndedAt ? Date.parse(item.roundEndedAt) : null;
  if (startedAt == null || Number.isNaN(startedAt)) {
    return translate('duration.none');
  }
  if (terminal) {
    if (endedAt == null || Number.isNaN(endedAt)) {
      return translate('duration.none');
    }
    return formatElapsed(Math.max(0, endedAt - startedAt), translate);
  }
  const effectiveEnd = endedAt != null && !Number.isNaN(endedAt) ? endedAt : now;
  return formatElapsed(Math.max(0, effectiveEnd - startedAt), translate);
}
