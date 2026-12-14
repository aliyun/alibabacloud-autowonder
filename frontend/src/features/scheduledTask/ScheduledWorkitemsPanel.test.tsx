import { afterEach as resetAfterEach } from 'vitest';
import { act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { i18n } from '@/shared/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { ScheduledWorkitemsPanel } from './ScheduledWorkitemsPanel';

const FUTURE = new Date(Date.now() + 3_600_000).toISOString();
const PAST = new Date(Date.now() - 3_600_000).toISOString();

const PENDING_ITEM = {
  id: 1, title: 'Scheduled requirement A', workType: 'REQ', statusName: 'New', priority: 2,
  assigneeType: 'AGENT', assigneeRef: 11, version: 1,
  gmtCreate: '2026-09-01', gmtModified: '2026-09-01',
  scheduledStartAt: FUTURE, scheduledStartTriggeredAt: null, scheduledPhase: 'PENDING',
};

const DONE_ITEM = {
  id: 2, title: 'Scheduled requirement B', workType: 'REQ', statusName: 'Released', priority: 2,
  assigneeType: 'AGENT', assigneeRef: 12, version: 1,
  gmtCreate: '2026-09-02', gmtModified: '2026-09-02',
  scheduledStartAt: null, scheduledStartTriggeredAt: PAST, scheduledPhase: 'DONE',
};

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/scheduled-tasks']}>
        <Routes>
          <Route path="/scheduled-tasks" element={<ScheduledWorkitemsPanel />} />
          <Route path="/workitems/:id" element={<div>Work item detail page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function useWorkitemHandler(list: unknown[], requests: string[]) {
  server.use(
    http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams.toString());
      return HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list, total: list.length, pageNum: 1, pageSize: 20 },
      });
    }),
  );
}

function useScheduledStartHandler(calls: { id: string; body: unknown }[]) {
  server.use(
    http.put('/api/workitems/:id/scheduled-start', async ({ request, params }) => {
      calls.push({ id: String(params.id), body: await request.json() });
      return HttpResponse.json({ success: true, code: '0', message: '', data: PENDING_ITEM });
    }),
  );
}

describe('ScheduledWorkitemsPanel', () => {
  const warnings: unknown[] = [];

  beforeEach(() => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    warnings.length = 0;
    vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    vi.spyOn(message, 'warning').mockImplementation((content) => {
      warnings.push(content);
      return undefined as never;
    });
  });

  it('aggregates pending and triggered scheduled workitems with the derived phase and status', async () => {
    const requests: string[] = [];
    useWorkitemHandler([PENDING_ITEM, DONE_ITEM], requests);

    renderPanel();

    expect(await screen.findByText('Scheduled requirement A')).toBeInTheDocument();
    expect(screen.getByText('Scheduled requirement B')).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.textContent === '2 records' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();
    expect(screen.getByText('All')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Current phase' })).toBeInTheDocument();
    expect(screen.getByText('Pending trigger')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.getByText('Released')).toBeInTheDocument();
    expect(requests[0]).toContain('scheduledStart=ALL');
    expect(requests[0]).not.toContain('mineScope');
  });

  it('shows a placeholder when the system status is absent', async () => {
    useWorkitemHandler([{ ...PENDING_ITEM, id: 3, title: 'Scheduled requirement without status', statusName: null }], []);

    renderPanel();

    const row = await screen.findByRole('row', { name: /Scheduled requirement without status/ });
    expect(within(row).getAllByText('-').length).toBeGreaterThan(0);
  });

  it('keeps all three actions visible and only enables them for pending schedules', async () => {
    const requests: string[] = [];
    useWorkitemHandler([PENDING_ITEM, DONE_ITEM], requests);

    renderPanel();
    await screen.findByText('Scheduled requirement A');

    const pendingRow = screen.getByText('Scheduled requirement A').closest('tr')!;
    expect(within(pendingRow).getByRole('button', { name: 'Change time #1' })).toBeEnabled();
    expect(within(pendingRow).getByRole('button', { name: 'Start now #1' })).toBeEnabled();
    expect(within(pendingRow).getByRole('button', { name: 'Cancel schedule #1' })).toBeEnabled();

    const doneRow = screen.getByText('Scheduled requirement B').closest('tr')!;
    expect(within(doneRow).getByRole('button', { name: 'Change time #2' })).toBeDisabled();
    expect(within(doneRow).getByRole('button', { name: 'Start now #2' })).toBeDisabled();
    expect(within(doneRow).getByRole('button', { name: 'Cancel schedule #2' })).toBeDisabled();
    expect(within(doneRow).getByRole('button', { name: 'View #2' })).toBeEnabled();
  });

  it('explains why the actions are unavailable on an already finished workitem', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    useWorkitemHandler([DONE_ITEM], requests);

    renderPanel();
    await screen.findByText('Scheduled requirement B');

    await user.hover(screen.getByRole('button', { name: 'Cancel schedule #2' }).parentElement!);

    expect(await screen.findByText('The work item is complete; its schedule cannot be changed')).toBeInTheDocument();
  });

  it('narrows to my own workitems and searches by title', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    useWorkitemHandler([PENDING_ITEM], requests);

    renderPanel();
    await screen.findByText('Scheduled requirement A');

    await user.click(screen.getByText('Created by me'));
    await waitFor(() => expect(requests[requests.length - 1]).toContain('mineScope=CREATED'));

    await user.type(screen.getByLabelText('Work item title filter'), 'Scheduled requirement{Enter}');
    await waitFor(() => {
      const last = requests[requests.length - 1];
      expect(new URLSearchParams(last).get('keyword')).toBe('Scheduled requirement');
      expect(last).toContain('mineScope=CREATED');
      expect(last).toContain('page=1');
    });
  });

  it('cancels the schedule through the existing scheduled-start endpoint', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const calls: { id: string; body: unknown }[] = [];
    useWorkitemHandler([PENDING_ITEM], requests);
    useScheduledStartHandler(calls);

    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Cancel schedule #1' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].id).toBe('1');
    expect(calls[0].body).toEqual({ scheduledStartAt: null });
  });

  it('starts the workitem immediately through the existing scheduled-start endpoint', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const calls: { id: string; body: unknown }[] = [];
    useWorkitemHandler([PENDING_ITEM], requests);
    useScheduledStartHandler(calls);

    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Start now #1' }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ executeNow: true });
  });

  it('reschedules to the already planned future time without touching the date picker', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const calls: { id: string; body: unknown }[] = [];
    useWorkitemHandler([PENDING_ITEM], requests);
    useScheduledStartHandler(calls);

    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Change time #1' }));
    await user.click(await screen.findByRole('button', { name: /Save/ }));

    await waitFor(() => expect(calls).toHaveLength(1));
    const body = calls[0].body as { scheduledStartAt?: string };
    expect(typeof body.scheduledStartAt).toBe('string');
    expect(new Date(body.scheduledStartAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it('warns instead of calling the api when the planned time is already in the past', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    const calls: { id: string; body: unknown }[] = [];
    useWorkitemHandler([{ ...PENDING_ITEM, scheduledStartAt: PAST }], requests);
    useScheduledStartHandler(calls);

    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Change time #1' }));
    await user.click(await screen.findByRole('button', { name: /Save/ }));

    await waitFor(() => expect(warnings).toEqual(['The scheduled start time must be in the future.']));
    expect(calls).toHaveLength(0);
  });

  it('opens the existing workitem detail page from View', async () => {
    const user = userEvent.setup();
    const requests: string[] = [];
    useWorkitemHandler([PENDING_ITEM], requests);

    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'View #1' }));

    expect(await screen.findByText('Work item detail page')).toBeInTheDocument();
  });

  it('refuses to cancel the schedule for read-only members without calling the api', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ accessLevel: 'READ_ONLY' });
    const requests: string[] = [];
    const calls: { id: string; body: unknown }[] = [];
    useWorkitemHandler([PENDING_ITEM], requests);
    useScheduledStartHandler(calls);
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);

    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'Cancel schedule #1' }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Current access: Read-only access. Cancel scheduled work item execution requires Read and write access.'));
    expect(calls).toHaveLength(0);
    errorSpy.mockRestore();
  });
});

