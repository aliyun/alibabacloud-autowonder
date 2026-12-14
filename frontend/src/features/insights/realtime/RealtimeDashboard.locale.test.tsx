import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { i18n } from '@/shared/i18n';
import RealtimeDashboard from './RealtimeDashboard';
import KpiRow from './KpiRow';
import OverviewPanel from './OverviewPanel';
import PipelineHealthPanel from './PipelineHealthPanel';
import SquadLines from './SquadLines';
import type { OverviewData, PipelineHealth, PipelineRange, RealtimeDashboard as DashboardData } from './api';

const overview: OverviewData = {
  kpi: { todayCreatedWorkitems: 3, runningWorkitems: 2, todayCompletedTasks: 12, weekCompletedTasks: 57 },
  inventory: { byLifecycle: { init: 1, inProgress: 2, done: 3, canceled: 4 }, byType: { req: 1, task: 2, bug: 3 } },
  generatedAt: '2026-09-25T12:30:00Z',
};

function pipeline(range: PipelineRange): PipelineHealth {
  return {
    range,
    successRate: 80,
    successSub: { succeeded: 8, total: 10 },
    failedOrTimeout: 1,
    rework: { rate: 25, reworkedWorkitems: 2, executedWorkitems: 8, retryCount: 2 },
    avgWorkitemDurationMinutes: 90,
    generatedAt: '2026-09-25T12:30:00Z',
  };
}

const data: DashboardData = {
  kpi: { runningDispatches: 2, todayCompletedTasks: 12, weekCompletedTasks: 57, avgTaskDurationMinutes: 90, inProgressWorkitems: 9, queuedDispatches: 3, activeSquads: 2, onlineAgents: 6, avgLoad: 0.67 },
  inventory: { byLifecycle: { init: 1, inProgress: 2, done: 3, canceled: 4 }, byType: { req: 1, task: 2, bug: 3 } },
  health: { successRate: 80, failedOrTimeout: 1, retries: 2, avgDurationMinutes: 90 },
  squads: [{ squadId: 1, name: '<b>Delivery squad</b>', members: 4, online: 3, busy: 1, runningTasks: 2, inProgressWorkitems: 3, load: 0.5 }],
  workstations: [], runningFeed: [], recentFeed: [], generatedAt: '2026-09-25T12:30:00Z',
};
const ok = (value: unknown) => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: value });

const ALL_AGENT_COMPOSITION_TOTAL = 110;

function isCostRequest(url: URL) {
  return url.searchParams.has('range') || url.searchParams.has('agentId');
}

// The cost panel and the realtime snapshot share /api/dashboard/realtime: requests with range/agentId return only the cost block.
function costRealtimePayload(range: number, agentId: string) {
  const total = agentId === 'all' ? ALL_AGENT_COMPOSITION_TOTAL : 82.61;
  return {
    kpi: { cost: { range, agentId, total, perTask: 12.5, perDay: 2.75 } },
    costComposition: {
      range,
      scope: 'ALL_AGENTS',
      total: ALL_AGENT_COMPOSITION_TOTAL,
      sources: [{ key: 'WORKITEM_EXECUTION', name: 'Task execution', credits: ALL_AGENT_COMPOSITION_TOTAL, share: 1 }],
    },
  };
}

function stubDashboard() {
  const counts = { overview: 0, realtime: 0, pipeline: 0, cost: 0, workers: 0, running: 0 };
  const costRequests: string[] = [];
  const pipelineRequests: string[] = [];
  server.use(
    http.get('/api/dashboard/overview', () => { counts.overview += 1; return ok(overview); }),
    http.get('/api/dashboard/pipeline-health', ({ request }) => {
      counts.pipeline += 1;
      pipelineRequests.push(new URL(request.url).search);
      const range = (new URL(request.url).searchParams.get('range') ?? 'today') as PipelineRange;
      return ok(pipeline(range));
    }),
    http.get('/api/dashboard/realtime', ({ request }) => {
      const url = new URL(request.url);
      if (isCostRequest(url)) {
        counts.cost += 1;
        costRequests.push(url.search);
        const range = Number(url.searchParams.get('range') ?? '7');
        return ok(costRealtimePayload(range, url.searchParams.get('agentId') ?? 'all'));
      }
      counts.realtime += 1;
      return ok(data);
    }),
    http.get('/api/dashboard/running', () => {
      counts.running += 1;
      return ok([
        { workitemId: 7, title: '<strong>Work item</strong>', agentName: '<em>Agent</em>', stepName: null, runningMinutes: 1, runningDispatchCount: 1 },
        { workitemId: 8, title: 'Original work item', agentName: '<em>Agent</em>', stepName: 'Code', runningMinutes: 2, runningDispatchCount: 2 },
      ]);
    }),
    http.get('/api/insights/workers', () => { counts.workers += 1; return ok([{ id: 12, name: '<em>Agent</em>' }]); }),
  );
  return { counts, costRequests, pipelineRequests };
}

