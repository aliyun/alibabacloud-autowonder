import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter, createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
// Load the real route graph during collection, outside the interaction test's timeout.
import { createAppRoutes } from '@/app/router';
import { ExecutionListPage } from './ExecutionListPage';
import { ExecutionDetailDrawer } from './components/ExecutionDetailDrawer';
import { statusMeta } from './statusMeta';
import { i18n } from '@/shared/i18n';
import userEvent from '@testing-library/user-event';

const ROW = {
  id: 312,
  workitemId: 312,
  sdlcStepId: 1,
  agentId: 20,
  agentVersionId: 30,
  executorId: 40,
  status: 'SUCCEEDED',
  attempt: 1,
  resultSummary: 'Build passed, PR created',
  error: null,
  packageOssRef: null,
  gmtCreate: '2026-07-11T14:22:00',
  gmtModified: '2026-07-11T14:22:40',
  workitemTitle: 'Login page refactor',
  agentName: 'Frontend development',
  agentVersionNo: 7,
  executorName: 'dev-01',
  artifacts: null,
};

const LONG_MARKDOWN = [
  '### Execution result',
  '',
  '- Build passed',
  '- PR created',
  '',
  '```text',
  'very long output',
  '```',
].join('\n');

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ExecutionListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN');
  window.localStorage.removeItem('autowonder.executions.pageSize');
});