it('switches an open workitem schedule modal and saves the same ISO value', async () => {
  const calls: { id: string; body: unknown }[] = [];
  useAuthStore.setState({ accessLevel: 'READ_WRITE' });
  useWorkitemHandler([PENDING_ITEM, DONE_ITEM], []);
  useScheduledStartHandler(calls);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/', element: <ScheduledWorkitemsPanel /> }]);
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Change time #1' }));
  const input = within(screen.getByRole('dialog')).getByRole('textbox');
  const value = (input as HTMLInputElement).value;
  await act(() => i18n.changeLanguage('en-US'));
  expect(screen.getByRole('dialog')).toHaveAccessibleName('Edit scheduled start time');
  expect(within(screen.getByRole('dialog')).getByRole('textbox')).toBe(input);
  expect(input).toHaveValue(value);
  expect(screen.getByText('Pending trigger')).toBeInTheDocument();
  expect(screen.getByText('Released')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'View #2' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls[0]?.body).toEqual({ scheduledStartAt: FUTURE }));
  await act(() => i18n.changeLanguage('zh-CN'));
});

resetAfterEach(async () => { await act(() => i18n.changeLanguage('zh-CN')); });

it('reports a past scheduled time in the switched language without submitting it', async () => {
  useAuthStore.setState({ accessLevel: 'READ_WRITE' });
  const calls: { id: string; body: unknown }[] = [];
  useWorkitemHandler([{ ...PENDING_ITEM, scheduledStartAt: PAST }], []);
  useScheduledStartHandler(calls);
  const warning = vi.spyOn(message, 'warning').mockImplementation(() => undefined as never);
  renderPanel();
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Change time #1' }));
  await act(() => i18n.changeLanguage('en-US'));
  await user.click(screen.getByRole('button', { name: 'Save' }));
  expect(warning).toHaveBeenCalledWith('The scheduled start time must be in the future.');
  expect(calls).toHaveLength(0);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  warning.mockRestore();
});

it.each(['zh-CN', 'en-US'])('final widget scheduled workitem clear preserves keyboard search and resets page in %s', async locale => {
 const requests: string[] = []; useWorkitemHandler([], requests);
 await i18n.changeLanguage(locale); renderPanel();
 const input = screen.getByLabelText(locale === 'en-US' ? 'Work item title filter' : 'Work item title filter');
 await userEvent.type(input, '<raw>query{Enter}');
 await waitFor(() => expect(new URLSearchParams(requests.at(-1)).get('keyword')).toBe('<raw>query'));
 await userEvent.click(screen.getByRole('button', { name: locale === 'en-US' ? 'Clear scheduled work item search' : 'Clear scheduled work item search' }));
 expect(input).toHaveValue(''); await waitFor(() => expect(new URLSearchParams(requests.at(-1)).has('keyword')).toBe(false));
 expect(new URLSearchParams(requests.at(-1)).get('page')).toBe('1');
});
