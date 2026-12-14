import { DatePicker } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';

const { RangePicker } = DatePicker;

export const DEFAULT_RANGE_PRESET_DAYS = [7, 30, 90, 180] as const;

/** Window rule: no later than today, no earlier than maxSpanDays-1 days before the anchor (span inclusive of both ends). */
export function isTimeRangeDateDisabled(current: Dayjs, end: Dayjs, maxSpanDays: number): boolean {
  return !current.isValid() || current > dayjs().endOf('day')
    || current.isBefore(end.subtract(maxSpanDays - 1, 'day'), 'day');
}

/**
 * Project-wide unified date-window selection: last-N-days presets, capped at today, with max-span validation.
 * Shared by the three insights tabs and the workspace-level dashboard; the caller passes the end anchor based on the data cutoff date.
 */
export function TimeRangePicker({ value, onChange, ariaLabel, presetDays = DEFAULT_RANGE_PRESET_DAYS, end, maxSpanDays = 181, presetLabel, popupClassName }: {
  value: [Dayjs, Dayjs];
  onChange: (value: [Dayjs, Dayjs]) => void;
  ariaLabel: string;
  presetDays?: readonly number[];
  /** Anchor for presets and the lower bound; defaults to yesterday. */
  end?: Dayjs;
  maxSpanDays?: number;
  presetLabel?: (days: number) => string;
  popupClassName?: string;
}) {
  const { t } = useTranslation('insights');
  const anchor = end ?? dayjs().subtract(1, 'day');
  const labelOf = presetLabel ?? ((days: number) => t('participation.lastDays', { count: days }));
  const presets = presetDays.map((days) => ({
    label: labelOf(days),
    value: [anchor.subtract(days - 1, 'day'), anchor] as [Dayjs, Dayjs],
  }));
  const disabled = (current: Dayjs) => isTimeRangeDateDisabled(current, anchor, maxSpanDays);
  return <RangePicker
    aria-label={ariaLabel}
    popupClassName={popupClassName}
    allowClear={false}
    value={value}
    presets={presets}
    onChange={(dates) => {
      if (dates && dates[0] && dates[1]
        && !disabled(dates[0]) && !disabled(dates[1])
        && !dates[0].isAfter(dates[1], 'day')
        && dates[1].startOf('day').diff(dates[0].startOf('day'), 'day') < maxSpanDays) {
        onChange([dates[0], dates[1]]);
      }
    }}
    disabledDate={disabled}
  />;
}