// Catch missing route subscriptions, translated query values, and locale-driven state resets.
it('updates the actual cached executions route while retaining filters, page and open detail', async () => {
  const requests: URL[] = [];
  let supportingRequests = 0;
  const raw = { ...ROW, workitemTitle: '<b>Custom work item</b>', agentName: '<i>Custom Agent</i>', executorName: '<em>Raw executor</em>' };
  server.use(
    http.get('/api/dispatches', ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json({ success: true, data: { list: [raw], total: 21, page: 1, pageSize: 10 } });
    }),
    http.get('/api/agents', () => {
      supportingRequests += 1;
      return HttpResponse.json({ success: true, data: [{ id: 20, name: 'Filter Agent', avatarUrl: null, status: 'ONLINE', onlineVersionId: 30, editingVersionId: null, latestVersionNo: 7, version: 1, gmtCreate: ROW.gmtCreate }] });
    }),
    http.get('/api/dispatches/312', () => {
      supportingRequests += 1;
      return HttpResponse.json({ success: true, data: { ...raw, resultSummary: LONG_MARKDOWN, artifacts: [] } });
    }),
  );
  const route = createAppRoutes().flatMap(r => r.children ?? []).find(r => r.path === '/executions');
  expect(route).toBeDefined();
  const router = createMemoryRouter([route!], { initialEntries: ['/executions'] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  const heading = await screen.findByRole('heading', { name: 'Executions' });
  const input = screen.getByPlaceholderText('Work item ID');
  await act(async () => { await user.type(input, '312'); });
  await waitFor(() => expect(requests[requests.length - 1]?.searchParams.get('workitem_id')).toBe('312'));
  await act(async () => { await user.click(screen.getByText('Last 7 days')); });
  await act(async () => { await user.click(screen.getAllByRole('combobox')[0]); });
  const agentOption = await screen.findByText('Filter Agent');
  await act(async () => { await user.click(agentOption); });
  await screen.findByTitle('2');
  await act(async () => { await user.click(screen.getByTitle('2')); });
  await waitFor(() => {
    expect(requests[requests.length - 1]?.searchParams.get('page')).toBe('2');
    expect(requests[requests.length - 1]?.searchParams.get('agent_id')).toBe('20');
    expect(requests[requests.length - 1]?.searchParams.get('time_range')).toBe('7d');
  });
  await act(async () => { await user.click(screen.getByText('Details')); });
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Execution details · #312');
  const markdown = within(dialog).getByRole('heading', { name: 'Execution result' });
  await waitFor(() => expect(client.isFetching()).toBe(0));
  const cachedQueries = client.getQueryCache().getAll().map(query => [query, query.state.data] as const);
  const requestCount = requests.length;
  const supportingRequestCount = supportingRequests;
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByRole('heading', { name: 'Executions' })).toBe(heading);
  expect(screen.getByPlaceholderText('Work item ID')).toBe(input);
  expect(input).toHaveValue('312');
  expect(screen.getByTitle('2')).toHaveClass('ant-pagination-item-active');
  expect(screen.getByText('Last 7 days').closest('label')).toHaveClass('ant-segmented-item-selected');
  expect(screen.getByText('21 executions')).toBeInTheDocument();
  expect(requests).toHaveLength(requestCount);
  expect(supportingRequests).toBe(supportingRequestCount);
  for (const [query, data] of cachedQueries) expect(query.state.data).toBe(data);
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(within(dialog).getByText('Execution details · #312')).toBeInTheDocument();
  expect(within(dialog).getByRole('heading', { name: 'Execution result' })).toBe(markdown);
  expect(within(dialog).getByText('No artifacts')).toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'View Agent' })).toBeEnabled();
  // Three places: the drawer header status tag + the timeline step + the status row in the key-value section
  expect(within(dialog).getAllByText('Succeeded')).toHaveLength(3);
  expect(screen.getAllByText('<b>Custom work item</b>')[0].querySelector('b')).toBeNull();
  expect(within(dialog).getByText('#312 <b>Custom work item</b>').querySelector('b')).toBeNull();
  expect(within(dialog).getByText('<i>Custom Agent</i>').querySelector('i')).toBeNull();
  // The executor name renders via the identity component (once in the table, once in the drawer); the time column splits into date/time lines
  const cell = screen.getAllByText('<em>Raw executor</em>')[0].closest('tr')!;
  expect(within(cell).getByText('7/11/2026')).toBeInTheDocument();
  expect(within(cell).getByText('14:22:00')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  await act(async () => { await user.click(screen.getAllByRole('combobox')[1]); });
  const statusOption = await screen.findByText('Succeeded', { selector: '.ant-select-item-option-content' });
  await act(async () => { await user.click(statusOption); });
  await waitFor(() => expect(requests[requests.length - 1]?.searchParams.get('status')).toBe('SUCCEEDED'));
  await screen.findByTitle('2');
  await act(async () => { await user.click(screen.getByTitle('2')); });
  await waitFor(() => expect(requests[requests.length - 1]?.searchParams.get('page')).toBe('2'));
  const filteredRequestCount = requests.length;
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByRole('heading', { name: 'Executions' })).toBe(heading);
  expect(screen.getByText('21 executions')).toBeInTheDocument();
  expect(screen.getByText('Succeeded', { selector: '.ant-select-selection-item' })).toBeInTheDocument();
  expect(screen.getByTitle('2')).toHaveClass('ant-pagination-item-active');
  expect(requests).toHaveLength(filteredRequestCount);
  expect(supportingRequests).toBe(supportingRequestCount);
  expect(input).toHaveValue('312');
});

