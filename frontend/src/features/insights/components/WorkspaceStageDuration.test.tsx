import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { server } from '@/test/mocks/server';
import { i18n } from '@/shared/i18n';
import { useAuthStore } from '@/shared/auth/store';
import { StageDurationTab } from './StageDurationTab';
import type { StageDurationPlan, StageDurationReport } from '../types';

const ok = (data: unknown) => ({ success: true, code: '0', message: '', data });
const report: StageDurationReport = {
  startDate: '2026-01-01', endDate: '2026-01-07', timezone: 'Asia/Shanghai', calculatedAt: '2026-01-07T08:00:00Z',
  executionCount: 4, workitemCount: 2, measuredExecutionCount: 3, stageExecutionCount: 3, noStageExecutionCount: 1, notApplicableExecutionCount: 0, missingDurationCount: 1, totalDurationMs: 60_000,
  stages: [{ key: '5:id:10', agentId: null, agentName: null, agentVersionId: null, agentVersionNo: null, currentAgentVersion: null, sdlcId: 5, sdlcName: 'User workflow', stepId: 10, stepOrder: 1, name: 'Development and self-check',
    sampleCount: 4, completedCount: 2, activeCount: 1, incompleteCount: 1, reusedCount: 0, skippedCount: 0,
    missingDurationCount: 1, totalDurationMs: 60_000, averageDurationMs: 10_000, medianDurationMs: 10_000, p90DurationMs: 20_000,
    slowest: [{ dispatchId: 20, agentId: 7, agentVersionId: null, agentVersionNo: null, currentAgentVersion: false, workitemId: 100, title: 'User-authored requirement', agentName: 'User agent', createdAt: '2026-01-01T00:00:00Z', status: 'active', durationMs: 30_000 }] }],
};
const plan = (overrides: Partial<StageDurationPlan> = {}): StageDurationPlan => ({
  snapshot: { maxDispatchId: 501, calculatedAt: '2026-01-07T08:00:00Z' },
  mode: 'sharded', executionCount: 9, workitemCount: 4, notApplicableExecutionCount: 1,
  recoverableSnapshotCount: 0, firstExecutionDate: '2026-01-01', lastExecutionDate: '2026-01-07',
  shards: [
    { sdlcId: 5, sdlcName: 'Workflow A', executionCount: 5, oversized: false },
    { sdlcId: 6, sdlcName: 'Workflow B', executionCount: 4, oversized: false },
  ], ...overrides });

const shardReport = (flow: number, totalDurationMs: number): StageDurationReport => ({ ...report,
  executionCount: 5, stageExecutionCount: 5, measuredExecutionCount: 5, totalDurationMs,
  stages: [{ ...report.stages[0], key: `${flow}:id:10`, sdlcId: flow, sdlcName: `Workflow ${flow}`,
    name: `Workflow ${flow} stage`, totalDurationMs }] });

function renderTab() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><StageDurationTab /></QueryClientProvider>);
}

beforeEach(() => {
  localStorage.clear();
  server.use(
    http.get('/api/squads', () => HttpResponse.json(ok({ list: [{ id: 7, name: 'Development squad' }], total: 1 }))),
    http.get('/api/sdlcs/page', () => HttpResponse.json(ok({ list: [{ id: '9007199254740993', name: 'User workflow' }], total: 1 }))),
    http.get('/api/insights/stage-duration', () => HttpResponse.json(ok(report))),
  );
});
afterEach(async () => { await act(async () => { await i18n.changeLanguage('zh-CN'); }); });