function routed(element: React.ReactNode, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const router = createMemoryRouter([{ path: '/insights', element }], { initialEntries: ['/insights'] });
  return render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
}

function costRegion() {
  return within(screen.getByRole('region', { name: 'Cost analysis' }));
}

function overviewRegion() {
  return within(screen.getByRole('region', { name: 'Work item overview' }));
}

function pipelineRegion() {
  return within(screen.getByRole('region', { name: 'Pipeline health' }));
}

beforeEach(async () => { localStorage.clear(); await i18n.changeLanguage('zh-CN'); });
afterEach(async () => { cleanup(); await i18n.changeLanguage('zh-CN'); });

it('keeps the snapshot, pipeline panel and open KPI modal intact across a language switch', async () => {
  const { counts, costRequests } = stubDashboard();
  const user = userEvent.setup();
  const { container } = routed(<RealtimeDashboard />);

  await screen.findByRole('region', { name: 'Work item overview' });
  const costSection = screen.getByRole('region', { name: 'Cost analysis' });
  expect(screen.getByRole('region', { name: 'Pipeline health' })).toBeInTheDocument();
  expect(screen.getByRole('status', { name: 'Auto-refresh' })).toHaveTextContent('30s');
  expect(screen.getByText('Fixed 30-second auto-refresh, no refresh interval selector')).toBeInTheDocument();
  expect(screen.getByText('Independent scopes · Overview = realtime snapshot / Pipeline health = time-range aggregate')).toBeInTheDocument();
  expect(screen.getByText('Independent scopes · filters do not interact')).toBeInTheDocument();
  // v3: no more "Scope: ..." note under the cost panel head; the scope is expressed by the source composition chip instead
  expect(within(costSection).queryByText('Scope: ')).not.toBeInTheDocument();
  expect(screen.queryByText('Selected agent × date range')).not.toBeInTheDocument();
  expect(await screen.findByTestId('cost-composition-bar')).toBeInTheDocument();
  expect(screen.getByTestId('cost-composition-chip')).toHaveTextContent('All agents · Last 7 days');
  expect(costRegion().getByRole('list', { name: 'Credits source legend' })).toHaveTextContent('Task execution');
  expect(screen.getByText('Unaffected by the realtime snapshot above')).toBeInTheDocument();
  expect(screen.queryByText('10s')).not.toBeInTheDocument();
  expect(screen.queryByText('Close')).not.toBeInTheDocument();

  await user.click(costRegion().getByRole('combobox', { name: 'Cost Agent' }));
  const options = await screen.findAllByText('<em>Agent</em>');
  await user.click(options[options.length - 1]);
  await user.click(costRegion().getByText('Last 30 days'));
  await waitFor(() => expect(costRequests.at(-1)).toBe('?range=30&agentId=12'));
  expect(screen.getByTestId('cost-composition-chip')).toHaveTextContent('All agents scope · unaffected by the agent filter above');

  await user.click(screen.getByText('Running'));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('1 minutes')).toBeInTheDocument();
  expect(within(dialog).getByText(/2 running ·/)).toBeInTheDocument();
  const selector = screen.getByRole('combobox', { name: 'Cost Agent' });
  const requestCount = costRequests.length;

  await act(async () => { await i18n.changeLanguage('en-US'); });

  expect(screen.getByRole('button', { name: /Running 2/ })).toBeInTheDocument();
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(within(dialog).getByText('1 minute')).toBeInTheDocument();
  expect(within(dialog).getByText('2 minutes')).toBeInTheDocument();
  expect(within(dialog).getByText(/2 running ·/)).toBeInTheDocument();
  expect(within(dialog).getByText('#7 <strong>Work item</strong>')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Cost Agent' })).toBe(selector);
  expect(within(selector.closest('.ant-select') as HTMLElement).getByText('<em>Agent</em>')).toBeInTheDocument();
  expect(within(costSection).getByRole('radio', { name: 'Last 30 days' })).toBeChecked();
  expect(screen.getByText('Total Credits')).toBeInTheDocument();
  expect(screen.getByText('82.61')).toBeInTheDocument();
  expect(screen.getByText('Credits by source')).toBeInTheDocument();
  expect(screen.getByText('Task execution')).toBeInTheDocument();
  expect(screen.getByTestId('cost-composition-chip')).toHaveTextContent('All agents scope · unaffected by the agent filter above');
  expect(screen.getByText('<b>Delivery squad</b>')).toBeInTheDocument();
  expect(screen.getByText('Work item overview')).toBeInTheDocument();
  expect(screen.getByText('Work item categories')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Work item status share stack' })).toBeInTheDocument();
  expect(screen.getByText('Pipeline health')).toBeInTheDocument();
  expect(screen.getByText('Success rate')).toBeInTheDocument();
  // The value and unit live in two nodes (enlarged number, small unit text), so assert on the whole card text
  expect(screen.getByText('Average duration').closest('.insight-pl-card')).toHaveTextContent('1h 30m');
  const timestamp = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(overview.generatedAt));
  expect(screen.getByText(/Updated at/, { selector: '.insight-stamp' })).toHaveTextContent(`Updated at ${timestamp}`);
  expect(container.querySelector('em, strong strong')).toBeNull();
  expect(counts).toEqual({ overview: 1, realtime: 1, pipeline: 1, cost: 3, workers: 1, running: 1 });
  expect(costRequests).toHaveLength(requestCount);
  expect(localStorage.getItem('aw:insights:v1:anonymous:none:realtime.cost.worker')).toBe('12');
  expect(localStorage.getItem('aw:insights:v1:anonymous:none:realtime.cost.range')).toBe('"30d"');
  expect(localStorage.getItem('aw:insights:v1:anonymous:none:realtime.interval')).toBeNull();

  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(within(dialog).getByText('1 minutes')).toBeInTheDocument();
  expect(screen.getByText('Total Credits')).toBeInTheDocument();
  expect(screen.getByText('Work item overview')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Running 2/ })).toBeInTheDocument();
});

