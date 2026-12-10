import { useTranslation } from 'react-i18next';
import { DeliveryAnalysis } from './delivery/DeliveryAnalysis';
import { PageHead } from '@/shared/ui/PageHead';
import { useEffect, useMemo } from 'react';
import { Navigate } from 'react-router-dom';
import { Result, Segmented, Select, Spin, Tabs } from 'antd';
import { useInsightAudit, useInsightMetrics, useInsightWorkers } from './hooks';
import { buildInsightModel } from './insightModel';
import { MetricCards } from './components/MetricCards';
import { SummaryCards } from './components/SummaryCards';
import { KeyInsights } from './components/KeyInsights';
import { SdlcLinkIssues } from './components/SdlcLinkIssues';
import { Recommendations } from './components/Recommendations';
import { MemberDeliveryTab } from './components/MemberDeliveryTab';
import { ParticipationTab } from './components/ParticipationTab';
import { StageDurationTab } from './components/StageDurationTab';
import RealtimeDashboard from './realtime/RealtimeDashboard';
import type { TimeRange } from './types';
import './InsightsPage.css';
import { useInsightPreference } from './useInsightPreference';
import { buildAuditLogRedirect } from '@/features/audit/redirect';

// Tab ids are technical values; declaring them at module scope keeps check:i18n from treating them as hardcoded UI copy inside JSX.
const LEGACY_DELIVERY_TAB_ID = 'delivery';
const ANALYSIS_TAB_ID = 'deliveryAnalysis';
const STAGES_TAB_ID = 'stages';

