import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, it, vi } from 'vitest';
import { i18n } from '@/shared/i18n';
import { server } from '@/test/mocks/server';
import PipelineHealthPanel from './PipelineHealthPanel';
import type { PipelineHealth, PipelineRange } from './api';

const fixedNow = new Date('2026-10-13T15:00:00Z');

function health(range: PipelineRange, overrides: Partial<PipelineHealth> = {}): PipelineHealth {
  return {
    range,
    successRate: 86.666,
    successSub: { succeeded: 13, total: 15 },
    failedOrTimeout: 2,
    rework: { rate: 12.5, reworkedWorkitems: 1, executedWorkitems: 8, retryCount: 3 },
    avgWorkitemDurationMinutes: 90,
    generatedAt: '2026-10-13T04:05:06Z',
    ...overrides,
  };
}

const ok = (value: unknown) => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: value });

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PipelineHealthPanel />
    </QueryClientProvider>,
  );
}

async function panelRegion() {
  return within(await screen.findByRole('region', { name: 'Pipeline health' }));
}

function cards(container: HTMLElement) {
  return Array.from(container.querySelectorAll('.insight-pl-card')).map((card) => ({
    label: card.querySelector('.insight-pl-label')?.textContent,
    value: card.querySelector('.insight-pl-value')?.textContent,
    sub: card.querySelector('.insight-pl-sub')?.textContent,
  }));
}

function useFixedDate() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(fixedNow);
}

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await i18n.changeLanguage('zh-CN');
});

it('opens on today, renders one-decimal metrics and spells out the Shanghai window', async () => {
  useFixedDate();
  const requests: string[] = [];
  server.use(http.get('/api/dashboard/pipeline-health', ({ request }) => {
    requests.push(new URL(request.url).search);
    return ok(health('today'));
  }));
  const { container } = renderPanel();
  const panel = await panelRegion();
  await waitFor(() => expect(container.querySelectorAll('.insight-pl-card')).toHaveLength(4));

  expect(requests).toEqual(['?range=today']);
  expect(panel.getByRole('radio', { name: 'Today' })).toBeChecked();
  expect(panel.getByText('Work items with executions in the selected range')).toBeInTheDocument();
  expect(panel.getByText('Switching the range refreshes the 4 metrics below')).toBeInTheDocument();
  expect(panel.getByText('Unaffected by the realtime snapshot above')).toBeInTheDocument();

  const chip = container.querySelector('.insight-pl-chip') as HTMLElement;
  expect(chip.textContent).toContain('Today');
  expect(chip).toHaveAttribute('title', 'Today window: 2026-10-13 00:00 — 2026-10-14 00:00 (Asia/Shanghai)');

  expect(cards(container)).toEqual([
    { label: 'Success rate', value: '86.7%', sub: '13 / 15 executions' },
    { label: 'Failed / timed out', value: '2', sub: 'Includes timed-out executions' },
    { label: 'Rework rate', value: '12.5%', sub: '1 / 8 work items reworked' },
    { label: 'Average duration', value: '1h 30m', sub: 'Work item scope · created → first completion' },
  ]);
  expect(panel.getByText('Live')).toBeInTheDocument();
});

it('keeps the previous range on screen while the next range loads', async () => {
  useFixedDate();
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const requests: string[] = [];
  server.use(http.get('/api/dashboard/pipeline-health', async ({ request }) => {
    requests.push(new URL(request.url).search);
    if (requests.length === 1) return ok(health('today'));
    await pending;
    return ok(health('7d', { successRate: 80 }));
  }));
  const user = userEvent.setup();
  const { container } = renderPanel();
  const panel = await panelRegion();
  await waitFor(() => expect(container.querySelector('.insight-pl-value')?.textContent).toBe('86.7%'));

  await user.click(panel.getByText('Last 7 days'));

  await waitFor(() => expect(requests).toEqual(['?range=today', '?range=7d']));
  expect(await panel.findByText('Updating…')).toBeInTheDocument();
  // keepPreviousData: old values do not flash empty while the range switches.
  expect(container.querySelector('.insight-pl-value')?.textContent).toBe('86.7%');
  const chip = container.querySelector('.insight-pl-chip') as HTMLElement;
  expect(chip.textContent).toContain('Last 7 days');
  expect(chip).toHaveAttribute('title', 'Last 7 days window: 2026-10-06 00:00 — 2026-10-13 00:00 (Asia/Shanghai, excluding today)');
  expect(panel.queryByText('Live')).not.toBeInTheDocument();

  await act(async () => { release(); });

  expect(await panel.findByText('80.0%')).toBeInTheDocument();
  expect(panel.queryByText('Updating…')).not.toBeInTheDocument();
});