describe('Workspace stage duration', () => {
  it('shows measured coverage and completed statistics with an accessible execution drilldown', async () => {
    const user = userEvent.setup();
    renderTab();
    expect(await screen.findByText('Development and self-check')).toBeInTheDocument();
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.getByText('Completed 2 · Running 1 · Incomplete 1')).toBeInTheDocument();
    expect(screen.queryByText(/OKR|goal attainment|24 hours/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show execution records for Development and self-check' }));
    expect(screen.getByRole('link', { name: '#100 User-authored requirement' })).toHaveAttribute('href', '/workitems/100');
    expect(screen.getByText('#20')).toBeInTheDocument();
    expect(screen.getByText('Running', { selector: '.ant-tag' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide execution records for Development and self-check' })).toHaveAttribute('aria-expanded', 'true');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getAllByText('Completed average').length).toBeGreaterThan(0);
    expect(screen.getByText('Running', { selector: '.ant-tag' })).toBeInTheDocument();
    expect(screen.getByText('Development and self-check')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '#100 User-authored requirement' })).toBeInTheDocument();
  });

  it('sends squad and workflow filters and scopes saved preferences to each workspace', async () => {
    const requests: URLSearchParams[] = [];
    server.use(http.get('/api/insights/stage-duration', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json(ok(report));
    }));
    const user = userEvent.setup(); renderTab();
    await screen.findByText('Development and self-check');
    expect(screen.getByRole('radio', { name: 'Workspace overview' })).toBeChecked();
    expect(screen.queryByRole('combobox', { name: 'Digital worker' })).not.toBeInTheDocument();
    expect(requests.at(-1)?.has('agent_id')).toBe(false);
    expect(requests.at(-1)?.get('exclude_canceled_workitems')).toBe('false');
    await user.click(screen.getByRole('checkbox', { name: 'Exclude currently canceled work items' }));
    await waitFor(() => expect(requests.at(-1)?.get('exclude_canceled_workitems')).toBe('true'));
    await user.click(screen.getByRole('combobox', { name: 'Squad' }));
    await user.click(within(document.querySelector('.ant-select-dropdown') as HTMLElement).getByText('Development squad'));
    await user.click(screen.getByRole('combobox', { name: 'Workflow' }));
    const options = await screen.findAllByText('User workflow');
    await user.click(options.find(el => el.classList.contains('ant-select-item-option-content'))!);
    await waitFor(() => {
      expect(requests.at(-1)?.get('squad_id')).toBe('7');
      expect(requests.at(-1)?.get('sdlc_id')).toBe('9007199254740993');
    });
    await act(async () => { useAuthStore.setState({ currentWorkspace: { id: 900, name: 'Another workspace' } as never }); });
    await waitFor(() => {
      expect(requests.at(-1)?.has('squad_id')).toBe(false);
      expect(requests.at(-1)?.has('sdlc_id')).toBe(false);
    });
  });

  it('shows an empty state and unavailable values instead of zeroes after a failed refresh', async () => {
    const user = userEvent.setup(); renderTab();
    await screen.findByText('Development and self-check');
    server.use(http.get('/api/insights/stage-duration', () => HttpResponse.json({ success: false, code: '10001', message: 'Narrow the date range' })));
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Could not load stage durations')).toBeInTheDocument();
    expect(screen.getByText('Narrow the date range')).toBeInTheDocument();
    expect(screen.queryByText('Development and self-check')).not.toBeInTheDocument();
    server.use(http.get('/api/insights/stage-duration', () => HttpResponse.json(ok({ ...report, executionCount: 0, workitemCount: 0, measuredExecutionCount: 0, totalDurationMs: 0, missingDurationCount: 0, stages: [] }))));
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No stage records in this range. Adjust the dates or filters.')).toBeInTheDocument();
  });

  it('takes overview counts from the plan and appends every workflow shard', async () => {
    server.use(
      http.get('/api/insights/stage-duration/plan', () => HttpResponse.json(ok(plan({ shards: [
        { sdlcId: 5, sdlcName: 'Workflow A', executionCount: 5, oversized: true },
        { sdlcId: 6, sdlcName: 'Workflow B', executionCount: 4, oversized: false },
      ] })))),
      http.get('/api/insights/stage-duration', ({ request }) => {
        const flow = new URL(request.url).searchParams.get('sdlc_id');
        expect(new URL(request.url).searchParams.get('max_dispatch_id')).toBe('501');
        return HttpResponse.json(ok(shardReport(Number(flow), flow === '5' ? 40_000 : 60_000)));
      }));
    renderTab();
    expect(await screen.findByText('Workflow 5 stage')).toBeInTheDocument();
    expect(await screen.findByText('Workflow 6 stage')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Loaded/)).not.toBeInTheDocument());
    expect(screen.getByText('This flow has many runs and may load slowly')).toBeInTheDocument();
    expect(within(screen.getByText('Executions').closest('.participation-stat') as HTMLElement).getByText('9')).toBeInTheDocument();
    expect(within(screen.getByText('Workitems').closest('.participation-stat') as HTMLElement).getByText('4')).toBeInTheDocument();
    expect(screen.getByText('1.7 min')).toBeInTheDocument();
  });

  it('renders the empty state without requesting shards when the overview window has no executions', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/insights/stage-duration/plan', () => HttpResponse.json(ok(plan({ mode: 'single', executionCount: 0, workitemCount: 0, shards: [] })))),
      http.get('/api/insights/stage-duration', ({ request }) => { requests.push(new URL(request.url).search); return HttpResponse.json(ok(report)); }));
    renderTab();
    expect(await screen.findByText('No stage records in this range. Adjust the dates or filters.')).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it('keeps a single request when the overview reports one workflow', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/insights/stage-duration/plan', () => HttpResponse.json(ok(plan({ mode: 'single', shards: [plan().shards[0]] })))),
      http.get('/api/insights/stage-duration', ({ request }) => { requests.push(new URL(request.url).search); return HttpResponse.json(ok(report)); }));
    renderTab();
    expect(await screen.findByText('Development and self-check')).toBeInTheDocument();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('max_dispatch_id=501');
    expect(requests[0]).not.toContain('sdlc_id');
  });

  it('keeps loaded workflows visible when another flow fails and retries only that flow', async () => {
    let attempts = 0;
    server.use(
      http.get('/api/insights/stage-duration/plan', () => HttpResponse.json(ok(plan()))),
      http.get('/api/insights/stage-duration', ({ request }) => {
        const flow = new URL(request.url).searchParams.get('sdlc_id');
        if (flow === '6') {
          attempts += 1;
          if (attempts === 1) return HttpResponse.json({ success: false, code: '500', message: 'Workflow B failed' }, { status: 500 });
          return HttpResponse.json(ok(shardReport(6, 60_000)));
        }
        return HttpResponse.json(ok(shardReport(5, 40_000)));
      }));
    const user = userEvent.setup(); renderTab();
    expect(await screen.findByText('Workflow 5 stage')).toBeInTheDocument();
    expect(await screen.findByText('Flow Workflow B failed to load')).toBeInTheDocument();
    expect(screen.getByText('Loaded 1/2 flows')).toBeInTheDocument();
    expect(screen.getByText('Some flows failed to load')).toBeInTheDocument();
    expect(screen.queryByText('Could not load stage durations')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry flow' }));
    expect(await screen.findByText('Workflow 6 stage')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Loaded 1/2 flows')).not.toBeInTheDocument());
    expect(screen.queryByText('Flow Workflow B failed to load')).not.toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('keeps only the failure alerts instead of an empty-range message when every flow fails', async () => {
    server.use(
      http.get('/api/insights/stage-duration/plan', () => HttpResponse.json(ok(plan()))),
      http.get('/api/insights/stage-duration', () => HttpResponse.json({ success: false, code: '500', message: 'All workflows failed' }, { status: 500 })));
    renderTab();
    expect(await screen.findByText('Flow Workflow A failed to load')).toBeInTheDocument();
    expect(screen.getByText('Flow Workflow B failed to load')).toBeInTheDocument();
    expect(screen.getByText('Some flows failed to load')).toBeInTheDocument();
    expect(screen.getByText('Loaded 0/2 flows')).toBeInTheDocument();
    expect(screen.queryByText('No stage records in this range. Adjust the dates or filters.')).not.toBeInTheDocument();
    expect(screen.queryByText('Could not load stage durations')).not.toBeInTheDocument();
  });

  it('keeps at most three shard requests in flight', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const requested = new Set<string>();
    server.use(
      http.get('/api/insights/stage-duration/plan', () => HttpResponse.json(ok(plan({ executionCount: 8,
        shards: [5, 6, 7, 8].map(id => ({ sdlcId: id, sdlcName: `Workflow ${id}`, executionCount: 2, oversized: false })) })))),
      http.get('/api/insights/stage-duration', async ({ request }) => {
        const flow = new URL(request.url).searchParams.get('sdlc_id')!;
        requested.add(flow);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await delay(20);
        inFlight -= 1;
        return HttpResponse.json(ok(shardReport(Number(flow), 10_000)));
      }));
    renderTab();
    await waitFor(() => expect(requested.size).toBe(4), { timeout: 3000 });
    expect(maxInFlight).toBeLessThanOrEqual(3);
  });
});