it('keeps the overview refresh, pipeline range and cost filters independent', async () => {
  const { counts, costRequests, pipelineRequests } = stubDashboard();
  const user = userEvent.setup();
  routed(<RealtimeDashboard />);

  await screen.findByRole('region', { name: 'Work item overview' });
  expect(await screen.findByText('80.0%')).toBeInTheDocument();
  expect(counts).toEqual({ overview: 1, realtime: 1, pipeline: 1, cost: 1, workers: 1, running: 0 });

  await user.click(overviewRegion().getByRole('button', { name: /Refresh/ }));
  await waitFor(() => expect(counts.overview).toBe(2));
  expect(counts.realtime).toBe(1);
  expect(counts.pipeline).toBe(1);
  expect(counts.cost).toBe(1);

  await user.click(pipelineRegion().getByText('Last 7 days'));
  await waitFor(() => expect(pipelineRequests.at(-1)).toBe('?range=7d'));
  expect(counts.overview).toBe(2);
  expect(counts.realtime).toBe(1);
  expect(counts.cost).toBe(1);
  const beforeCostFilter = { ...counts };

  await user.click(costRegion().getByRole('combobox', { name: 'Cost Agent' }));
  const options = await screen.findAllByText('<em>Agent</em>');
  await user.click(options[options.length - 1]);
  await waitFor(() => expect(counts.cost).toBe(2));
  expect(costRequests.at(-1)).toBe('?range=7&agentId=12');
  expect(counts.overview).toBe(beforeCostFilter.overview);
  expect(counts.realtime).toBe(beforeCostFilter.realtime);
  expect(counts.pipeline).toBe(beforeCostFilter.pipeline);
});