export function InsightsPage() {
  const { t } = useTranslation('insights');
  const { t: dt } = useTranslation('deliveryInsights');
  const [tab, setTab] = useInsightPreference<'deliveryAnalysis' | 'realtime' | 'metrics' | 'audit' | 'participation' | 'members' | 'delivery' | 'stages'>('tab', ANALYSIS_TAB_ID, v => typeof v === 'string' && [ANALYSIS_TAB_ID, 'realtime', 'audit', 'participation', 'members', LEGACY_DELIVERY_TAB_ID, STAGES_TAB_ID].includes(v));
  // The requirement delivery tab is offline: legacy preferences render as work item delivery, and the preference is corrected to members once.
  const effectiveTab = tab === LEGACY_DELIVERY_TAB_ID ? 'members' : tab;
  useEffect(() => {
    if (tab === LEGACY_DELIVERY_TAB_ID) setTab('members');
  }, [tab, setTab]);
  const [riskFilter] = useInsightPreference('audit.risk', '', v => typeof v === 'string' && ['', 'high', 'medium', 'low'].includes(v));
  const [workerId, setWorkerId] = useInsightPreference<number | undefined>('audit.worker', undefined, v => typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
  const [timeRange, setTimeRange] = useInsightPreference<TimeRange>('audit.range', '30d', v => typeof v === 'string' && ['7d', '30d', '90d'].includes(v));

  const metricsQuery = useInsightMetrics(workerId, timeRange, effectiveTab === 'metrics');
  const workersQuery = useInsightWorkers(effectiveTab === 'metrics');
  const metrics = metricsQuery.data;
  const workers = workersQuery.data || [];
  const selectedWorkerName = workers.find((item) => item.id === workerId)?.name || '';
  const auditSummaryQuery = useInsightAudit(1, 50, '', workerId, selectedWorkerName, timeRange, effectiveTab === 'metrics');

  const model = useMemo(
    () => metrics ? buildInsightModel(metrics, auditSummaryQuery.data?.items || [], { workerLabel: selectedWorkerName, timeRange }) : null,
    [auditSummaryQuery.data?.items, metrics, selectedWorkerName, timeRange, t],
  );

  const metricsLoading =
    metricsQuery.isLoading || workersQuery.isLoading || auditSummaryQuery.isLoading;
  const metricsUnavailable = metricsQuery.isError || !metrics || !model;

  const auditFilters = (
    <div className="insight-filter-group">
      <span style={{ fontSize: 12, color: 'var(--aw-muted)' }}>{t('analytics.agent')}</span>
      <Select
        aria-label={t('analytics.agent')}
        placeholder={t('analytics.allAgents')}
        allowClear
        value={workerId}
        onChange={(value) => setWorkerId(value)}
        options={workers.map((worker) => ({ value: worker.id, label: worker.name, title: worker.name }))}
        style={{ width: 220 }}
        optionLabelProp="label"
      />
      <span style={{ fontSize: 12, color: 'var(--aw-muted)' }}>{t('analytics.date')}</span>
      <Segmented
        options={(['7d', '30d', '90d'] as const).map(value => ({ value, label: t('participation.lastDays', { count: Number(value.slice(0, -1)) }) }))}
        value={timeRange}
        onChange={(v) => setTimeRange(v as TimeRange)}
      />
    </div>
  );

  const analysisTabLabel = dt('tab');
  const tabOptions = [
    { label: analysisTabLabel, value: ANALYSIS_TAB_ID },
    { label: t('analytics.realtime'), value: 'realtime' },
    { label: t('analytics.participation'), value: 'participation' },
    { label: t('analytics.members'), value: 'members' },
    { label: t('stages.title'), value: STAGES_TAB_ID },
  ];

  // The execution audit tab is offline; legacy entries with an audit preference redirect to the audit log page with equivalent filters.
  if (tab === 'audit') {
    return <Navigate replace to={buildAuditLogRedirect({ workerId, timeRange, riskLevel: riskFilter })} />;
  }

  return (
    <div className="insights-page">
      {/* Header and body share one white card (full-width divider below the tabs), matching the frame structure of prototype 07. */}
      <section className="insights-shell">
        <div className="insights-head">
          <PageHead title={t('analytics.title')} description={t('analytics.description')} />
          {/* Tabs carry no children: each tab's content still mounts/unmounts conditionally, and the realtime dashboard stops polling as soon as you switch away. */}
          <Tabs
            className="insights-tabs"
            activeKey={effectiveTab}
            onChange={(key) => { setTab(key as typeof tab); }}
            items={tabOptions.map((option) => ({ key: option.value, label: option.label }))}
          />
        </div>

        <div className="insights-body">
        {effectiveTab === 'metrics' && <div className="insights-filter-row">{auditFilters}</div>}

        {effectiveTab === ANALYSIS_TAB_ID && <DeliveryAnalysis />}

        {/* Realtime Tab */}
        {effectiveTab === 'realtime' && <RealtimeDashboard />}

        {/* Participation Tab */}
        {effectiveTab === 'participation' && <ParticipationTab />}
        {effectiveTab === 'members' && <MemberDeliveryTab />}
        {effectiveTab === STAGES_TAB_ID && <StageDurationTab />}

        {/* Metrics Tab */}
        {effectiveTab === 'metrics' &&
          (metricsLoading ? (
            <div style={{ textAlign: 'center', padding: 60 }}>
              <Spin aria-label={t('analytics.loading')} />
            </div>
          ) : metricsUnavailable ? (
            <Result status="warning" title={t('analytics.unavailable')} subTitle={t('analytics.retryHint')} />
          ) : (
            <>
              {tab === 'metrics' && (
                <>
                  <MetricCards metrics={model.adjustedMetrics} />
                  <SummaryCards cards={model.summaryCards} dateLabel={model.scope.dateLabel} />
                  <div style={{ display: 'grid', gridTemplateColumns: '1.1fr 1fr', gap: 14, marginBottom: 18 }}>
                    <KeyInsights cards={model.insightCards} workerLabel={model.scope.workerLabel} />
                    <SdlcLinkIssues findings={model.workerFindings} />
                  </div>
                  <Recommendations items={model.recommendations} />
                </>
              )}
            </>
          ))}
        </div>
      </section>
    </div>
  );
}
