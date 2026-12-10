import type { ReactNode } from 'react';
import { Card, Tooltip } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';

/** A single metric card: title (optionally with a basis tooltip), value (optionally with a unit), bottom note. */
export function StatCard({ testId, label, value, unit, hint, tooltip }: {
  testId: string;
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  tooltip?: string;
}) {
  const fullValue = typeof value === 'string' || typeof value === 'number'
    ? `${value}${unit != null ? ` ${unit}` : ''}`
    : undefined;

  return (
    <Card className="space-dashboard-stat" data-testid={testId} styles={{ body: { padding: '14px 16px' } }}>
      <div className="space-dashboard-stat-label">
        <span title={label}>{label}</span>
        {tooltip != null && (
          <Tooltip title={tooltip}>
            <span role="img" aria-label={tooltip} className="space-dashboard-stat-info"><AwStrokeIcon name="info" size={12} /></span>
          </Tooltip>
        )}
      </div>
      <div className="space-dashboard-stat-value" title={fullValue}>
        {value}
        {unit != null && <span className="space-dashboard-stat-unit">{unit}</span>}
      </div>
      {hint != null && <div className="space-dashboard-stat-hint">{hint}</div>}
    </Card>
  );
}