it('requests every range from the segmented control', async () => {
  useFixedDate();
  const requests: string[] = [];
  server.use(http.get('/api/dashboard/pipeline-health', ({ request }) => {
    const range = new URL(request.url).searchParams.get('range');
    requests.push(range ?? '');
    return ok(health(range as PipelineRange));
  }));
  const user = userEvent.setup();
  renderPanel();
  const panel = await panelRegion();

  await user.click(panel.getByText('Last 30 days'));
  await waitFor(() => expect(requests.at(-1)).toBe('30d'));

  await user.click(panel.getByText('Last 90 days'));
  await waitFor(() => expect(requests.at(-1)).toBe('90d'));

  expect(panel.getByRole('radio', { name: 'Last 90 days' })).toBeChecked();
});

it('renders em dashes for missing rates and durations', async () => {
  useFixedDate();
  server.use(http.get('/api/dashboard/pipeline-health', () => ok(health('today', {
    successRate: null,
    successSub: { succeeded: 0, total: 0 },
    failedOrTimeout: 0,
    rework: { rate: null, reworkedWorkitems: 0, executedWorkitems: 0, retryCount: 0 },
    avgWorkitemDurationMinutes: null,
  }))));
  const { container } = renderPanel();
  await panelRegion();
  await waitFor(() => expect(container.querySelectorAll('.insight-pl-card')).toHaveLength(4));

  expect(cards(container)).toEqual([
    { label: 'Success rate', value: '—', sub: '0 / 0 executions' },
    { label: 'Failed / timed out', value: '0', sub: 'Includes timed-out executions' },
    { label: 'Rework rate', value: '—', sub: '0 / 0 work items reworked' },
    { label: 'Average duration', value: '—', sub: 'Work item scope · created → first completion' },
  ]);
  expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
});

it('explains the rework formula on hover and focus and closes the focused card with Escape', async () => {
  useFixedDate();
  server.use(http.get('/api/dashboard/pipeline-health', () => ok(health('today'))));
  const user = userEvent.setup();
  const { container } = renderPanel();
  await panelRegion();
  await waitFor(() => expect(container.querySelectorAll('.insight-pl-card')).toHaveLength(4));

  const reworkCard = container.querySelectorAll('.insight-pl-card')[2] as HTMLElement;
  expect(reworkCard).toHaveAttribute('tabindex', '0');

  await user.hover(reworkCard);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Rework retries: 3');
  expect(tooltip).toHaveTextContent('Rework rate = work items reworked / work items that started execution in Today (1 / 8)');
  expect(tooltip).toHaveTextContent('Caliber: counted by when execution started, independent of "Today completed" in the Overview; the two are not expected to match.');
  expect(tooltip).not.toHaveTextContent('Work item delivery');

  await user.unhover(reworkCard);
  act(() => { reworkCard.focus(); });
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Rework retries: 3');

  fireEvent.keyDown(reworkCard, { key: 'Escape' });
  expect(document.activeElement).not.toBe(reworkCard);
});