it('restores the all-agent cost scope from the chip without refetching the snapshot', async () => {
  const { counts, costRequests } = stubDashboard();
  const user = userEvent.setup();
  routed(<RealtimeDashboard />);
  await screen.findByRole('region', { name: 'Work item overview' });

  await user.click(costRegion().getByRole('combobox', { name: 'Cost Agent' }));
  const options = await screen.findAllByRole('option');
  expect(options[0]).toHaveAttribute('aria-label', 'All Agents');
  const workerOptions = await screen.findAllByText('<em>Agent</em>');
  await user.click(workerOptions[workerOptions.length - 1]);
  await waitFor(() => expect(costRequests.at(-1)).toContain('agentId=12'));
  expect(screen.getByTestId('cost-composition-chip')).toHaveTextContent('All agents scope · unaffected by the agent filter above');

  const snapshotBefore = { ...counts };
  const costCountBefore = costRequests.length;
  await user.click(screen.getByRole('button', { name: 'Clear agent filter' }));
  expect(screen.getByTestId('cost-composition-chip')).toHaveTextContent('All agents · Last 7 days');
  expect(localStorage.getItem('aw:insights:v1:anonymous:none:realtime.cost.worker')).toBe('null');
  // The all-agents result is still within the 5-minute staleTime cache, so reverting does not re-request the cost API.
  expect(costRequests).toHaveLength(costCountBefore);
  expect(counts).toEqual(snapshotBefore);
});

it('updates the cached panels and accessible charts without resetting keyboard focus', async () => {
  stubDashboard();
  const clicks: string[] = [];
  routed(<><KpiRow kpi={overview.kpi} onKpiClick={(key) => clicks.push(key)} /><OverviewPanel /><PipelineHealthPanel /><SquadLines squads={data.squads} /></>);
  await screen.findByText('80.0%');

  const running = screen.getByRole('button', { name: /Running 2/ });
  running.focus();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByRole('button', { name: /Running 2/ })).toBe(running);
  expect(running).toHaveFocus();
  await userEvent.keyboard('{Enter} ');
  expect(clicks).toEqual(['runningWorkitems', 'runningWorkitems']);

  expect(screen.getByText('Work item overview')).toBeInTheDocument();
  expect(screen.getByText('Work item categories')).toBeInTheDocument();
  expect(screen.getByText('Work item status')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Work item status share stack' })).toBeInTheDocument();
  expect(screen.getByText('Canceled')).toBeInTheDocument();
  expect(screen.getByText('Requirements')).toBeInTheDocument();
  expect(screen.getByText('Pipeline health')).toBeInTheDocument();
  expect(screen.getByText('Success rate')).toBeInTheDocument();
  expect(screen.getByText('Average duration').closest('.insight-pl-card')).toHaveTextContent('1h 30m');
  expect(screen.getByRole('img', { name: 'Busy members 1 / 4' }).firstElementChild).toHaveStyle({ width: '25%' });
  expect(screen.getByText('<b>Delivery squad</b>')).toBeInTheDocument();
  expect(screen.getByText('Squad production lines')).toBeInTheDocument();
});

it('renders an in-flight overview failure in the current language and preserves the last snapshot', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let overviewCalls = 0;
  server.use(
    http.get('/api/dashboard/overview', async () => {
      overviewCalls += 1;
      if (overviewCalls > 1) {
        await pending;
        return HttpResponse.json({ success: false, code: '50000', message: 'Raw backend error', data: null, traceId: null }, { status: 500 });
      }
      return ok(overview);
    }),
    http.get('/api/dashboard/pipeline-health', () => ok(pipeline('today'))),
    http.get('/api/dashboard/realtime', ({ request }) => {
      const url = new URL(request.url);
      return ok(isCostRequest(url)
        ? costRealtimePayload(Number(url.searchParams.get('range') ?? '30'), url.searchParams.get('agentId') ?? 'all')
        : data);
    }),
    http.get('/api/insights/workers', () => ok([])),
  );
  const user = userEvent.setup();
  routed(<RealtimeDashboard />);
  await screen.findByText('Running');

  await user.click(overviewRegion().getByRole('button', { name: /Refresh/ }));
  expect(await screen.findByText('Updating…')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Updating…')).toBeInTheDocument();

  await act(async () => { release(); });

  expect(await screen.findByText('Failed to load overview data')).toBeInTheDocument();
  expect(screen.getByText('Raw backend error')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Running 2/ })).toBeInTheDocument();
});

