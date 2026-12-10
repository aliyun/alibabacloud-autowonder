import { i18n } from '@/shared/i18n';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import KpiDetailModal from './KpiDetailModal';
import { server } from '@/test/mocks/server';

function renderModal(kpiKey: 'todayCreatedWorkitems' | 'runningWorkitems' | 'todayCompletedTasks' | 'weekCompletedTasks' | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <KpiDetailModal kpiKey={kpiKey} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

function ok<T>(data: T) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

describe('KpiDetailModal', () => {
  it('does not render modal content when kpiKey is null', () => {
    renderModal(null);
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
    expect(screen.queryByText('Completed today')).not.toBeInTheDocument();
  });

  it('shows today completed workitems when opened', async () => {
    server.use(
      http.get('/api/dashboard/completed/today', () =>
        ok([
          { workitemId: 101, title: 'Fix the login page' },
          { workitemId: 202, title: 'Optimize dashboard performance' },
        ]),
      ),
    );

    renderModal('todayCompletedTasks');

    await waitFor(() => {
      expect(screen.getByText('#101 Fix the login page')).toBeInTheDocument();
    });
    expect(screen.getByText('#202 Optimize dashboard performance')).toBeInTheDocument();
  });

  it('shows week completed workitems when opened', async () => {
    server.use(
      http.get('/api/dashboard/completed/week', () =>
        ok([{ workitemId: 303, title: 'Refactor the data layer' }]),
      ),
    );

    renderModal('weekCompletedTasks');

    await waitFor(() => {
      expect(screen.getByText('#303 Refactor the data layer')).toBeInTheDocument();
    });
  });

  it('shows today created workitems and renders only the id when the title is empty', async () => {
    server.use(
      http.get('/api/dashboard/created/today', () =>
        ok([
          { workitemId: 501, title: 'Triage newly created work items' },
          { workitemId: 502, title: null },
        ]),
      ),
    );

    renderModal('todayCreatedWorkitems');

    await waitFor(() => {
      expect(screen.getByText('#501 Triage newly created work items')).toBeInTheDocument();
    });
    const untitled = screen.getByText('#502');
    expect(untitled.textContent?.trim()).toBe('#502');
    expect(screen.getByRole('link', { name: '#501 Triage newly created work items' })).toHaveAttribute('href', '/workitems/501');
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('shows the dedicated empty state when no workitem was created today', async () => {
    server.use(
      http.get('/api/dashboard/created/today', () => ok([])),
    );

    renderModal('todayCreatedWorkitems');

    await waitFor(() => {
      expect(screen.getByText('No work items created today')).toBeInTheDocument();
    });
  });

  it('shows one running row per workitem with agent, step, duration and multi-dispatch hint', async () => {
    server.use(
      http.get('/api/dashboard/running', () =>
        ok([
          { workitemId: 401, title: 'Deployment pipeline', agentName: 'Alice', stepName: 'Code', runningMinutes: 5, runningDispatchCount: 1 },
          { workitemId: 402, title: 'Fix the cache', agentName: 'Bob', stepName: 'Testing', runningMinutes: 12, runningDispatchCount: 2 },
          { workitemId: 403, title: null, agentName: null, stepName: null, runningMinutes: 0, runningDispatchCount: 1 },
        ]),
      ),
    );

    renderModal('runningWorkitems');

    await waitFor(() => {
      expect(screen.getByText('#401 Deployment pipeline')).toBeInTheDocument();
    });
    expect(screen.getByText('#402 Fix the cache')).toBeInTheDocument();
    expect(screen.getByText(/Alice · Code ·/)).toBeInTheDocument();
    expect(screen.getByText(/2 running · Bob · Testing ·/)).toBeInTheDocument();
    expect(screen.getByText('#403')).toBeInTheDocument();
    expect(screen.getByText(/— · — ·/)).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('shows empty state when list is empty', async () => {
    server.use(
      http.get('/api/dashboard/completed/today', () => ok([])),
    );

    renderModal('todayCompletedTasks');

    await waitFor(() => {
      expect(screen.getByText('No work items')).toBeInTheDocument();
    });
  });
});

beforeEach(async () => { await i18n.changeLanguage('zh-CN'); });
afterEach(async () => { cleanup(); await i18n.changeLanguage('zh-CN'); });
it('switches an independent open modal error, retry and running empty state in place', async () => {
  let requests = 0;
  server.use(http.get('/api/dashboard/running', () => ++requests === 1 ? HttpResponse.json({ success: false, code: '50000', message: 'Backend error', data: null, traceId: null }, { status: 500 }) : ok([])));
  const router = createMemoryRouter([{ path: '/', element: <KpiDetailModal kpiKey="runningWorkitems" onClose={() => {}} /> }]);
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByText('Failed to load work items');
  const dialog = screen.getByRole('dialog');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(screen.getByText('Failed to load work items')).toBeInTheDocument();
  expect(screen.getByText('Running')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No running work items')).toBeInTheDocument();
  expect(requests).toBe(2);
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByText('No running work items')).toBeInTheDocument();
});

it('switches loading and completed empty UI while preserving the completed-today query', async () => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  server.use(http.get('/api/dashboard/completed/today', async () => { requests++; await pending; return ok([]); }));
  renderModal('todayCompletedTasks');
  expect(screen.getByText('Loading work items…')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Completed today')).toBeInTheDocument();
  expect(screen.getByText('Loading work items…')).toBeInTheDocument();
  release();
  expect(await screen.findByText('No work items')).toBeInTheDocument();
  expect(requests).toBe(1);
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByText('No work items')).toBeInTheDocument();
});
