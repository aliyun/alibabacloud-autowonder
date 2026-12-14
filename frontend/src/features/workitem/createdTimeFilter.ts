import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';

/** Draft of the advanced filter's "Created time" condition: either side may be empty, supporting a start-only or end-only date. */
export interface CreatedTimeRangeDraft {
  from: Dayjs | null;
  to: Dayjs | null;
}

export const EMPTY_CREATED_TIME_RANGE: CreatedTimeRangeDraft = { from: null, to: null };

export function hasCreatedTimeRange(range: CreatedTimeRangeDraft): boolean {
  return !!range.from || !!range.to;
}

/** A start date later than the end date is an invalid range: the page shows a hint and does not submit the query. */
export function isCreatedTimeRangeInvalid(range: CreatedTimeRangeDraft): boolean {
  if (!range.from || !range.to) {
    return false;
  }
  return range.from.startOf('day').isAfter(range.to.startOf('day'));
}

/**
 * Convert the dates picked on the page into server-side bounds: dates are interpreted in the page (browser) timezone,
 * the start day's start is the inclusive lower bound, and 00:00 of the day after the end day is the exclusive upper bound, so the whole end day is included.
 */
export function toCreatedTimeQuery(range: CreatedTimeRangeDraft): { createdFrom?: string; createdTo?: string } {
  if (isCreatedTimeRangeInvalid(range)) {
    return {};
  }
  const query: { createdFrom?: string; createdTo?: string } = {};
  if (range.from) {
    query.createdFrom = range.from.startOf('day').toDate().toISOString();
  }
  if (range.to) {
    query.createdTo = range.to.startOf('day').add(1, 'day').toDate().toISOString();
  }
  return query;
}

/** Advanced-filter quick ranges: last week = the last 7 days including today; last month = the last 30 days including today. */
export type CreatedTimePresetKey = 'lastWeek' | 'lastMonth';

const PRESET_DAYS: Record<CreatedTimePresetKey, number> = { lastWeek: 7, lastMonth: 30 };

/** Build a quick range relative to "today" in the page timezone; both ends are normalized to the start of day, sharing the same bound semantics as manually picked dates. */
export function buildCreatedTimeRangePreset(
  preset: CreatedTimePresetKey,
  today: Dayjs = dayjs(),
): CreatedTimeRangeDraft {
  const end = today.startOf('day');
  return { from: end.subtract(PRESET_DAYS[preset] - 1, 'day'), to: end };
}
