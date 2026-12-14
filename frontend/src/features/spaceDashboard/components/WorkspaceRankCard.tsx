import { Card, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';

/** Maximum number of workspace rows shown on a rank card; the full tied list goes into the "and N more workspaces" tooltip. */
export const RANK_DISPLAY_LIMIT = 10;

export interface RankEntry {
  id: number;
  name: string;
  /** Value text already formatted per the metric basis. */
  value: string;
  /** Unformatted value driving the bar length; defaults to 0 when absent. */
  num?: number;
}

/**
 * Top/bottom workspace rank card: bar lengths scale proportionally to this card's maximum; all tied workspaces are returned by the backend,
 * the frontend only truncates the display; clicking a row drills down (switches workspace and jumps to that workspace's insights page).
 */
export function WorkspaceRankCard({ testId, title, entries, total, emptyText, hint, tooltip, tone = 'high', onSelect }: {
  testId: string;
  title: string;
  entries: RankEntry[];
  /** Total number of tied entries, possibly larger than entries.length. */
  total: number;
  emptyText: string;
  hint?: string;
  tooltip?: string;
  /** high=top card (primary-color bars), low=bottom card (neutral bars). */
  tone?: 'high' | 'low';
  onSelect: (workspaceId: number) => void;
}) {
  const { t } = useTranslation('spaceDashboard');
  const shown = entries.slice(0, RANK_DISPLAY_LIMIT);
  const remaining = Math.max(total - shown.length, 0);
  const allNames = entries.map((entry) => entry.name).join('、');
  const max = shown.reduce((acc, entry) => Math.max(acc, entry.num ?? 0), 0);
  const barWidth = (num: number) => (max > 0 && num > 0 ? `${Math.max((num / max) * 100, 4)}%` : '0%');

  return (
    <Card className={`space-dashboard-stat space-dashboard-rank space-dashboard-rank--${tone}`} data-testid={testId}
      styles={{ body: { padding: '14px 16px' } }}>
      <div className="space-dashboard-stat-label">
        <span>{title}</span>
        {tooltip != null && (
          <Tooltip title={tooltip}>
            <span role="img" aria-label={tooltip} className="space-dashboard-stat-info"><AwStrokeIcon name="info" size={12} /></span>
          </Tooltip>
        )}
      </div>
      <div className="space-dashboard-rank-list">
        {shown.length === 0 ? (
          <span className="space-dashboard-rank-empty">{emptyText}</span>
        ) : shown.map((entry) => (
          <Tooltip key={entry.id} title={t('rank.drilldownWithValue', { name: entry.name, value: entry.value })}>
            <button
              type="button"
              className="space-dashboard-rank-row"
              data-testid={`${testId}-item-${entry.id}`}
              onClick={() => onSelect(entry.id)}
            >
              <span className="space-dashboard-rank-name" title={entry.name}>{entry.name}</span>
              <span className="space-dashboard-rank-track" aria-hidden="true">
                <span className="space-dashboard-rank-fill" style={{ width: barWidth(entry.num ?? 0) }} />
              </span>
              <span className="space-dashboard-rank-value" title={entry.value}>{entry.value}</span>
            </button>
          </Tooltip>
        ))}
        {remaining > 0 && (
          <Tooltip title={t('rank.moreTooltip', { total, shown: shown.length, names: allNames })}>
            <span className="space-dashboard-rank-more" data-testid={`${testId}-more`}>
              {t('rank.more', { total })}
            </span>
          </Tooltip>
        )}
      </div>
      {hint != null && <div className="space-dashboard-stat-hint">{hint}</div>}
    </Card>
  );
}
