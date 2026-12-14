import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Tooltip } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { formatCredits } from '@/shared/lib/tokenFormat';
import type { CostComposition, CostCompositionSource } from '../realtime/api';
import FlashValue from '../realtime/FlashValue';

// Backend keys are stable enums used for localization and colors; unknown keys fall back to the display name returned by the server.
const SOURCE_LABEL_KEYS = {
  WORKITEM_EXECUTION: 'cost.source.dispatch',
  REQUIREMENT_CLARIFY: 'cost.source.clarification',
  CHIEF_OF_STAFF: 'cost.source.platformAssistant',
  IM: 'cost.source.im',
  OTHER_CONVERSATION: 'cost.source.otherConversation',
} as const;

const SOURCE_COLORS: Record<keyof typeof SOURCE_LABEL_KEYS, string> = {
  WORKITEM_EXECUTION: 'var(--aw-primary)',
  REQUIREMENT_CLARIFY: '#E8920C',
  CHIEF_OF_STAFF: '#4FA3E3',
  IM: '#8BD0A9',
  OTHER_CONVERSATION: '#AAB8C8',
};

function sourceLabel(t: TFunction<'insights'>, source: CostCompositionSource): string {
  const labelKey = SOURCE_LABEL_KEYS[source.key as keyof typeof SOURCE_LABEL_KEYS];
  return labelKey ? t(labelKey) : source.name;
}

function sourceColor(source: CostCompositionSource): string {
  return SOURCE_COLORS[source.key as keyof typeof SOURCE_COLORS] ?? 'var(--aw-muted)';
}

function formatShare(share: number): string {
  return `${(share * 100).toFixed(1)}%`;
}

export interface InsightsCostCompositionProps {
  composition: CostComposition | null;
  /** Text for the current filter range, e.g. "Last 30 days"; the chip always shows the currently selected dates. */
  rangeLabel: string;
  /** Show the locked scope when a specific agent is selected above. */
  locked: boolean;
}

/** Compact composition bar for the cost analysis panel: 100% stacked bar + legend, data always on the all-agents scope. */
export function InsightsCostComposition({ composition, rangeLabel, locked }: InsightsCostCompositionProps) {
  const { t } = useTranslation('insights');
  const sources = composition?.sources ?? [];
  const total = composition?.total ?? 0;
  const empty = sources.length === 0;
  const chip = (
    <span className={`cost-composition-chip${locked ? ' is-locked' : ''}`} data-testid="cost-composition-chip">
      {locked && <AwStrokeIcon name="lock" />}
      <span>{locked ? t('cost.compositionLockedChip') : t('cost.compositionAllChip', { range: rangeLabel })}</span>
    </span>
  );

  return (
    <section className="cost-composition" aria-label={t('cost.compositionAria')}>
      <div className="cost-composition-head">
        <h3>{t('cost.sourceChartTitle')}</h3>
        <Tooltip title={t('cost.compositionChipTooltip')}>{chip}</Tooltip>
        <span className="cost-composition-total">
          {t('cost.compositionTotal')} <b><FlashValue value={formatCredits(total)} /></b>
        </span>
      </div>
      {empty ? (
        <p className="cost-composition-empty">{t('cost.sourceChartEmpty')}</p>
      ) : (
        <>
          <div
            className="cost-composition-bar"
            data-testid="cost-composition-bar"
            role="img"
            aria-label={t('cost.compositionBarAria')}
          >
            {sources.map(source => (
              <i
                key={source.key}
                data-source={source.key}
                style={{ width: `${source.share * 100}%`, background: sourceColor(source) }}
                title={t('cost.sourceTooltip', {
                  name: sourceLabel(t, source),
                  amount: formatCredits(source.credits),
                  percent: formatShare(source.share),
                })}
              />
            ))}
          </div>
          <ul className="cost-composition-legend" aria-label={t('cost.sourceLegendAria')}>
            {sources.map(source => (
              <li key={source.key}>
                <i style={{ background: sourceColor(source) }} aria-hidden="true" />
                <span>{sourceLabel(t, source)}</span>
                <b><FlashValue value={formatCredits(source.credits)} /></b>
                <span className="cost-composition-share"><FlashValue value={formatShare(source.share)} /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export default InsightsCostComposition;
