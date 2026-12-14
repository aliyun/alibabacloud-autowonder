import { useTranslation } from 'react-i18next';
import { Popover } from 'antd';
import { MetricCardShell } from './MetricCardShell';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { i18n } from '@/shared/i18n';
import { formatCredits } from '@/shared/lib/tokenFormat';
import type { CostMetrics, WorkerCost } from '../types';

interface CreditsCostCardProps {
  cost: CostMetrics;
  variant?: 'card' | 'panel';
}

function workerLabel(row: WorkerCost): string {
  const name = row.agentName?.trim();
  if (name) return name;
  return row.agentId != null
    ? i18n.t('insights:cost.workerFallback', { id: row.agentId })
    : i18n.t('insights:cost.workerUnknown');
}

function CreditsBreakdown({ cost, rows }: { cost: CostMetrics; rows: WorkerCost[] }) {
  return (
    <div data-testid="insights-credits-breakdown" style={{ minWidth: 220, lineHeight: '1.8' }}>
      <div style={{ fontWeight: 600 }}>{i18n.t('insights:cost.breakdownTitle')}</div>
      {rows.map((row, index) => (
        <div key={`${row.agentId ?? 'unknown'}-${index}`}>
          <span>{workerLabel(row)}</span>
          <span style={{ marginLeft: 8 }}>{formatCredits(row.credits)}</span>
          {row.conversationCredits != null && row.conversationCredits > 0 && (
            <span style={{ marginLeft: 6, color: 'var(--aw-muted)' }}>
              {i18n.t('insights:cost.conversationPortion', { amount: formatCredits(row.conversationCredits) })}
            </span>
          )}
        </div>
      ))}
      <div>
        <span style={{ fontWeight: 600 }}>{i18n.t('insights:cost.breakdownTotal')}</span>
        <span style={{ marginLeft: 8 }}>{formatCredits(cost.totalCredits)}</span>
      </div>
    </div>
  );
}

// The cost card is the only metric card on the site that reads real aggregates read-only: the primary slot shows credits only, no Token breakdown,
// it accepts only backend metrics.cost, with no seed scaling, estimation or synthesis.
// Frontend and backend ship independently; older backends may lack the credits field: fall back to 0 / empty trend when missing,
// and a cost card rendering error must never affect other modules of the realtime dashboard.
// The panel variant is only for the cost analysis section: keep the card container, drop the duplicate title row and trend line so the three stats become the visual focus.
export function CreditsCostCard({ cost, variant = 'card' }: CreditsCostCardProps) {
  const { t } = useTranslation('insights');
  const kpis = [
    { label: t('cost.totalCredits'), value: formatCredits(cost.totalCredits) },
    { label: t('cost.perTask'), value: formatCredits(cost.avgCreditsPerTask) },
    { label: t('cost.dailyAverage'), value: formatCredits(cost.dailyAvgCredits) },
  ];
  // Older backends lack byWorker: in that case attach no hover and keep things as they are.
  const workers = (cost.byWorker ?? []).filter(row => row != null && (row.credits ?? 0) > 0);

  const card = variant === 'panel' ? (
    <div className="cost-card">
      <div className="metric-card-kpis is-centered cost-kpis">
        {kpis.map((kpi, index) => (
          <div key={index} className="cost-kpi">
            <span className="cost-kpi-value">{kpi.value}</span>
            <span className="cost-kpi-label">{kpi.label}</span>
          </div>
        ))}
      </div>
    </div>
  ) : (
    <MetricCardShell
      title={t('cost.title')}
      icon={<AwStrokeIcon name="coin" />}
      color="var(--aw-warning)"
      bg="color-mix(in srgb, var(--aw-warning) 10%, var(--aw-panel))"
      kpis={kpis}
      trend={cost.creditsTrend ?? []}
      kpiLayout="center"
    />
  );

  if (workers.length === 0) return card;
  return (
    <Popover content={<CreditsBreakdown cost={cost} rows={workers} />} trigger="hover">
      <div>{card}</div>
    </Popover>
  );
}