it('renders the realtime failure alert without blocks or an empty state and retries only the realtime query', async () => {
  let failRealtime = true;
  const counts = { overview: 0, pipeline: 0, realtime: 0, workers: 0, cost: 0 };
  server.use(
    http.get('/api/dashboard/overview', () => { counts.overview += 1; return ok(overview); }),
    http.get('/api/dashboard/pipeline-health', () => { counts.pipeline += 1; return ok(pipeline('today')); }),
    http.get('/api/dashboard/realtime', ({ request }) => {
      const url = new URL(request.url);
      if (isCostRequest(url)) {
        counts.cost += 1;
        return ok(costRealtimePayload(Number(url.searchParams.get('range') ?? '30'), url.searchParams.get('agentId') ?? 'all'));
      }
      counts.realtime += 1;
      if (failRealtime) {
        return HttpResponse.json({ success: false, code: '50000', message: 'Realtime dashboard backend error', data: null, traceId: null }, { status: 500 });
      }
      return ok(data);
    }),
    http.get('/api/insights/workers', () => { counts.workers += 1; return ok([]); }),
  );
  const user = userEvent.setup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = routed(<RealtimeDashboard />, client);

  expect(await screen.findByText('Failed to load dashboard data')).toBeInTheDocument();
  expect(screen.getByText('Realtime dashboard backend error')).toBeInTheDocument();
  expect(container.querySelector('.insight-realtime-blocks')).toBeNull();
  expect(screen.queryByText('No realtime data. Refresh again later.')).not.toBeInTheDocument();
  const before = { ...counts };

  failRealtime = false;
  await user.click(screen.getByRole('button', { name: /Retry/ }));

  expect(await screen.findByText('<b>Delivery squad</b>')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('Failed to load dashboard data')).not.toBeInTheDocument());
  expect(counts.realtime).toBe(before.realtime + 1);
  expect(counts.overview).toBe(before.overview);
  expect(counts.pipeline).toBe(before.pipeline);
  expect(counts.workers).toBe(before.workers);
  expect(counts.cost).toBe(before.cost);
});

