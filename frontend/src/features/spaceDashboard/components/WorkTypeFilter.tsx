import { useTranslation } from 'react-i18next';

export const DASHBOARD_WORK_TYPES = ['REQ', 'BUG', 'TASK'] as const;
export type DashboardWorkType = (typeof DASHBOARD_WORK_TYPES)[number];

// The dynamic key mapping must be explicitly narrowed to a literal union before strictKeyChecks allows passing it to t().
const WORK_TYPE_LABEL_KEYS: Record<DashboardWorkType, 'workType.REQ' | 'workType.BUG' | 'workType.TASK'> = {
  REQ: 'workType.REQ',
  BUG: 'workType.BUG',
  TASK: 'workType.TASK',
};

/** Type filter dedicated to the work item delivery section: requirement / bug / task, at least one kept. */
export function WorkTypeFilter({ value, onChange }: {
  value: DashboardWorkType[];
  onChange: (value: DashboardWorkType[]) => void;
}) {
  const { t } = useTranslation('spaceDashboard');
  return (
    <fieldset className="space-dashboard-work-types" aria-label={t('workType.label')}>
      {DASHBOARD_WORK_TYPES.map((type) => (
        <label key={type}>
          <input
            type="checkbox"
            name="space-dashboard-work-type"
            checked={value.includes(type)}
            data-testid={`space-dashboard-work-type-${type}`}
            onChange={(event) => {
              const next = event.target.checked ? [...value, type] : value.filter((item) => item !== type);
              // Deselecting everything would leave the section without a stats basis; keep the last type.
              if (next.length > 0) {
                onChange(next);
              }
            }}
          />
          {t(WORK_TYPE_LABEL_KEYS[type])}
        </label>
      ))}
    </fieldset>
  );
}
