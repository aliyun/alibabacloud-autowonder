import { Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import { DEFAULT_RANGE_PRESET_DAYS, isTimeRangeDateDisabled, TimeRangePicker } from '@/shared/ui/TimeRangePicker';

/** Same presets as the "Insights - human-agent interaction" page: last 7 / 30 / 90 / 180 days. */
export const RANGE_PRESET_DAYS = DEFAULT_RANGE_PRESET_DAYS;

/**
 * Selectable range consistent with the insights page: no later than today, no earlier than "180 days before yesterday";
 * together with useInsightDateRange's maxDays=181 this keeps the window at most 181 calendar days.
 */
export function isDashboardDateDisabled(current: Dayjs): boolean {
  return isTimeRangeDateDisabled(current, dayjs().subtract(1, 'day'), 181);
}

/** RangePicker keeps date validation and the popup; exposed presets end yesterday, manual non-preset ranges show as custom. */
export function TimeWindowFilter({ value, onChange, ariaLabel }: {
  value: [Dayjs, Dayjs];
  onChange: (value: [Dayjs, Dayjs]) => void;
  ariaLabel: string;
}) {
  const { t } = useTranslation(['insights', 'spaceDashboard']);
  const end = dayjs().subtract(1, 'day');
  const selectedPreset = RANGE_PRESET_DAYS.find((days) =>
    value[1].isSame(end, 'day') && value[0].isSame(end.subtract(days - 1, 'day'), 'day'));

  return (
    <div className="space-dashboard-time-window">
      <TimeRangePicker
        ariaLabel={ariaLabel}
        popupClassName="space-dashboard-date-popup"
        end={end}
        value={value}
        onChange={onChange}
      />
      <Select<number | 'custom'>
        className="space-dashboard-range-preset"
        aria-label={ariaLabel}
        value={selectedPreset ?? 'custom'}
        options={[
          ...RANGE_PRESET_DAYS.map((days) => ({ value: days, label: t('participation.lastDays', { count: days }) })),
          { value: 'custom', label: t('spaceDashboard:range.custom'), disabled: true },
        ]}
        onChange={(days) => {
          if (typeof days === 'number' && (RANGE_PRESET_DAYS as readonly number[]).includes(days)) {
            onChange([end.subtract(days - 1, 'day'), end]);
          }
        }}
      />
    </div>
  );
}
