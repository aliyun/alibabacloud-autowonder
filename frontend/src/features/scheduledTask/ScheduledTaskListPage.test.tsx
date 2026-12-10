import { afterEach as resetAfterEach } from 'vitest';
import { act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { createAppRoutes } from '@/app/router';
import { i18n } from '@/shared/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { ScheduledTaskListPage } from './ScheduledTaskListPage';

const TASK = { id: 7, name: 'Early morning regression', squadId: 1, initialAgentId: 11, status: 'ACTIVE', scheduleType: 'CRON', cronExpression: '0 0 2 * * *', timezone: 'Asia/Shanghai', nextFireAt: '2026-08-12T18:00:00Z', version: 3 };

function readHandlers() {
  return [
    http.get('/api/scheduled-tasks', () => HttpResponse.json({ success: true, code: '0', message: '', data: { list: [TASK], total: 1, pageNum: 0, pageSize: 20 } })),
    http.get('/api/squads', () => HttpResponse.json({ success: true, code: '0', message: '', data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
    http.get('/api/agents', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
    http.get('/api/scheduled-tasks/7/runs', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
    http.get('/api/scheduled-tasks/summary', () => HttpResponse.json({ success: true, code: '0', message: '', data: { running: 0, today: 0, success30d: 0, completed30d: 0, attention: 0 } })),
  ];
}

const TAB_STORAGE_KEY = 'autowonder.scheduled-tasks.tab';

const SCHEDULED_WORKITEM = {
  id: 1,
  title: 'Scheduled requirement A',
  workType: 'REQ',
  statusName: 'New',
  priority: 2,
  assigneeType: 'AGENT',
  assigneeRef: 40013,
  assigneeName: 'AW Full-stack Development',
  version: 1,
  gmtCreate: '2026-09-01',
  gmtModified: '2026-09-01',
  scheduledStartAt: new Date(Date.now() + 3_600_000).toISOString(),
  scheduledPhase: 'PENDING',
};

function workitemHandler(requests: string[]) {
  return http.get('/api/workitems', ({ request }) => {
    requests.push(new URL(request.url).searchParams.toString());
    return HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { list: [SCHEDULED_WORKITEM], total: 1, pageNum: 1, pageSize: 20 },
    });
  });
}

function renderList(accessLevel: 'READ_ONLY' | 'READ_WRITE') {
  useAuthStore.setState({ accessLevel });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><MemoryRouter><ScheduledTaskListPage /></MemoryRouter></QueryClientProvider>);
}

async function confirmPopconfirm(user: ReturnType<typeof userEvent.setup>) {
  const titles = await screen.findAllByText('Deleting stops future scheduling and cannot be undone');
  const popup = titles[titles.length - 1].closest('.ant-popconfirm') ?? document;
  const buttons = popup.querySelectorAll('.ant-popconfirm-buttons button');
  expect(buttons.length).toBeGreaterThan(0);
  await user.click(buttons[buttons.length - 1] as HTMLButtonElement);
}

describe('ScheduledTaskListPage', () => {
  beforeEach(() => {
    window.localStorage.removeItem(TAB_STORAGE_KEY);
  });

  it('renders task status, next execution and run-now action', async () => {
    server.use(
      http.get('/api/scheduled-tasks', () => HttpResponse.json({ success: true, code: '0', message: '', data: { list: [{ id: 7, name: 'Early morning regression', squadId: 1, initialAgentId: 11, status: 'ACTIVE', scheduleType: 'CRON', cronExpression: '0 0 2 * * *', timezone: 'Asia/Shanghai', nextFireAt: '2026-08-12T18:00:00Z', version: 3 }], total: 41, pageNum: 0, pageSize: 20 } })),
      http.get('/api/squads', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/agents', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-tasks/7/runs', () => HttpResponse.json({ success: true, code: '0', message: '', data: [{ id: 80, scheduledTaskId: 7, status: 'SUCCEEDED' }] })),
      http.get('/api/scheduled-tasks/summary', () => HttpResponse.json({ success: true, code: '0', message: '', data: { running: 2, today: 3, success30d: 8, attention: 1 } })),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={queryClient}><MemoryRouter><ScheduledTaskListPage /></MemoryRouter></QueryClientProvider>);

    expect(await screen.findByText('Early morning regression')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeInTheDocument();
    expect(await screen.findByText('Succeeded')).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.textContent === '41 records' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();
    expect(await screen.findByText((_, element) => element?.textContent === '2 running tasks' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();
  });

  it('filters by the current creator on the server and resets pagination', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ user: { id: 42, username: 'tester', nickname: 'Tester', email: 'tester@example.com' } });
    const requests: URLSearchParams[] = [];
    server.use(...readHandlers());
    server.use(http.get('/api/scheduled-tasks', ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      return HttpResponse.json({ success: true, code: '0', data: {
        list: [TASK], total: params.has('creatorId') ? 1 : 41,
      } });
    }));
    renderList('READ_WRITE');
    await screen.findByText((_, element) => element?.textContent === '41 records' && !Array.from(element.children).some(child => child.textContent === element.textContent));
    await user.click(screen.getByTitle('2'));
    await waitFor(() => expect(requests.at(-1)?.get('offset')).toBe('10'));
    await user.click(screen.getByText('Created by me'));
    await screen.findByText((_, element) => element?.textContent === '1 records' && !Array.from(element.children).some(child => child.textContent === element.textContent));
    expect(requests.at(-1)?.get('creatorId')).toBe('42');
    expect(requests.at(-1)?.get('offset')).toBe('0');
    await user.click(screen.getByText('All'));
    await screen.findByText((_, element) => element?.textContent === '41 records' && !Array.from(element.children).some(child => child.textContent === element.textContent));
    await waitFor(() => expect(requests.at(-1)?.has('creatorId')).toBe(false));
  });

  it('deletes a task after confirmation and sends the optimistic version', async () => {
    const user = userEvent.setup();
    let deletedUrl: string | null = null;
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    server.use(
      ...readHandlers(),
      http.delete('/api/scheduled-tasks/7', ({ request }) => {
        deletedUrl = request.url;
        return HttpResponse.json({ success: true, code: '0', message: '', data: null });
      }),
    );

    renderList('READ_WRITE');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await confirmPopconfirm(user);

    await waitFor(() => expect(deletedUrl).toContain('version=3'));
    expect(successSpy).toHaveBeenCalledWith('Scheduled task deleted');
    successSpy.mockRestore();
  });

  it('refuses to delete for read-only members without calling the api', async () => {
    const user = userEvent.setup();
    let deleteRequests = 0;
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    server.use(
      ...readHandlers(),
      http.delete('/api/scheduled-tasks/7', () => {
        deleteRequests += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', data: null });
      }),
    );

    renderList('READ_ONLY');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await confirmPopconfirm(user);

    expect(errorSpy).toHaveBeenCalledWith('Current access: Read-only access. Delete scheduled task requires Read and write access.');
    expect(deleteRequests).toBe(0);
    errorSpy.mockRestore();
  });

  it('keeps the existing task list on the default tab without querying scheduled workitems', async () => {
    const requests: string[] = [];
    server.use(...readHandlers(), workitemHandler(requests));

    renderList('READ_WRITE');

    expect(await screen.findByText('Early morning regression')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Schedules', 'Scheduled work items']);
    expect(screen.getByRole('tab', { name: 'Schedules' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Run now' })).toBeInTheDocument();
    expect(requests).toHaveLength(0);
  });

  it('loads scheduled workitems and remembers the tab when switching to Scheduled work items', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    server.use(...readHandlers(), workitemHandler(requests));

    renderList('READ_WRITE');
    await user.click(await screen.findByRole('tab', { name: 'Scheduled work items' }));

    expect(await screen.findByText('Scheduled requirement A')).toBeInTheDocument();
    expect(requests[0]).toContain('scheduledStart=ALL');
    expect(window.localStorage.getItem(TAB_STORAGE_KEY)).toBe('workitems');
  });

  it('restores the remembered tab on the next visit', async () => {
    const requests: string[] = [];
    window.localStorage.setItem(TAB_STORAGE_KEY, 'workitems');
    server.use(...readHandlers(), workitemHandler(requests));

    renderList('READ_WRITE');

    expect(await screen.findByText('Scheduled requirement A')).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: /Scheduled work items$/ })).toHaveAttribute('aria-selected', 'true');
    expect(requests[0]).toContain('scheduledStart=ALL');
  });
});

it('switches cached list and both tabs without resetting filters, page or queries', async () => {
  window.localStorage.removeItem(TAB_STORAGE_KEY);
  useAuthStore.setState({ accessLevel: 'READ_WRITE', user: { id: 42, username: 'tester', nickname: 'Tester', email: 'tester@example.com' } });
  const requests: string[] = [];
  server.use(http.get('/api/scheduled-tasks', ({ request }) => { requests.push(new URL(request.url).search); return HttpResponse.json({ success: true, code: '0', data: { list: [TASK], total: 41 } }); }), ...readHandlers(), workitemHandler([]));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const route = createAppRoutes().flatMap(route => route.children ?? []).find(route => route.path === '/scheduled-tasks')!;
  const router = createMemoryRouter([route], { initialEntries: ['/scheduled-tasks'] });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  await screen.findByText('Early morning regression');
  await user.click(screen.getByText('Created by me'));
  await waitFor(() => expect(requests.at(-1)).toContain('creatorId=42'));
  await user.click(screen.getByTitle('2'));
  await waitFor(() => expect(requests.at(-1)).toContain('offset=10'));
  const beforeSwitch = [...requests];
  await act(() => i18n.changeLanguage('en-US'));
  expect(screen.getByRole('tab', { name: 'Schedules' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: 'Run now' })).toBeInTheDocument();
  expect(screen.getByLabelText('Keyword filter')).toBeInTheDocument();
  expect(screen.getByText('Agent #11')).toBeInTheDocument();
  expect(screen.getByLabelText('Scheduled task scope')).toHaveTextContent('Created by me');
  expect(requests).toEqual(beforeSwitch);
  await user.click(screen.getByRole('tab', { name: 'Scheduled work items' }));
  await screen.findByText('Scheduled requirement A');
  await act(() => i18n.changeLanguage('zh-CN'));
  expect(await screen.findByRole('tab', { name: /Scheduled work items$/ })).toHaveAttribute('aria-selected', 'true');
  expect(window.localStorage.getItem(TAB_STORAGE_KEY)).toBe('workitems');
});

it.each([[0, '0 records'], [1, '1 record'], [2, '2 records']])('renders numeric English totals for %s tasks', async (count, label) => {
  window.localStorage.removeItem(TAB_STORAGE_KEY);
  server.use(http.get('/api/scheduled-tasks', () => HttpResponse.json({ success: true, code: '0', data: { list: [], total: count } })), ...readHandlers());
  await act(() => i18n.changeLanguage('en-US'));
  renderList('READ_WRITE');
  expect(await screen.findByText((_, element) => element?.textContent === label && !Array.from(element.children).some(child => child.textContent === label))).toBeInTheDocument();
  expect(screen.getByLabelText('Task summary')).not.toHaveTextContent('scheduledTask:');
  await act(() => i18n.changeLanguage('zh-CN'));
});

resetAfterEach(async () => { await act(() => i18n.changeLanguage('zh-CN')); });

it.each(['zh-CN', 'en-US'])('final widget scheduled task clear preserves enter search and server filter in %s', async locale => {
 window.localStorage.removeItem(TAB_STORAGE_KEY); const requests: URLSearchParams[] = [];
 server.use(http.get('/api/scheduled-tasks', ({ request }) => { requests.push(new URL(request.url).searchParams); return HttpResponse.json({ success: true, data: { list: [], total: 0 } }); }), ...readHandlers());
 await i18n.changeLanguage(locale); renderList('READ_WRITE');
 const input = screen.getByLabelText(locale === 'en-US' ? 'Keyword filter' : 'Keyword filter');
 await userEvent.type(input, '<raw>query{enter}');
 await waitFor(() => expect(requests.at(-1)?.get('keyword')).toBe('<raw>query'));
 await userEvent.click(screen.getByRole('button', { name: locale === 'en-US' ? 'Clear task search' : 'Clear task search' }));
 await waitFor(() => expect(requests.at(-1)?.has('keyword')).toBe(false)); expect(input).toHaveValue(''); expect(requests.at(-1)?.get('offset')).toBe('0');
});