// Catch a drawer that only updates via a parent rerender or rewrites server/user content.
it('updates an independently mounted failed drawer and keeps raw errors and artifacts safe', async () => {
  server.use(http.get('/api/dispatches/312', () => HttpResponse.json({ success: true, data: {
    ...ROW, status: 'FAILED', error: '<b>Server raw error</b>', resultSummary: LONG_MARKDOWN,
    artifacts: [{ id: 9, workitemId: 312, dispatchId: 312, name: '<i>Original artifact name</i>', type: '<b>Custom type</b>', size: 15, gmtCreate: ROW.gmtCreate }],
  } })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ExecutionDetailDrawer dispatchId={312} open onClose={() => {}} /></MemoryRouter></QueryClientProvider>);
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByText('Error');
  expect(within(within(dialog).getByRole('alert')).queryByRole('img')).not.toBeInTheDocument();
  const rawError = within(dialog).getByText('<b>Server raw error</b>');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(within(dialog).getByText('Error')).toBeInTheDocument();
  expect(within(dialog).getAllByText('Failed')).toHaveLength(3);
  expect(within(dialog).getByText('Pending')).toBeInTheDocument();
  expect(within(dialog).getByText('Acknowledged')).toBeInTheDocument();
  expect(within(dialog).getByText('1 artifact')).toBeInTheDocument();
  expect(within(dialog).getByText('<b>Server raw error</b>')).toBe(rawError);
  expect(rawError.querySelector('b')).toBeNull();
  expect(within(dialog).getByText('<i>Original artifact name</i>').querySelector('i')).toBeNull();
  expect(within(dialog).getByText('<b>Custom type</b>').querySelector('b')).toBeNull();
  expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(within(dialog).getByText('Error')).toBeInTheDocument();
  // zh-CN only defines the _other plural category, so one artifact renders as "1 artifacts" there.
  expect(within(dialog).getByText('1 artifacts')).toBeInTheDocument();
  expect(within(dialog).getAllByText('Failed')).toHaveLength(3);
});

// Catch stale module-load translations and inherited-object lookup as a known status.
it('resolves finite status metadata in the current language with safe raw unknown fallback', async () => {
  const known = [
    ['PENDING', 'Pending', 'Pending', 'gray'], ['PACKAGING', 'Packaging', 'Packaging', 'blue'],
    ['DISPATCHED', 'Dispatched', 'Dispatched', 'blue'], ['ACKED', 'Acknowledged', 'Acknowledged', 'blue'],
    ['RUNNING', 'Running', 'Running', 'blue'], ['SUCCEEDED', 'Succeeded', 'Succeeded', 'green'],
    ['FAILED', 'Failed', 'Failed', 'red'], ['TIMEOUT', 'Timed out', 'Timed out', 'amber'], ['CANCELED', 'Canceled', 'Canceled', 'gray'],
  ];
  for (const [locale, labelIndex] of [['zh-CN', 1], ['en-US', 2]] as const) {
    await i18n.changeLanguage(locale);
    for (const row of known) expect(statusMeta(row[0])).toEqual({ label: row[labelIndex], color: row[3] });
    for (const status of ['FUTURE_STATUS', 'constructor', '__proto__', 'toString', '<b>Unknown status</b>']) {
      expect(statusMeta(status)).toEqual({ label: status, color: 'gray' });
    }
  }
});

it.each(['constructor', '__proto__', 'toString'])('keeps inherited code %s as raw fallback', status => {
  expect(statusMeta(status)).toEqual({ label: status, color: 'gray' });
});

describe('ExecutionListPage', () => {
  it('renders a dispatch row from the API', async () => {
    server.use(
      http.get('/api/dispatches', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [ROW], total: 1, page: 1, pageSize: 50 },
      })),
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [],
      })),
    );
    renderPage();
    expect(await screen.findByText('Executions')).toBeInTheDocument();
    expect(await screen.findByText('Frontend development')).toBeInTheDocument();
    expect(screen.getByText('Succeeded')).toBeInTheDocument();
  });

  it('opens the detail drawer on row action click', async () => {
    server.use(
      http.get('/api/dispatches', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [ROW], total: 1, page: 1, pageSize: 50 },
      })),
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [],
      })),
      http.get('/api/dispatches/312', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { ...ROW, resultSummary: LONG_MARKDOWN, artifacts: [] },
      })),
    );
    renderPage();
    const detail = await screen.findByText('Details');
    fireEvent.click(detail);
    await waitFor(() =>
      expect(screen.getByText('Execution details · #312')).toBeInTheDocument(),
    );
    expect(screen.getByText('Result summary')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Execution result' })).toBeInTheDocument();
  });

  it('sends time_range=7d when segment changed', async () => {
    let lastUrl = '';
    server.use(
      http.get('/api/dispatches', ({ request }) => {
        lastUrl = request.url;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { list: [], total: 0, page: 1, pageSize: 50 },
        });
      }),
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [],
      })),
    );
    renderPage();
    await screen.findByText('Executions');
    fireEvent.click(screen.getByText('Last 7 days'));
    await waitFor(() => expect(lastUrl).toContain('time_range=7d'));
  });
});