it('keeps the rework denominator tied to the selected range instead of hardcoding today', async () => {
  useFixedDate();
  server.use(http.get('/api/dashboard/pipeline-health', ({ request }) => {
    const range = (new URL(request.url).searchParams.get('range') ?? 'today') as PipelineRange;
    return ok(health(range, { successRate: 80 }));
  }));
  const user = userEvent.setup();
  const { container } = renderPanel();
  const panel = await panelRegion();
  await waitFor(() => expect(container.querySelectorAll('.insight-pl-card')).toHaveLength(4));

  await user.click(panel.getByText('Last 7 days'));
  await panel.findByText('80.0%');

  const reworkCard = container.querySelectorAll('.insight-pl-card')[2] as HTMLElement;
  await user.hover(reworkCard);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Rework rate = work items reworked / work items that started execution in Last 7 days (1 / 8)');
  expect(tooltip).not.toHaveTextContent('work items that started execution in Today');
  expect(tooltip).toHaveTextContent('Caliber: counted by when execution started; different from the "Completed" caliber on the Work item delivery page, and the two are not expected to match.');
});

it('explains the shared completion caliber on the average duration card', async () => {
  useFixedDate();
  server.use(http.get('/api/dashboard/pipeline-health', () => ok(health('today'))));
  const user = userEvent.setup();
  const { container } = renderPanel();
  await panelRegion();
  await waitFor(() => expect(container.querySelectorAll('.insight-pl-card')).toHaveLength(4));

  const avgCard = container.querySelectorAll('.insight-pl-card')[3] as HTMLElement;
  expect(avgCard).toHaveAttribute('tabindex', '0');
  await user.hover(avgCard);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Average duration = first completion time − creation time, rounded to the nearest minute.');
  expect(tooltip).toHaveTextContent('Same source as Average completion duration in Human–Agent participation: a shared T+1 snapshot fact layer, with a live tail for today\'s window.');
});

it('keeps the panel usable when the query fails and recovers on retry', async () => {
  useFixedDate();
  let calls = 0;
  server.use(http.get('/api/dashboard/pipeline-health', () => {
    calls += 1;
    return calls === 1
      ? HttpResponse.json({ success: false, code: '50000', message: 'pipeline aggregation failed', data: null, traceId: null }, { status: 500 })
      : ok(health('today'));
  }));
  const user = userEvent.setup();
  renderPanel();

  expect(await screen.findByText('Failed to load pipeline health')).toBeInTheDocument();
  expect(screen.getByText('pipeline aggregation failed')).toBeInTheDocument();
  expect(screen.queryByText('Success rate')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: /Retry/ }));

  expect(await screen.findByText('Success rate')).toBeInTheDocument();
  expect(calls).toBe(2);
});

it('shows an empty state when the backend returns no health data', async () => {
  useFixedDate();
  server.use(http.get('/api/dashboard/pipeline-health', () => ok(null)));
  renderPanel();

  expect(await screen.findByText('No pipeline health data')).toBeInTheDocument();
  expect(screen.queryByText('Failed to load pipeline health')).not.toBeInTheDocument();
});

it('switches the whole panel to the current language without losing the range', async () => {
  useFixedDate();
  server.use(http.get('/api/dashboard/pipeline-health', () => ok(health('7d', { successRate: 80 }))));
  const user = userEvent.setup();
  const { container } = renderPanel();
  await panelRegion();
  await user.click(screen.getByText('Last 7 days'));
  await screen.findByText('80.0%');

  await act(async () => { await i18n.changeLanguage('en-US'); });

  expect(screen.getByText('Pipeline health')).toBeInTheDocument();
  expect(screen.getByText('Success rate')).toBeInTheDocument();
  expect(screen.getByText('Rework rate')).toBeInTheDocument();
  expect(screen.getByText('Average duration')).toBeInTheDocument();
  expect(screen.getByText('Work item scope · created → first completion')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Last 7 days' })).toBeChecked();
  const chip = container.querySelector('.insight-pl-chip') as HTMLElement;
  expect(chip).toHaveAttribute('title', 'Last 7 days window: 2026-10-06 00:00 — 2026-10-13 00:00 (Asia/Shanghai, excluding today)');
  expect(screen.getByText('Unaffected by the realtime snapshot above')).toBeInTheDocument();

  await user.hover(container.querySelectorAll('.insight-pl-card')[2] as HTMLElement);
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Rework rate = work items reworked / work items that started execution in Last 7 days (1 / 8)');
  expect(tooltip).toHaveTextContent('Caliber: counted by when execution started; different from the "Completed" caliber on the Work item delivery page, and the two are not expected to match.');
});