it('keeps the previous realtime blocks while showing the failure alert after a refresh error', async () => {
  let failRealtime = false;
  const counts = { overview: 0, pipeline: 0, realtime: 0, workers: 0, cost: 0 };
  server.use(
    http.get('/api/dashboard/overview', () => { counts.overview += 1; return ok(overview); }),
    http.get('/api/dashboard/pipeline-health', () => { counts.pipeline += 1; return ok(pipeline('today')); }),
    http.get('/api/dashboard/realtime', ({ request }) => {
      const url = new URL(request.url);
      if (isCostRequest(url)) {
        counts.cost += 1;
        return ok(costRealtimePayload(Number(url.searchParams.get('range') ?? '30'), url.searchParams.get('agentId') ?? 'all'));
      }
      counts.realtime += 1;
      if (failRealtime) {
        return HttpResponse.json({ success: false, code: '50000', message: 'Realtime dashboard backend error', data: null, traceId: null }, { status: 500 });
      }
      return ok(data);
    }),
    http.get('/api/insights/workers', () => { counts.workers += 1; return ok([]); }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  routed(<RealtimeDashboard />, client);

  expect(await screen.findByText('<b>Delivery squad</b>')).toBeInTheDocument();
  const before = { ...counts };

  failRealtime = true;
  await act(async () => { await client.refetchQueries({ queryKey: ['dashboard-realtime'] }); });

  expect(await screen.findByText('Failed to load dashboard data')).toBeInTheDocument();
  expect(screen.getByText('Realtime dashboard backend error')).toBeInTheDocument();
  expect(screen.getByText('<b>Delivery squad</b>')).toBeInTheDocument();
  expect(counts.realtime).toBe(before.realtime + 1);
  expect(counts.overview).toBe(before.overview);
  expect(counts.pipeline).toBe(before.pipeline);
  expect(counts.workers).toBe(before.workers);
  expect(counts.cost).toBe(before.cost);
});

it('switches loading and empty messages to the current language for all three panels', async () => {
  let releaseOverview!: () => void;
  let releasePipeline!: () => void;
  let releaseRealtime!: () => void;
  const overviewPending = new Promise<void>((resolve) => { releaseOverview = resolve; });
  const pipelinePending = new Promise<void>((resolve) => { releasePipeline = resolve; });
  const realtimePending = new Promise<void>((resolve) => { releaseRealtime = resolve; });
  server.use(
    http.get('/api/dashboard/overview', async () => { await overviewPending; return ok(null); }),
    http.get('/api/dashboard/pipeline-health', async () => { await pipelinePending; return ok(null); }),
    http.get('/api/dashboard/realtime', async ({ request }) => {
      const url = new URL(request.url);
      if (isCostRequest(url)) {
        return ok(costRealtimePayload(Number(url.searchParams.get('range') ?? '30'), url.searchParams.get('agentId') ?? 'all'));
      }
      await realtimePending;
      return ok(null);
    }),
    http.get('/api/insights/workers', () => ok([])),
  );
  routed(<RealtimeDashboard />);

  expect(await screen.findByText('Loading overview…')).toBeInTheDocument();
  expect(screen.getByText('Loading pipeline health…')).toBeInTheDocument();
  expect(screen.getByText('Loading realtime dashboard…')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Loading overview…')).toBeInTheDocument();
  expect(screen.getByText('Loading pipeline health…')).toBeInTheDocument();
  expect(screen.getByText('Loading realtime dashboard…')).toBeInTheDocument();

  await act(async () => { releaseOverview(); releasePipeline(); releaseRealtime(); });

  expect(await screen.findByText('No overview data available')).toBeInTheDocument();
  expect(await screen.findByText('No pipeline health data')).toBeInTheDocument();
  expect(await screen.findByText('No realtime data. Refresh again later.')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByText('No overview data available')).toBeInTheDocument();
  expect(screen.getByText('No pipeline health data')).toBeInTheDocument();
  expect(screen.getByText('No realtime data. Refresh again later.')).toBeInTheDocument();

  cleanup();
  routed(<SquadLines squads={[]} />);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('No Squads')).toBeInTheDocument();
});

it('keeps the today-created drill-down open and switches its copy in place', async () => {
  stubDashboard();
  server.use(http.get('/api/dashboard/created/today', () => ok([
    { workitemId: 21, title: 'New work item A' },
    { workitemId: 22, title: null },
  ])));
  const user = userEvent.setup();
  routed(<RealtimeDashboard />);
  await screen.findByRole('region', { name: 'Work item overview' });

  const card = (await screen.findByText('Created today')).closest('.insight-kpi') as HTMLElement;
  expect(card).toHaveAttribute('role', 'button');
  expect(within(card).getByText('Created today, excluding canceled')).toBeInTheDocument();

  await user.click(card);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Created today')).toBeInTheDocument();
  expect(await within(dialog).findByText('#21 New work item A')).toBeInTheDocument();
  expect(within(dialog).getByText('#22')).toBeInTheDocument();

  await act(async () => { await i18n.changeLanguage('en-US'); });

  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(within(dialog).getByText('Created today')).toBeInTheDocument();
  expect(within(dialog).getByText('#21 New work item A')).toBeInTheDocument();
  const cardEn = within(screen.getByRole('region', { name: 'Work item overview' }))
    .getByText('Created today').closest('.insight-kpi') as HTMLElement;
  expect(cardEn).toHaveAttribute('role', 'button');
  expect(within(cardEn).getByText('Created today, excluding canceled')).toBeInTheDocument();

  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(within(dialog).getByText('#22')).toBeInTheDocument();
});
