import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import userEvent from '@testing-library/user-event';
import dayjs from 'dayjs';
import { message } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse, delay } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { WorkitemListPage } from './WorkitemListPage';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkitemListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function pageData(list: unknown[], total = list.length) {
  return { list, total, pageNum: 1, pageSize: 100 };
}

/** Type/status filters are folded into the advanced filter dialog: open the dialog, pick from the visible dropdowns and apply. */
async function openAdvancedFilterDialog() {
  await userEvent.click(screen.getByRole('button', { name: /Advanced filters/ }));
  return screen.findByRole('dialog');
}

async function pickAdvancedOption(dialog: HTMLElement, label: string, option: string) {
  await userEvent.click(within(dialog).getByRole('combobox', { name: label }));
  // Two adjacent dropdowns may both remain in the DOM during the closing animation; take the last one opened
  const dropdowns = Array.from(
    document.querySelectorAll<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)'),
  );
  const dropdown = dropdowns[dropdowns.length - 1];
  expect(dropdown).toBeTruthy();
  const node = (await within(dropdown!).findAllByText(option))
    .find((element) => element.classList.contains('ant-select-item-option-content'));
  expect(node).toBeTruthy();
  await userEvent.click(node!);
}

async function applyAdvancedFilters(picks: { workType?: string; statusCategory?: string }) {
  const dialog = await openAdvancedFilterDialog();
  if (picks.workType) await pickAdvancedOption(dialog, 'Type', picks.workType);
  if (picks.statusCategory) await pickAdvancedOption(dialog, 'Status', picks.statusCategory);
  await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

describe('WorkitemListPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows only the current user and server pending total under All, and hides the summary under Pending', async () => {
    useAuthStore.getState().setUser({ id: 42, username: 'zhangsan', nickname: 'Zhang San', email: '' });
    server.use(http.get('/api/workitems', ({ request }) => {
      const query = new URL(request.url).searchParams;
      const pending = query.get('statusCategory') === 'PENDING_DECISION';
      return HttpResponse.json({ success: true, code: '0', data: pageData(pending ? [{
        id: 1, title: 'Another user work item', workType: 'REQ', statusCategory: 'PENDING_DECISION',
        statusName: 'Pending decision', assigneeType: 'HUMAN', assigneeRef: 99, assigneeDisplayName: 'Li Si', priority: 2,
      }] : [], query.get('pendingDecisionOnly') === 'true' ? 73 : 100) });
    }));
    renderPage();
    const summary = await screen.findByLabelText('Decision maker summary');
    expect(summary).toHaveTextContent('My pending 73');
    expect(within(summary).queryByText('Li Si')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Awaiting my decision'));
    expect(screen.queryByLabelText('Decision maker summary')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('All'));
    expect(await screen.findByLabelText('Decision maker summary')).toBeInTheDocument();
  });

  it('filters watched workitems in every kanban column and table, and remembers the scope', async () => {
    const requests: URLSearchParams[] = [];
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, code: '0', data: pageData([]) });
    }));
    const view = renderPage();
    await userEvent.click(screen.getByText('Watched by me'));
    await waitFor(() => {
      for (const category of ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']) {
        expect(requests.some(q => q.get('mineScope') === 'WATCHED' && q.get('statusCategory') === category)).toBe(true);
      }
    });
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('WATCHED');
    await userEvent.click(screen.getByLabelText('Table view'));
    await waitFor(() => expect(requests.some(q => q.get('mineScope') === 'WATCHED' && q.get('size') === '10')).toBe(true));
    view.unmount();
    requests.length = 0;
    renderPage();
    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(requests.every(q => q.get('mineScope') === 'WATCHED')).toBe(true);
    await userEvent.click(screen.getByText('All'));
    await waitFor(() => expect(requests[requests.length - 1].has('mineScope')).toBe(false));
  });

  it('renders kanban view by default with workitems', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 1, title: 'Implement login', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
            { id: 2, title: 'Fix search bug', workType: 'BUG', statusName: 'In Development', priority: 1, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 2, gmtCreate: '2026-07-02', gmtModified: '2026-07-02' },
          ], 6001),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Implement login')).toBeInTheDocument();
    expect(screen.getByText('Fix search bug')).toBeInTheDocument();
    expect(screen.getAllByText('New').length).toBeGreaterThan(0);
    expect(screen.getAllByText('In progress').length).toBeGreaterThan(0);
    expect(screen.getByText((_, element) => element?.textContent === '6001 work items' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();
  });

  it('shows the Scheduled execution icon for scheduled workitems in kanban view', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 21, title: 'Scheduled work item', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', scheduledStartAt: '2026-09-01T02:00:00Z', version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
            { id: 22, title: 'Regular work item', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Scheduled work item')).toBeInTheDocument();
    expect(screen.getByLabelText('Scheduled execution')).toBeInTheDocument();
  });

  it('shows the Scheduled execution icon in table view title column for scheduled workitems', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 23, title: 'Table scheduled work item', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', scheduledStartAt: '2026-09-01T02:00:00Z', version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ]),
        });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    expect(await screen.findByText('Table scheduled work item')).toBeInTheDocument();
    expect(screen.getByLabelText('Scheduled execution')).toBeInTheDocument();
  });

  it('keeps the scheduled badge after the planned start has already fired', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 24, title: 'Triggered scheduled work item', workType: 'REQ', statusName: 'In Development', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', scheduledStartTriggeredAt: '2026-08-26T10:00:00Z', version: 2, gmtCreate: '2026-07-01', gmtModified: '2026-08-26' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Triggered scheduled work item')).toBeInTheDocument();
    expect(screen.getByLabelText('Scheduled execution triggered')).toBeInTheDocument();
  });

  it('marks scheduled-task derived workitems in the list', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 25, title: 'Scheduled-task derived work item', workType: 'TASK', statusName: 'New', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', origin: { type: 'SCHEDULED_TASK_RUN', id: 9, scheduledTaskId: 77, scheduledTaskName: 'Daily inspection' }, version: 1, gmtCreate: '2026-08-26T02:00:00Z', gmtModified: '2026-08-26T02:00:00Z' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Scheduled-task derived work item')).toBeInTheDocument();
    expect(screen.getByLabelText('Scheduled task execution')).toBeInTheDocument();
  });

  it('shows the Stuck tag for a stuck workitem in kanban', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 3, title: 'Stuck task', workType: 'TASK', statusName: 'In Development', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-07-03', gmtModified: '2026-07-03', health: 'STUCK', healthReason: 'The latest execution timed out. The workflow has stopped without automatic recovery; intervene manually.' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Stuck task')).toBeInTheDocument();
    expect(screen.getByText('Stuck')).toBeInTheDocument();
  });

  it('shows the assignee once without a duplicate intervention tag in kanban', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 6, title: 'Human-handled work item', workType: 'REQ', statusName: 'New', statusCategory: 'PENDING_DECISION', priority: 2, assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He', version: 1, gmtCreate: '2026-07-05', gmtModified: '2026-07-05' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Human-handled work item')).toBeInTheDocument();
    expect(screen.queryByText('Human action')).not.toBeInTheDocument();
    expect(screen.getByTitle('Assignee: Cai He')).toBeInTheDocument();
  });

  it('shows a nameless human-action tag in table status column for a pending-decision workitem', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 7, title: 'Table human work item', workType: 'REQ', statusName: 'In Development', statusCategory: 'PENDING_DECISION', priority: 2, assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He(10000)', version: 1, gmtCreate: '2026-07-05', gmtModified: '2026-07-05' },
          ]),
        });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    expect(await screen.findByText('Table human work item')).toBeInTheDocument();
    expect(screen.getByText('Human action')).toBeInTheDocument();
    expect(screen.queryByText(/Human action \(Cai He\(10000\)\)/)).not.toBeInTheDocument();
  });

  it('does not show the Human action tag for agent-assigned or unassigned workitems', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 8, title: 'Machine work item', workType: 'REQ', statusName: 'In Development', statusCategory: 'PENDING_DECISION', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-07-05', gmtModified: '2026-07-05' },
            { id: 9, title: 'Unassigned work item', workType: 'REQ', statusName: 'New', statusCategory: 'PENDING_DECISION', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-05', gmtModified: '2026-07-05' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Machine work item')).toBeInTheDocument();
    expect(screen.getByText('Unassigned work item')).toBeInTheDocument();
    expect(screen.queryByText(/Human action/)).not.toBeInTheDocument();
  });

  it('renders create button', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByRole('button', { name: /New/ })).toBeInTheDocument();
  });

  it('retains exact bilingual New semantics and opens the shared create modal in place', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    server.use(http.get('/api/workitems', () => HttpResponse.json({ success: true, data: pageData([]) })));
    renderPageWithProbe();
    const button = await screen.findByRole('button', { name: 'New work item' });
    expect(within(button).queryByRole('img')).not.toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en-US'); });
    try {
      expect(screen.getByRole('button', { name: 'New work item' })).toBe(button);
      await userEvent.click(button);
      // Shares the same create modal with the workbench: no longer navigates to a standalone create page
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('New work item')).toBeInTheDocument();
      // The standalone entry goes straight to the create form; the modal no longer has a "default / smart" switch.
      expect(within(dialog).getByLabelText('Title')).toBeInTheDocument();
      expect(within(dialog).queryByRole('tab')).not.toBeInTheDocument();
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems$/);
    } finally { await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
  });

  it('names the actual search clear button and clears the advanced type filter by keyboard', async () => {
    const requests: URLSearchParams[] = [];
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, data: pageData([]) });
    }));
    renderPage();
    const input = await screen.findByPlaceholderText('Search work item ID, external ID or title');
    await userEvent.type(input, '<raw user>{enter}');
    await waitFor(() => expect(requests.at(-1)?.get('keyword')).toBe('<raw user>'));

    // The type filter no longer occupies the main toolbar; it can only be applied through the advanced filter dialog
    expect(screen.queryByPlaceholderText('Filter by type')).not.toBeInTheDocument();
    await applyAdvancedFilters({ workType: 'Bug' });
    await waitFor(() => expect(requests.at(-1)?.get('workType')).toBe('BUG'));
    expect(screen.getByTestId('workitem-worktype-filter-tag').textContent).toBe('Type: Bug');

    const clear = screen.getByRole('button', { name: 'Clear work item search' });
    const clearType = screen.getByRole('button', { name: 'Clear type filter' });
    expect(clearType).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en-US'); });
    try {
      expect(screen.getByRole('button', { name: 'Clear work item search' })).toBe(clear);
      const clearTypeInEnglish = screen.getByRole('button', { name: 'Clear type filter' });
      clearTypeInEnglish.focus(); await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(requests.at(-1)?.has('workType')).toBe(false));
      expect(requests.at(-1)?.get('keyword')).toBe('<raw user>');
      expect(input).toHaveValue('<raw user>');
      await userEvent.click(clear);
      expect(input).toHaveValue('');
      await waitFor(() => expect(requests.at(-1)?.has('keyword')).toBe(false));
      expect(requests.at(-1)?.get('page')).toBe('1');
    } finally { await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
  });

  it('keeps the unfiltered toolbar compact without disabled clear-button spacers', async () => {
    server.use(http.get('/api/workitems', () => HttpResponse.json({ success: true, data: pageData([]) })));
    const view = renderPage();
    await screen.findByText('Work items');
    expect(screen.queryByRole('button', { name: 'Clear type filter' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear status filter' })).not.toBeInTheDocument();
    const toolbar = view.container.querySelector<HTMLElement>('.aw-toolbar')!;
    expect(within(toolbar).getByRole('button', { name: 'Advanced filters' })).toBeInTheDocument();
    // Type/status filters moved into the advanced filter dialog; the toolbar keeps only the tag suggestion dropdown
    expect(within(toolbar).queryByPlaceholderText('Filter by type')).not.toBeInTheDocument();
    const selects = toolbar.querySelectorAll('.ant-select');
    expect(selects).toHaveLength(1);
    expect(selects[0]).toHaveStyle({ width: '160px', maxWidth: '100%' });
    expect(within(toolbar).getByPlaceholderText('Search work item ID, external ID or title').parentElement)
      .toHaveStyle({ width: '240px', maxWidth: '100%' });
    expect(toolbar.querySelector('.ant-segmented')).toHaveStyle({ maxWidth: '100%', overflowX: 'auto' });
    // jsdom cannot prove row geometry; Toolbar retains its shared flex-wrap for the browser check.
  });

  it.each([
    { option: 'Bug', key: 'workType', clear: 'Clear type filter', label: 'Type' },
    { option: 'In progress', key: 'statusCategory', clear: 'Clear status filter', label: 'Status' },
  ])('clearing $key resets table pagination and removes its button without changing scope or keyword', async ({ option, key, clear, label }) => {
    localStorage.setItem('autowonder.workitems.view', 'table');
    localStorage.setItem('autowonder.workitems.scope', 'COMMENTED');
    const requests: URLSearchParams[] = [];
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, data: pageData([], 25) });
    }));
    renderPage();
    await userEvent.type(screen.getByPlaceholderText('Search work item ID, external ID or title'), '<raw user>{enter}');
    const dialog = await openAdvancedFilterDialog();
    await pickAdvancedOption(dialog, label, option);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));
    await waitFor(() => expect(requests.at(-1)?.has(key)).toBe(true));
    await userEvent.click(await screen.findByTitle('2'));
    await waitFor(() => expect(requests.at(-1)?.get('page')).toBe('2'));
    const button = screen.getByRole('button', { name: clear });
    button.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      const query = requests.at(-1)!;
      expect(query.has(key)).toBe(false);
      expect(query.get('page')).toBe('1');
      expect(query.get('keyword')).toBe('<raw user>');
      expect(query.get('mineScope')).toBe('COMMENTED');
    });
    expect(screen.queryByRole('button', { name: clear })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'My last participation' })).toBeInTheDocument();
  });

  it('keeps create visible but blocks navigation for a read-only member', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: pageData([]),
      })),
    );
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: /New work item/ }));

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. New work item requires Read and write access.');
    expect(screen.getByText('Work items')).toBeInTheDocument();
  });

  it('disables delete button for non-deletable workitems in table view', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            {
              id: 4,
              title: 'Running task',
              workType: 'TASK',
              statusName: 'In Development',
              priority: 2,
              assigneeType: 'AGENT',
              assigneeRef: 5,
              assigneeName: 'Code Assistant',
              version: 1,
              gmtCreate: '2026-07-04',
              gmtModified: '2026-07-04',
              deletable: false,
              deletableReason: 'Work item is running. Wait for completion or stop it before deleting',
            },
          ]),
        });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));

    expect(await screen.findByRole('button', { name: /Delete work item/ })).toBeDisabled();
  });

  it('keeps the opened delete confirmation bilingual and decorative while preserving the delete request', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const rawTitle = '<b>raw</b> Delete work item';
    const deleted: Array<{ method: string; path: string; body: string }> = [];
    let reads = 0;
    server.use(
      http.get('/api/workitems', () => {
        reads += 1;
        return HttpResponse.json({ success: true, code: '0', data: pageData([{
          id: 71, title: rawTitle, workType: 'TASK', statusName: 'New', priority: 2,
          assigneeType: 'HUMAN', assigneeRef: null, version: 1, deletable: true,
        }]) });
      }),
      http.delete('/api/workitems/:id', async ({ request }) => {
        deleted.push({ method: request.method, path: new URL(request.url).pathname, body: await request.text() });
        return HttpResponse.json({ success: true, code: '0', data: null });
      }),
    );
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    try {
      renderPageWithProbe();
      expect(await screen.findByText(rawTitle)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Delete work item' }));
      const popup = await screen.findByRole('tooltip');
      expect(within(popup).getByText('Delete work item')).toBeInTheDocument();
      expect(within(popup).getByText('Work items that are running or integrated with an external platform cannot be deleted.')).toBeInTheDocument();
      expect(within(popup).getByRole('button', { name: /^Delete$/ })).toBeInTheDocument();
      expect(within(popup).getByRole('button', { name: /^Cancel$/ })).toBeInTheDocument();
      expect(within(popup).queryByRole('img', { name: 'exclamation-circle' })).not.toBeInTheDocument();
      const glyph = within(popup).getAllByRole('img', { hidden: true })
        .find(icon => icon.querySelector('svg')?.getAttribute('data-icon') === 'exclamation-circle');
      expect(glyph).toHaveAttribute('aria-hidden', 'true');
      expect(glyph?.querySelector('svg')).toHaveAttribute('data-icon', 'exclamation-circle');
      const initialReads = reads;
      await act(async () => { await i18n.changeLanguage('en-US'); });
      expect(within(popup).getByText('Delete work item')).toBeInTheDocument();
      expect(within(popup).getByText('Work items that are running or integrated with an external platform cannot be deleted.')).toBeInTheDocument();
      expect(within(popup).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
      expect(within(popup).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
      expect(within(popup).queryByRole('img', { name: 'exclamation-circle' })).not.toBeInTheDocument();
      expect(screen.getByText(rawTitle)).toBeInTheDocument();
      expect(reads).toBe(initialReads);
      expect(deleted).toEqual([]);
      await userEvent.click(within(popup).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(deleted).toEqual([{ method: 'DELETE', path: '/api/workitems/71', body: '' }]));
      expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems$/);
    } finally {
      await act(async () => { await i18n.changeLanguage('zh-CN'); });
    }
  });

  it('requests only my pending decisions through the server filter and remembers it', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        const url = new URL(request.url);
        requests.push(url.searchParams.toString());
        const pendingOnly = url.searchParams.get('pendingDecisionOnly') === 'true';
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData(pendingOnly ? [
            { id: 1, title: 'My decision', workType: 'REQ', statusName: 'In Development', statusCategory: 'PENDING_DECISION', pendingDecision: true, priority: 2, assigneeType: 'HUMAN', assigneeRef: 42, assigneeName: 'Me', version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ] : [
            { id: 1, title: 'My decision', workType: 'REQ', statusName: 'In Development', statusCategory: 'PENDING_DECISION', pendingDecision: true, priority: 2, assigneeType: 'HUMAN', assigneeRef: 42, assigneeName: 'Me', version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
            { id: 2, title: 'Another user decision', workType: 'REQ', statusName: 'In Development', statusCategory: 'PENDING_DECISION', pendingDecision: true, priority: 2, assigneeType: 'HUMAN', assigneeRef: 99, assigneeName: 'Colleague', version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('My decision')).toBeInTheDocument();
    expect(screen.getByText('Another user decision')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Awaiting my decision'));

    await waitFor(() => expect(screen.queryByText('Another user decision')).not.toBeInTheDocument());
    expect(screen.getByText('My decision')).toBeInTheDocument();
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('PENDING');
    expect(requests.some((query) => query.includes('pendingDecisionOnly=true'))).toBe(true);
    expect(requests.some((query) => query.includes('mineScope'))).toBe(false);
  });

  it('displays total workitem count at the top of the page', async () => {
    server.use(
      http.get('/api/workitems', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 1, title: 'Task A', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ], 42),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText((_, element) => element?.textContent === '42 work items' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();
  });

  it('updates total count when workType filter changes', async () => {
    server.use(
      http.get('/api/workitems', ({ request }) => {
        const url = new URL(request.url);
        const workType = url.searchParams.get('workType');
        const total = workType === 'BUG' ? 5 : 120;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([], total),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText((_, element) => element?.textContent === '120 work items' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();

    await applyAdvancedFilters({ workType: 'Bug' });

    expect(await screen.findByText((_, element) => element?.textContent === '5 work items' && !Array.from(element.children).some(child => child.textContent === element.textContent))).toBeInTheDocument();
  });

  it('opens the advanced panel from the list page with the applied type and status', async () => {
    server.use(http.get('/api/workitems', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: pageData([]),
    })));
    renderPage();
    await screen.findByText('Work items');

    await applyAdvancedFilters({ workType: 'Requirement', statusCategory: 'Done' });

    // The echo tags cover both type and status; closing a tag clears only its own condition
    expect(screen.getByTestId('workitem-worktype-filter-tag').textContent).toBe('Type: Requirement');
    expect(screen.getByTestId('workitem-status-filter-tag').textContent).toBe('Status: Done');

    await userEvent.click(screen.getByTestId('workitem-worktype-filter-clear'));
    await waitFor(() => expect(screen.queryByTestId('workitem-worktype-filter-tag')).not.toBeInTheDocument());
    expect(screen.getByTestId('workitem-status-filter-tag')).toBeInTheDocument();
  });

  it('restores the scope preference from localStorage', async () => {
    const requests: string[] = [];
    window.localStorage.setItem('autowonder.workitems.scope', 'PENDING');
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();

    await waitFor(() => expect(requests.some((query) => query.includes('pendingDecisionOnly=true'))).toBe(true));
  });

  it('migrates legacy pending decision key to scope preference', async () => {
    const requests: string[] = [];
    window.localStorage.setItem('autowonder.workitems.onlyMyPendingDecision', 'true');
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();

    await waitFor(() => expect(requests.some((query) => query.includes('pendingDecisionOnly=true'))).toBe(true));
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('PENDING');
  });

  it('sends mineScope=CREATED when selecting Created by me', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 5, title: 'Work item I created', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Work item I created')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Created by me'));

    await waitFor(() => {
      const lastReq = requests[requests.length - 1];
      expect(lastReq).toContain('mineScope=CREATED');
      expect(lastReq).toContain('page=1');
      expect(lastReq).not.toContain('pendingDecisionOnly=true');
    });
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('CREATED');
  });

  it('sends mineScope=ASSIGNED when selecting Assigned to me', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();
    await screen.findByText('Work items');

    await userEvent.click(screen.getByText('Assigned to me'));

    await waitFor(() => {
      const lastReq = requests[requests.length - 1];
      expect(lastReq).toContain('mineScope=ASSIGNED');
      expect(lastReq).not.toContain('pendingDecisionOnly=true');
    });
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('ASSIGNED');
  });

  it('sends mineScope=COMMENTED when selecting Commented by me', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 6, title: 'Work item I participated in', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01', myLastCommentAt: '2026-07-02T10:20:30Z' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Work item I participated in')).toBeInTheDocument();

    await userEvent.click(screen.getByText('Commented by me'));

    await waitFor(() => {
      const lastReq = requests[requests.length - 1];
      expect(lastReq).toContain('mineScope=COMMENTED');
      expect(lastReq).toContain('page=1');
      expect(lastReq).not.toContain('pendingDecisionOnly=true');
    });
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('COMMENTED');
  });

  it('restores the remembered Commented by me scope on remount', async () => {
    window.localStorage.setItem('autowonder.workitems.scope', 'COMMENTED');
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();

    await waitFor(() => expect(requests.some(q => q.includes('mineScope=COMMENTED'))).toBe(true));
  });

  it('sends no scope params when selecting All', async () => {
    const requests: string[] = [];
    window.localStorage.setItem('autowonder.workitems.scope', 'PENDING');
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();
    await screen.findByText('Work items');

    await waitFor(() => {
      expect(requests.some((q) => q.includes('pendingDecisionOnly=true'))).toBe(true);
    });

    await userEvent.click(screen.getByText('All'));

    await waitFor(() => {
      const lastReq = requests[requests.length - 1];
      expect(lastReq).not.toContain('pendingDecisionOnly=true');
      expect(lastReq).not.toContain('mineScope');
    });
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('ALL');
  });

  it('sends statusCategory param and resets page when status filter changes', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();
    await screen.findByText('Work items');

    await waitFor(() => expect(requests.length).toBeGreaterThan(0));
    expect(requests[0]).not.toContain('statusCategory');

    await applyAdvancedFilters({ statusCategory: 'In progress' });

    await waitFor(() => {
      const lastReq = requests[requests.length - 1];
      expect(lastReq).toContain('statusCategory=IN_PROGRESS');
      expect(lastReq).toContain('page=1');
    });
  });

  it('offers Canceled in the status filter and shows cancelled workitems', async () => {
    const requests: URLSearchParams[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        const query = new URL(request.url).searchParams;
        requests.push(query);
        const canceled = query.get('statusCategory') === 'CANCELED';
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData(canceled ? [
            { id: 88, title: 'Canceled work item', workType: 'REQ', statusName: 'Canceled', statusCategory: 'CANCELED', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ] : []),
        });
      }),
    );

    renderPage();
    await screen.findByText('Work items');

    await applyAdvancedFilters({ statusCategory: 'Canceled' });

    await waitFor(() => {
      expect(requests.some(q => q.get('statusCategory') === 'CANCELED')).toBe(true);
    });
    expect(await screen.findByTestId('kanban-column-CANCELED')).toBeInTheDocument();
    expect(await screen.findByText('Canceled work item')).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText('Table view'));
    expect(await screen.findByText('Canceled work item')).toBeInTheDocument();
  });

  it('sends keyword param and resets page on search', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([
            { id: 10, title: 'Search result work item', workType: 'REQ', statusName: 'New', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01' },
          ]),
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Search result work item')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('Search work item ID, external ID or title');
    await userEvent.type(searchInput, 'login{enter}');

    await waitFor(() => {
      const lastReq = requests[requests.length - 1];
      expect(lastReq).toContain('keyword=');
      expect(lastReq).toContain('page=1');
    });
  });

  it('removes keyword param when search is cleared', async () => {
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams.toString());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([]),
        });
      }),
    );

    renderPage();
    await screen.findByText('Work items');

    const searchInput = screen.getByPlaceholderText('Search work item ID, external ID or title');
    await userEvent.type(searchInput, 'test{enter}');
    await waitFor(() => {
      expect(requests.some((q) => q.includes('keyword='))).toBe(true);
    });

    const clearBtn = document.querySelector('.ant-input-clear-icon');
    if (clearBtn) {
      await userEvent.click(clearBtn);
      await waitFor(() => {
        const lastReq = requests[requests.length - 1];
        expect(lastReq).not.toContain('keyword=');
      });
    }
  });
});

// Each kanban column must query the server by its own status: otherwise the server paginates first and the frontend
// categorizes by status afterwards, so the "In progress" column's content would shift with the full list's page number
// and users could only keep paging to find in-progress work items.
describe('WorkitemListPage kanban per-status column queries', () => {
  const CARDS = [
    { id: 1, title: 'New-A', statusName: 'New', cat: 'NEW' },
    { id: 2, title: 'New-B', statusName: 'New', cat: 'NEW' },
    { id: 3, title: 'In progress-A', statusName: 'In Development', cat: 'IN_PROGRESS' },
    { id: 4, title: 'In progress-B', statusName: 'In Development', cat: 'IN_PROGRESS' },
    { id: 5, title: 'Done-A', statusName: 'Done', cat: 'DONE' },
  ].map(({ cat, ...card }) => ({
    card: {
      ...card, workType: 'REQ', priority: 2, assigneeType: 'AGENT', assigneeRef: 5,
      assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
      statusCategory: cat,
    },
    cat,
  }));

  /** Matches the real server: with statusCategory only that status is returned, and total is that status's real total */
  function useStatusAwareServer(requests: string[], totalOverride?: Record<string, number>) {
    server.use(
      http.get('/api/workitems', ({ request }) => {
        const url = new URL(request.url);
        requests.push(url.searchParams.toString());
        const statusCategory = url.searchParams.get('statusCategory');
        const size = Number(url.searchParams.get('size') ?? '50');
        const pool = statusCategory ? CARDS.filter(x => x.cat === statusCategory) : CARDS;
        const list = pool.slice(0, size).map(x => x.card);
        const total = (statusCategory && totalOverride?.[statusCategory]) ?? pool.length;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { list, total, pageNum: 1, pageSize: size },
        });
      }),
    );
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('each status column sends its own statusCategory request and the kanban has no global pagination', async () => {
    const requests: string[] = [];
    useStatusAwareServer(requests);

    renderPage();
    expect(await screen.findByText('In progress-A')).toBeInTheDocument();

    await waitFor(() => {
      for (const key of ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']) {
        expect(requests.some(q => q.includes(`statusCategory=${key}`))).toBe(true);
      }
    });
    // The kanban no longer exposes global pagination, so users do not have to page through to find a status's work items
    expect(document.querySelector('.ant-pagination')).toBeNull();
  });

  it('the In progress column shows that status work items at once, unaffected by other statuses or page numbers', async () => {
    const requests: string[] = [];
    useStatusAwareServer(requests);

    renderPage();
    const inProgress = await screen.findByTestId('kanban-column-IN_PROGRESS');

    // Both in-progress work items appear in the In progress column at once (under the old implementation the second could land on the next page)
    await waitFor(() => {
      expect(within(inProgress).getByText('In progress-A')).toBeInTheDocument();
      expect(within(inProgress).getByText('In progress-B')).toBeInTheDocument();
    });
    expect(within(inProgress).queryByText('New-A')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('kanban-column-NEW')).getByText('New-A')).toBeInTheDocument();
  });

  it('column badges use server totals and offer load-more beyond the loaded count', async () => {
    const requests: string[] = [];
    useStatusAwareServer(requests, { IN_PROGRESS: 137 });

    renderPage();
    const inProgress = await screen.findByTestId('kanban-column-IN_PROGRESS');
    await waitFor(() => expect(within(inProgress).getByText('In progress-A')).toBeInTheDocument());

    // The badge shows the status's real total 137, not the 2 items hit on the current page
    expect(within(inProgress).getByText('137')).toBeInTheDocument();

    await userEvent.click(within(inProgress).getByRole('button', { name: /Load more/ }));

    await waitFor(() => {
      const inProgressRequests = requests.filter(q => q.includes('statusCategory=IN_PROGRESS'));
      expect(inProgressRequests[inProgressRequests.length - 1]).toContain('size=100');
    });
  });

  it.each([
    { option: 'Bug', key: 'workType', clear: 'Clear type filter', label: 'Type' },
    { option: 'In progress', key: 'statusCategory', clear: 'Clear status filter', label: 'Status' },
  ])('clearing $key resets expanded kanban column sizes to the first batch', async ({ option, key, clear, label }) => {
    const requests: string[] = [];
    useStatusAwareServer(requests, { IN_PROGRESS: 137 });
    renderPage();
    await screen.findByText('In progress-A');
    const dialog = await openAdvancedFilterDialog();
    await pickAdvancedOption(dialog, label, option);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));
    await waitFor(() => expect(new URLSearchParams(requests.at(-1)).has(key)).toBe(true));
    const column = screen.getByTestId('kanban-column-IN_PROGRESS');
    await userEvent.click(within(column).getByRole('button', { name: /Load more/ }));
    await waitFor(() => expect(requests.some(q => new URLSearchParams(q).get('size') === '100')).toBe(true));
    requests.length = 0;
    await userEvent.click(screen.getByRole('button', { name: clear }));
    await waitFor(() => {
      const columnQueries = requests.map(q => new URLSearchParams(q))
        .filter(q => q.get('statusCategory') === 'IN_PROGRESS');
      expect(columnQueries.length).toBeGreaterThan(0);
      expect(columnQueries.every(q => q.get('size') === '50')).toBe(true);
      // The column size can reset before the router commits the cleared filter.
      if (key === 'workType') expect(columnQueries.at(-1)?.has('workType')).toBe(false);
    });
    expect(screen.getByTestId('kanban-column-NEW')).toBeInTheDocument();
    expect(screen.getByTestId('kanban-column-DONE')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: clear })).not.toBeInTheDocument();
  });

  it('shows only the selected status column after applying the status filter', async () => {
    const requests: string[] = [];
    useStatusAwareServer(requests);

    renderPage();
    await screen.findByTestId('kanban-column-NEW');

    await applyAdvancedFilters({ statusCategory: 'In progress' });

    await waitFor(() => expect(screen.queryByTestId('kanban-column-NEW')).not.toBeInTheDocument());
    expect(screen.getByTestId('kanban-column-IN_PROGRESS')).toBeInTheDocument();
    expect(screen.queryByTestId('kanban-column-DONE')).not.toBeInTheDocument();
  });
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderPageWithProbe() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workitems']}>
        <WorkitemListPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The watch entry in the list page table's "Actions" column previously had no test coverage at all:
// this verifies its accessible name/icon change with the watch state, clicks route to POST/DELETE by current state,
// clicks do not accidentally trigger row navigation (stopPropagation), and loading shows while the request is in flight.
describe('WorkitemListPage watch entry', () => {
  function watchRow(id: number, title: string, watched: boolean) {
    return {
      id, title, workType: 'REQ', statusName: 'New', priority: 2,
      assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null,
      watched, version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
    };
  }

  function listResponse(rows: unknown[]) {
    return HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: pageData(rows),
    });
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('the watch entry shows the accessible name and icon color for the current watch state', async () => {
    server.use(
      http.get('/api/workitems', () => listResponse([
        watchRow(31, 'Unwatched row', false),
        watchRow(32, 'Watched row', true),
      ])),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    await screen.findByText('Unwatched row');

    const toggles = screen.getAllByTestId('workitem-watch-toggle');
    expect(toggles).toHaveLength(2);
    expect(toggles[0]).toHaveAccessibleName('Watch work item');
    expect(toggles[1]).toHaveAccessibleName('Unwatch work item');

    const unwatchedIcon = toggles[0].querySelector('svg')!;
    const watchedIcon = toggles[1].querySelector('svg')!;
    expect(unwatchedIcon).not.toHaveClass('aw-watch-active');
    expect(watchedIcon).toHaveClass('aw-watch-active');
  });

  it('clicking the watch entry on an unwatched row issues POST /watch', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    server.use(
      http.get('/api/workitems', () => listResponse([watchRow(11, 'Unwatched work item', false)])),
      http.post('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { workitemId: 11, watched: true, watcherCount: 1 } });
      }),
      http.delete('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { workitemId: 11, watched: false, watcherCount: 0 } });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    await userEvent.click(await screen.findByTestId('workitem-watch-toggle'));

    await waitFor(() => expect(requests).toEqual([{ method: 'POST', url: '/api/workitems/11/watch' }]));
  });

  it('clicking the watch entry on a watched row issues DELETE /watch', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    server.use(
      http.get('/api/workitems', () => listResponse([watchRow(12, 'Watched work item', true)])),
      http.post('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { workitemId: 12, watched: true, watcherCount: 2 } });
      }),
      http.delete('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { workitemId: 12, watched: false, watcherCount: 1 } });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    await userEvent.click(await screen.findByTestId('workitem-watch-toggle'));

    await waitFor(() => expect(requests).toEqual([{ method: 'DELETE', url: '/api/workitems/12/watch' }]));
  });

  it('clicking the watch entry does not navigate the row, while clicking the title does', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    server.use(
      http.get('/api/workitems', () => listResponse([watchRow(13, 'Navigation check work item', false)])),
      http.post('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { workitemId: 13, watched: true, watcherCount: 1 } });
      }),
    );

    renderPageWithProbe();
    await userEvent.click(await screen.findByLabelText('Table view'));
    expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems$/);

    await userEvent.click(await screen.findByTestId('workitem-watch-toggle'));
    await waitFor(() => expect(requests).toEqual([{ method: 'POST', url: '/api/workitems/13/watch' }]));
    // The watch click is intercepted by stopPropagation; stay on the list route
    expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems$/);

    // Positive control: the title link really navigates to the detail, proving the probe captures navigation
    await userEvent.click(screen.getByText('Navigation check work item'));
    await waitFor(() => expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems\/13$/));
  });

  it('the entry shows loading while the watch request is in flight', async () => {
    server.use(
      http.get('/api/workitems', () => listResponse([watchRow(14, 'Loading state work item', false)])),
      http.post('/api/workitems/:id/watch', async () => {
        await delay('infinite');
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { workitemId: 14, watched: true, watcherCount: 1 } });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    const toggle = await screen.findByTestId('workitem-watch-toggle');
    await userEvent.click(toggle);

    await waitFor(() => expect(toggle.querySelector('.ant-btn-loading-icon')).not.toBeNull());
  });
});


describe('WorkitemListPage drag transition integration', () => {
  it('checks workflow rules, submits the guarded transition and refreshes columns', async () => {
    window.localStorage.clear();
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    let current = { id: 91, title: 'Drag integration work item', workType: 'REQ', statusName: 'New', statusCategory: 'NEW',
      statusNodeId: 20, templateId: 10, version: 3, priority: 3, assigneeType: 'HUMAN' };
    const submitted = vi.fn();
    server.use(
      http.get('/api/workitems', ({ request }) => {
        const category = new URL(request.url).searchParams.get('statusCategory');
        const visible = !category || category === (current.statusNodeId === 20 ? 'NEW' : 'IN_PROGRESS');
        return HttpResponse.json({ success: true, data: pageData(visible ? [current] : []) });
      }),
      http.get('/api/workitems/91', () => HttpResponse.json({ success: true, data: current })),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: {
        nodes: [{ id: 21, name: 'In Development', category: 'IN_PROGRESS' }], transitions: [{ fromNodeId: 20, toNodeId: 21 }],
      } })),
      http.post('/api/workitems/91/transition', async ({ request }) => {
        submitted(await request.json());
        current = { ...current, statusNodeId: 21, statusName: 'In Development', statusCategory: 'IN_PROGRESS', version: 4 };
        return HttpResponse.json({ success: true, data: current });
      }),
    );
    renderPage();
    await screen.findByText('Drag integration work item');
    const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(screen.getByTestId('workitem-card-91'), { dataTransfer: transfer });
    fireEvent.drop(screen.getByTestId('kanban-column-IN_PROGRESS'), { dataTransfer: transfer });
    await waitFor(() => expect(submitted).toHaveBeenCalledWith({ toNodeId: 21, fromNodeId: 20, expectedVersion: 3 }));
    await waitFor(() => expect(screen.getByTestId('kanban-column-IN_PROGRESS'))
      .toContainElement(screen.getByTestId('workitem-card-91')));
  });
});

// The work item list converges on 9 columns with unified field display (assignee / priority labels / names without id suffixes / two-line created time):
// this locks the header order, the removed columns (SDLC, source) and the display semantics of each cell.
describe('WorkitemListPage table columns and field display', () => {
  function fieldRow(overrides: Record<string, unknown>) {
    return {
      id: 41,
      title: 'Field work item',
      workType: 'REQ',
      statusName: 'In Development',
      priority: 0,
      assigneeType: 'HUMAN',
      assigneeRef: 10000,
      assigneeName: 'caihe',
      assigneeDisplayName: 'Cai He（10000）',
      creatorDisplayName: 'Taofei(10018)',
      version: 1,
      gmtCreate: '2026-07-01T10:20:30Z',
      gmtModified: '2026-07-01',
      ...overrides,
    };
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: pageData([fieldRow({})]),
      })),
    );
  });

  async function renderTableView(expectedTitle = 'Field work item') {
    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    await screen.findByText(expectedTitle);
  }

  it('shows exactly the ten required columns in order', async () => {
    await renderTableView();
    const headers = (await screen.findAllByRole('columnheader'))
      .map(header => header.textContent?.trim());
    expect(headers).toEqual([
      'ID', 'Title', 'Type', 'Status', 'Priority', 'Tags', 'Assignee', 'Creator', 'Created', 'Actions',
    ]);
  });

  it('keeps the SDLC and Source columns out of the table', async () => {
    await renderTableView();
    expect(screen.queryByRole('columnheader', { name: 'SDLC' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Source' })).not.toBeInTheDocument();
  });

  it('strips id suffixes from the assignee and creator names', async () => {
    await renderTableView();
    expect(screen.getByText('Cai He')).toBeInTheDocument();
    expect(screen.getByText('Taofei')).toBeInTheDocument();
    expect(screen.queryByText(/Cai He（10000）/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Taofei\(10018\)/)).not.toBeInTheDocument();
  });

  it.each(['zh-CN', 'en-US'])('exposes the complete long agent assignee on hover and focus without widening its column in %s', async (locale) => {
    const name = 'AW extra-long agent name'.repeat(8);
    server.use(http.get('/api/workitems', () => HttpResponse.json({
      success: true, data: pageData([fieldRow({ assigneeType: 'AGENT', assigneeDisplayName: `${name}(40013)` })]),
    })));
    await act(async () => { await i18n.changeLanguage(locale); });
    try {
      localStorage.setItem('autowonder.workitems.view', 'table');
      const view = renderPage();
      const text = await screen.findByText(name);
      const row = text.closest('tr')!;
      expect(within(row).getByText('Taofei')).toBeInTheDocument();
      expect(within(row).getByText('AI')).toHaveAttribute('aria-hidden', 'true');
      expect(text).toHaveStyle({ minWidth: '0', flexShrink: '1', overflow: 'hidden', textOverflow: 'ellipsis' });
      const table = view.container.querySelector('table')!;
      expect(table).toHaveStyle({ tableLayout: 'fixed' });
      expect(table.querySelectorAll('col')[6]).toHaveStyle({ width: '120px' });
      await userEvent.hover(text);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(name);
      expect(screen.getByRole('tooltip')).not.toHaveTextContent('40013');
      await userEvent.unhover(text);
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
      await act(async () => { text.closest<HTMLElement>('[tabindex="0"]')!.focus(); });
      expect(await screen.findByRole('tooltip')).toHaveTextContent(name);
    } finally {
      await act(async () => { await i18n.changeLanguage('zh-CN'); });
    }
  });

  it('keeps the AI marker for agent assignees and shows Unassigned when unassigned', async () => {
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData([
          fieldRow({ id: 42, title: 'Agent work item', assigneeType: 'AGENT', assigneeRef: 40013, assigneeName: 'agent-40013', assigneeDisplayName: 'AW Full-stack Developer(40013)' }),
          fieldRow({ id: 43, title: 'Unassigned work item', assigneeRef: null, assigneeName: null, assigneeDisplayName: null }),
        ]),
      })),
    );

    await renderTableView('Agent work item');
    expect(screen.getByText('AI')).toBeInTheDocument();
    expect(screen.getByText('AW Full-stack Developer')).toBeInTheDocument();
    expect(screen.getByText('Unassigned')).toBeInTheDocument();
  });

  it('renders priority labels and falls back to Unknown priority', async () => {
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData([
          fieldRow({ id: 44, title: 'Urgent work item', priority: 0 }),
          fieldRow({ id: 45, title: 'Low priority work item', priority: 3 }),
          fieldRow({ id: 46, title: 'Unknown priority work item', priority: 9 }),
        ]),
      })),
    );

    await renderTableView('Urgent work item');
    expect(screen.getByText('Urgent')).toBeInTheDocument();
    expect(screen.getByText('Low')).toBeInTheDocument();
    expect(screen.getByText('Unknown priority')).toBeInTheDocument();
  });

  it('shows the external source creator without the subject-id suffix', async () => {
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData([
          fieldRow({
            id: 47,
            title: 'Externally created work item',
            sourceType: 'EXTERNAL',
            sourceCreator: { id: 20001, provider: 'AONE', subjectId: '440501', subjectType: 'USER', displayName: 'Xuantong', mappedUserId: null },
          }),
          fieldRow({
            id: 48,
            title: 'Local fallback work item',
            creatorDisplayName: null,
            creatorName: 'Fallback(1)',
            gmtCreate: undefined,
          }),
        ]),
      })),
    );

    await renderTableView('Externally created work item');
    expect(screen.getByText('Xuantong')).toBeInTheDocument();
    expect(screen.queryByText(/440501/)).not.toBeInTheDocument();
    const fallbackRow = screen.getByText('Fallback').closest('tr')!;
    expect(within(fallbackRow).getByText('-', { selector: 'td.aw-column-numeric' })).toBeInTheDocument();
  });

  it('renders the create time as a two-line date and time', async () => {
    await renderTableView();
    const dateLine = screen.getByText('2026/7/1');
    const timeBlock = dateLine.parentElement!;
    expect(timeBlock.children).toHaveLength(2);
    expect(dateLine.nextElementSibling?.textContent).toMatch(/^\d{1,2}:\d{2}$/);
  });

  it('shows my latest comment time only under Commented by me', async () => {
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData([fieldRow({ id: 49, title: 'Participated work item', myLastCommentAt: '2026-07-02T10:20:30Z' })]),
      })),
    );

    await renderTableView('Participated work item');
    expect(screen.queryByRole('columnheader', { name: 'My last participation' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('Commented by me'));

    expect(await screen.findByRole('columnheader', { name: 'My last participation' })).toBeInTheDocument();
    const dateLine = screen.getByText('2026/7/2');
    const timeBlock = dateLine.parentElement!;
    expect(timeBlock.children).toHaveLength(2);
    expect(dateLine.nextElementSibling?.textContent).toMatch(/^\d{1,2}:\d{2}$/);

    await userEvent.click(screen.getByText('All'));
    await waitFor(() => {
      expect(screen.queryByRole('columnheader', { name: 'My last participation' })).not.toBeInTheDocument();
    });
  });

  it('shows the creation-guide empty state when there is no data', async () => {
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: pageData([]),
      })),
    );

    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    expect(await screen.findByText('No workitems yet')).toBeInTheDocument();
    expect(screen.getByText('Create the first workitem and let the digital-worker squad deliver it')).toBeInTheDocument();
    // Both the page-head primary button and the empty-state action button guide creation
    expect(screen.getAllByRole('button', { name: /New work ?item/ })).toHaveLength(2);
    expect(screen.queryByText('Clear filters')).not.toBeInTheDocument();
  });

  it('shows the clear-filters empty state when filters match nothing', async () => {
    server.use(
      http.get('/api/workitems', ({ request }) => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData(new URL(request.url).searchParams.get('keyword') === 'nonexistent' ? [] : [fieldRow({})]),
      })),
    );

    await renderTableView();
    await userEvent.type(screen.getByPlaceholderText('Search work item ID, external ID or title'), 'nonexistent{Enter}');

    expect(await screen.findByText('No matching workitems')).toBeInTheDocument();
    expect(screen.getByText('0 results under the current filters — try relaxing them')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Field work item')).toBeInTheDocument();
  });
});

// View switching (kanban/table) must write localStorage immediately and restore on re-entry;
// invalid or missing records fall back to the default kanban without affecting existing switching behavior.
describe('WorkitemListPage view preference memory', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
    server.use(
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: pageData([]),
      })),
    );
  });

  it('saves the view immediately when switching and restores it after remount', async () => {
    const first = renderPage();
    await screen.findByText('Work items');
    await userEvent.click(screen.getByLabelText('Table view'));
    expect(window.localStorage.getItem('autowonder.workitems.view')).toBe('table');

    // Simulate a refresh: unmount and rerender; the table view stays without another click
    first.unmount();
    const second = renderPage();
    expect(await screen.findByRole('columnheader', { name: 'Assignee' })).toBeInTheDocument();
    second.unmount();

    // Switching back to the kanban is remembered too
    const third = renderPage();
    await userEvent.click(await screen.findByLabelText('Kanban view'));
    expect(window.localStorage.getItem('autowonder.workitems.view')).toBe('kanban');
    third.unmount();
  });

  it('falls back to the kanban view for an invalid stored preference', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'gallery');
    renderPage();
    await screen.findByText('Work items');
    expect(screen.queryByRole('columnheader', { name: 'Assignee' })).not.toBeInTheDocument();
    expect(screen.getByTestId('kanban-column-NEW')).toBeInTheDocument();
  });
});

it.each(['zh-CN', 'en-US'])('final widget workitem search enter preserves raw keyword and trimmed tag in %s', async locale => {
 useAuthStore.getState().clear(); localStorage.clear(); localStorage.setItem('autowonder.workitems.view', 'table');
 const requests: URLSearchParams[] = [];
 server.use(http.get('/api/workitems', ({ request }) => { requests.push(new URL(request.url).searchParams); return HttpResponse.json({ success: true, data: pageData([]) }); }));
 await i18n.changeLanguage(locale); renderPage();
 try {
  const searchLabel = 'Search work item ID, external ID or title';
  const tagLabel = 'Filter by tag';
  const input = screen.getByPlaceholderText(searchLabel); const tag = screen.getByPlaceholderText(tagLabel);
 await userEvent.type(input, '<raw>keyword{enter}');
  await waitFor(() => expect(requests.at(-1)?.get('keyword')).toBe('<raw>keyword'));
  await userEvent.type(tag, '  raw tag  {enter}');
  await waitFor(() => expect(requests.at(-1)?.get('tag')).toBe('raw tag'));
  expect(tag).toHaveValue('  raw tag  ');
  await userEvent.click(screen.getByRole('button', { name: 'Clear tag filter' }));
  await waitFor(() => expect(requests.at(-1)?.has('tag')).toBe(false)); expect(requests.at(-1)?.get('page')).toBe('1');
 } finally { await act(() => i18n.changeLanguage('zh-CN')); }
});

// Created-time advanced filter (work item #55696): the entry is in the filter bar; conditions AND with the existing keyword and other filters;
// the table and every kanban status column must carry the same time bounds; apply/clear always returns to page 1, and invalid ranges are not submitted.
describe('WorkitemListPage created-time advanced filter', () => {
  const FROM = dayjs('2026-10-01').startOf('day').toDate().toISOString();
  const TO = dayjs('2026-10-10').startOf('day').add(1, 'day').toDate().toISOString();

  const ROWS = [
    { id: 61, title: 'Range work item 1', workType: 'REQ', statusName: 'New', statusCategory: 'NEW', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-10-03T02:00:00Z', gmtModified: '2026-10-03T02:00:00Z' },
    { id: 62, title: 'Range work item 2', workType: 'REQ', statusName: 'In Development', statusCategory: 'IN_PROGRESS', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-10-05T02:00:00Z', gmtModified: '2026-10-05T02:00:00Z' },
  ];

  function useRecordingServer(requests: URLSearchParams[]) {
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData(ROWS, 25) });
    }));
  }

  async function openAdvancedFilter() {
    await userEvent.click(screen.getByRole('button', { name: /Advanced filters/ }));
    return screen.findByRole('dialog');
  }

  /** Date entry follows antd's own test style: open the panel, change the input value and press Enter to submit, avoiding reliance on calendar cells. */
  function typeDate(dialog: HTMLElement, placeholder: string, value: string) {
    const input = within(dialog).getByPlaceholderText(placeholder);
    fireEvent.mouseDown(input);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('applies the created range to the table query and returns to the first page', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    await userEvent.click(await screen.findByTitle('2'));
    await waitFor(() => expect(requests.at(-1)?.get('page')).toBe('2'));

    const dialog = await openAdvancedFilter();
    typeDate(dialog, 'Start date', '2026-10-01');
    typeDate(dialog, 'End date', '2026-10-10');
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.get('page')).toBe('1');
      expect(last.get('createdFrom')).toBe(FROM);
      expect(last.get('createdTo')).toBe(TO);
    });
    expect(await screen.findByTestId('workitem-created-filter-tag')).toBeInTheDocument();
  });

  it('combines the created range with the keyword filter and clears a single-sided condition', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    await userEvent.type(screen.getByPlaceholderText('Search work item ID, external ID or title'), 'inspection{enter}');
    await waitFor(() => expect(requests.at(-1)?.get('keyword')).toBe('inspection'));

    const dialog = await openAdvancedFilter();
    typeDate(dialog, 'Start date', '2026-10-01');
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.get('createdFrom')).toBe(FROM);
      expect(last.has('createdTo')).toBe(false);
      expect(last.get('keyword')).toBe('inspection');
      expect(last.get('page')).toBe('1');
    });

    const tag = screen.getByTestId('workitem-created-filter-tag');
    expect(tag.textContent).toMatch(/^Created: from .+ onwards$/);
    await userEvent.click(screen.getByTestId('workitem-created-filter-clear'));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.has('createdFrom')).toBe(false);
      expect(last.has('createdTo')).toBe(false);
      expect(last.get('keyword')).toBe('inspection');
    });
    expect(screen.queryByTestId('workitem-created-filter-tag')).not.toBeInTheDocument();
  });

  it('sends the created range to every kanban status column and the pending summary', async () => {
    useAuthStore.getState().setUser({ id: 42, username: 'zhangsan', nickname: 'Zhang San', email: '' });
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    typeDate(dialog, 'Start date', '2026-10-01');
    typeDate(dialog, 'End date', '2026-10-10');
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      for (const category of ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']) {
        expect(requests.some(q => q.get('statusCategory') === category
          && q.get('createdFrom') === FROM && q.get('createdTo') === TO)).toBe(true);
      }
      // The decision maker summary is part of the kanban columns; the time condition applies there too, so the summary count never disagrees with the cards in the column
      expect(requests.some(q => q.get('pendingDecisionOnly') === 'true'
        && q.get('createdFrom') === FROM && q.get('createdTo') === TO)).toBe(true);
    });
  });

  it('warns instead of submitting when the start day is later than the end day', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    typeDate(dialog, 'Start date', '2026-10-10');
    typeDate(dialog, 'End date', '2026-10-01');

    expect(within(dialog).getByRole('alert')).toHaveTextContent('Start date cannot be later than end date');
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    // When validation fails, clicking Apply neither submits nor closes the dialog; the error stays visible
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Start date cannot be later than end date');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(requests.every(q => !q.has('createdFrom') && !q.has('createdTo'))).toBe(true);

    await userEvent.click(within(dialog).getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every(q => !q.has('createdFrom') && !q.has('createdTo'))).toBe(true);
  });
});

// Creator advanced filter (work item #56513): candidates come from workspace members, multi-select acts as OR,
// and ANDs with created-time and other conditions; the table, every kanban column and the "Awaiting my decision" summary column share the same creatorIds.
describe('WorkitemListPage creator advanced filter', () => {
  const FROM = dayjs('2026-10-01').startOf('day').toDate().toISOString();
  const TO = dayjs('2026-10-10').startOf('day').add(1, 'day').toDate().toISOString();

  const ROWS = [
    { id: 61, title: 'Range work item 1', workType: 'REQ', statusName: 'New', statusCategory: 'NEW', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-10-03T02:00:00Z', gmtModified: '2026-10-03T02:00:00Z' },
    { id: 62, title: 'Range work item 2', workType: 'REQ', statusName: 'In Development', statusCategory: 'IN_PROGRESS', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-10-05T02:00:00Z', gmtModified: '2026-10-05T02:00:00Z' },
  ];

  const MEMBERS = [
    { userId: 12, username: 'zhangsan', email: 'zhangsan@example.com', nickname: 'Zhang San', joinedAt: '2026-01-01', owner: false, accessLevel: 'READ_WRITE', identityTags: [], roleId: 12, roleCode: 'READ_WRITE', roleName: null, readOnlyDomains: [] },
    { userId: 34, username: 'lisi', email: 'lisi@example.com', nickname: 'Li Si', joinedAt: '2026-01-02', owner: false, accessLevel: 'READ_WRITE', identityTags: [], roleId: 12, roleCode: 'READ_WRITE', roleName: null, readOnlyDomains: [] },
  ];

  function useRecordingServer(requests: URLSearchParams[]) {
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData(ROWS, 25) });
    }));
  }

  function useMembersServer() {
    server.use(http.get('/api/workspaces/current/members', () => HttpResponse.json({
      success: true, code: '0', message: '', data: MEMBERS, traceId: null,
    })));
  }

  async function openAdvancedFilter() {
    await userEvent.click(screen.getByRole('button', { name: /Advanced filters/ }));
    return screen.findByRole('dialog');
  }

  /** Date entry follows antd's own test style: open the panel, change the input value and press Enter to submit, avoiding reliance on calendar cells. */
  function typeDate(dialog: HTMLElement, placeholder: string, value: string) {
    const input = within(dialog).getByPlaceholderText(placeholder);
    fireEvent.mouseDown(input);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
  }

  /** Dropdown options use the value as text in the hidden accessibility list; click the visible option content node here. */
  async function selectCreators(dialog: HTMLElement, labels: string[]) {
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Creator' }));
    for (const label of labels) {
      const option = (await screen.findAllByText(label))
        .find((element) => element.classList.contains('ant-select-item-option-content'));
      expect(option).toBeTruthy();
      await userEvent.click(option!);
    }
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('sends creatorIds to the table and to every kanban status column', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useMembersServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await selectCreators(dialog, ['Zhang San', 'Li Si']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      expect(requests.some(q => q.get('size') === '10' && q.get('creatorIds') === '12,34')).toBe(true);
      expect(requests.at(-1)?.get('page')).toBe('1');
    });

    await userEvent.click(screen.getByLabelText('Kanban view'));
    await waitFor(() => {
      for (const category of ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']) {
        expect(requests.some(q => q.get('statusCategory') === category
          && q.get('creatorIds') === '12,34')).toBe(true);
      }
    });
  });

  it('sends creatorIds to the pending-decision summary column', async () => {
    useAuthStore.getState().setUser({ id: 42, username: 'zhangsan', nickname: 'Zhang San', email: '' });
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useMembersServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await selectCreators(dialog, ['Zhang San']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      expect(requests.some(q => q.get('pendingDecisionOnly') === 'true'
        && q.get('creatorIds') === '12')).toBe(true);
    });
  });

  it('switches the scope back to all when creators are applied under a personal scope', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useMembersServer();
    renderPage();
    await screen.findByText('Range work item 1');

    await userEvent.click(screen.getByText('Created by me'));
    await waitFor(() => expect(requests.at(-1)?.get('mineScope')).toBe('CREATED'));

    const dialog = await openAdvancedFilter();
    await selectCreators(dialog, ['Zhang San']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.get('creatorIds')).toBe('12');
      expect(last.has('mineScope')).toBe(false);
    });
    expect(window.localStorage.getItem('autowonder.workitems.scope')).toBe('ALL');
  });

  it('combines creator and created-time conditions in one query', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useMembersServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    typeDate(dialog, 'Start date', '2026-10-01');
    typeDate(dialog, 'End date', '2026-10-10');
    await selectCreators(dialog, ['Zhang San']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.get('creatorIds')).toBe('12');
      expect(last.get('createdFrom')).toBe(FROM);
      expect(last.get('createdTo')).toBe(TO);
    });
  });

  it('drops creatorIds from subsequent queries when the creator tag is cleared', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useMembersServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await selectCreators(dialog, ['Zhang San']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));
    await waitFor(() => expect(requests.at(-1)?.get('creatorIds')).toBe('12'));

    await userEvent.click(screen.getByTestId('workitem-creator-filter-clear'));

    await waitFor(() => expect(requests.at(-1)?.has('creatorIds')).toBe(false));
    expect(screen.queryByTestId('workitem-creator-filter-tag')).not.toBeInTheDocument();
  });
});

// Delivery squad advanced filter (work item #57510): multi-select acts as OR and ANDs with creator and other conditions;
// the table, every kanban column and the "Awaiting my decision" summary column share the same squadIds / unassignedSquad.
describe('WorkitemListPage delivery squad advanced filter', () => {
  const ROWS = [
    { id: 61, title: 'Range work item 1', workType: 'REQ', statusName: 'New', statusCategory: 'NEW', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-10-03T02:00:00Z', gmtModified: '2026-10-03T02:00:00Z' },
    { id: 62, title: 'Range work item 2', workType: 'REQ', statusName: 'In Development', statusCategory: 'IN_PROGRESS', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-10-05T02:00:00Z', gmtModified: '2026-10-05T02:00:00Z' },
  ];

  const SQUADS = [
    { id: 11, name: 'Delivery squad 1', description: '', memberCount: 1, gmtCreate: '2026-01-01' },
    { id: 12, name: 'Delivery squad 2', description: '', memberCount: 1, gmtCreate: '2026-01-02' },
  ];

  function useRecordingServer(requests: URLSearchParams[]) {
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData(ROWS, 25) });
    }));
    server.use(http.get('/api/squads', () => HttpResponse.json({
      success: true, code: '0', message: '', data: SQUADS, traceId: null,
    })));
  }

  async function openAdvancedFilter() {
    await userEvent.click(screen.getByRole('button', { name: /Advanced filters/ }));
    return screen.findByRole('dialog');
  }

  async function selectSquads(dialog: HTMLElement, labels: string[]) {
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Squad' }));
    for (const label of labels) {
      const option = (await screen.findAllByText(label))
        .find((element) => element.classList.contains('ant-select-item-option-content'));
      expect(option).toBeTruthy();
      await userEvent.click(option!);
    }
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('sends squadIds to the table and to every kanban status column', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await selectSquads(dialog, ['Delivery squad 1', 'Delivery squad 2']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      expect(requests.some(q => q.get('size') === '10' && q.get('squadIds') === '11,12')).toBe(true);
      expect(requests.at(-1)?.get('page')).toBe('1');
    });

    await userEvent.click(screen.getByLabelText('Kanban view'));
    await waitFor(() => {
      for (const category of ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']) {
        expect(requests.some(q => q.get('statusCategory') === category
          && q.get('squadIds') === '11,12')).toBe(true);
      }
    });
  });

  it('sends unassignedSquad to the pending-decision summary column', async () => {
    useAuthStore.getState().setUser({ id: 42, username: 'zhangsan', nickname: 'Zhang San', email: '' });
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await selectSquads(dialog, ['Unassigned squad']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      expect(requests.some(q => q.get('pendingDecisionOnly') === 'true'
        && q.get('unassignedSquad') === 'true')).toBe(true);
      expect(requests.every(q => !q.has('squadIds'))).toBe(true);
    });
  });

  it('drops the squad filter from subsequent queries when the tag is cleared', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await selectSquads(dialog, ['Delivery squad 1']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));
    await waitFor(() => expect(requests.at(-1)?.get('squadIds')).toBe('11'));

    await userEvent.click(screen.getByTestId('workitem-squad-filter-clear'));

    await waitFor(() => expect(requests.at(-1)?.has('squadIds')).toBe(false));
    expect(screen.queryByTestId('workitem-squad-filter-tag')).not.toBeInTheDocument();
  });
});

// Tag logic conditions (work item #56796): conditions serialize into the tagConditions parameter and AND with the top-level single tag and other filters overall;
// the table, every kanban column and the "Awaiting my decision" column share the same conditions, and closing one summary narrows the requests accordingly.
describe('WorkitemListPage tag logic condition advanced filter', () => {
  const FROM = dayjs('2026-10-01').startOf('day').toDate().toISOString();
  const TO = dayjs('2026-10-10').startOf('day').add(1, 'day').toDate().toISOString();

  const ROWS = [
    { id: 61, title: 'Range work item 1', workType: 'REQ', statusName: 'New', statusCategory: 'NEW', priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, version: 1, gmtCreate: '2026-10-03T02:00:00Z', gmtModified: '2026-10-03T02:00:00Z' },
    { id: 62, title: 'Range work item 2', workType: 'REQ', statusName: 'In Development', statusCategory: 'IN_PROGRESS', priority: 2, assigneeType: 'AGENT', assigneeRef: 5, assigneeName: 'Code Assistant', version: 1, gmtCreate: '2026-10-05T02:00:00Z', gmtModified: '2026-10-05T02:00:00Z' },
  ];

  const TAG_OPTIONS = ['frontend', 'backend', 'P1'];

  const MEMBERS = [
    { userId: 12, username: 'zhangsan', email: 'zhangsan@example.com', nickname: 'Zhang San', joinedAt: '2026-01-01', owner: false, accessLevel: 'READ_WRITE', identityTags: [], roleId: 12, roleCode: 'READ_WRITE', roleName: null, readOnlyDomains: [] },
  ];

  function useRecordingServer(requests: URLSearchParams[]) {
    server.use(http.get('/api/workitems', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData(ROWS, 25) });
    }));
  }

  function useTagOptionsServer() {
    server.use(http.get('/api/workitems/tag-options', () => HttpResponse.json({
      success: true, code: '0', message: '', data: TAG_OPTIONS, traceId: null,
    })));
  }

  function useMembersServer() {
    server.use(http.get('/api/workspaces/current/members', () => HttpResponse.json({
      success: true, code: '0', message: '', data: MEMBERS, traceId: null,
    })));
  }

  async function openAdvancedFilter() {
    await userEvent.click(screen.getByRole('button', { name: /Advanced filters/ }));
    return screen.findByRole('dialog');
  }

  /** Date entry follows antd's own test style: open the panel, change the input value and press Enter to submit, avoiding reliance on calendar cells. */
  function typeDate(dialog: HTMLElement, placeholder: string, value: string) {
    const input = within(dialog).getByPlaceholderText(placeholder);
    fireEvent.mouseDown(input);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
  }

  /** Only click options in the currently visible dropdown, so leftover hidden options from multiple condition selectors do not interfere. */
  async function pickOption(label: string) {
    const dropdown = document.querySelector<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    expect(dropdown).toBeTruthy();
    const option = (await within(dropdown!).findAllByText(label))
      .find((element) => element.classList.contains('ant-select-item-option-content'));
    expect(option).toBeTruthy();
    await userEvent.click(option!);
  }

  async function addTagCondition(dialog: HTMLElement, rowId: number, tags: string[]) {
    await userEvent.click(within(dialog).getByRole('button', { name: /Add condition/ }));
    const row = await within(dialog).findByTestId(`workitem-tag-condition-row-${rowId}`);
    await userEvent.click(within(row).getAllByRole('combobox')[1]);
    for (const tag of tags) await pickOption(tag);
  }

  async function selectCreators(dialog: HTMLElement, labels: string[]) {
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Creator' }));
    for (const label of labels) await pickOption(label);
  }

  function tagConditionsOf(query: URLSearchParams) {
    const raw = query.get('tagConditions');
    return raw ? JSON.parse(raw) : null;
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('sends the serialized tag conditions to the table and every kanban status column', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useTagOptionsServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await addTagCondition(dialog, 1, ['frontend', 'P1']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.get('page')).toBe('1');
      expect(tagConditionsOf(last)).toEqual([{ op: 'AND', tags: ['frontend', 'P1'] }]);
    });

    await userEvent.click(screen.getByLabelText('Kanban view'));
    await waitFor(() => {
      for (const category of ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']) {
        expect(requests.some(q => q.get('statusCategory') === category
          && JSON.stringify(tagConditionsOf(q)) === JSON.stringify([{ op: 'AND', tags: ['frontend', 'P1'] }]))).toBe(true);
      }
    });
  });

  it('sends the same tag conditions to the pending-decision summary column', async () => {
    useAuthStore.getState().setUser({ id: 42, username: 'zhangsan', nickname: 'Zhang San', email: '' });
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useTagOptionsServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await addTagCondition(dialog, 1, ['frontend']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      expect(requests.some(q => q.get('pendingDecisionOnly') === 'true'
        && JSON.stringify(tagConditionsOf(q)) === JSON.stringify([{ op: 'AND', tags: ['frontend'] }]))).toBe(true);
    });
  });

  it('combines tag conditions with the top-level tag, created time and creators', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useTagOptionsServer();
    useMembersServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const tagInput = screen.getByPlaceholderText('Filter by tag');
    await userEvent.type(tagInput, 'free-tag');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(requests.some(q => q.get('tag') === 'free-tag')).toBe(true));

    const dialog = await openAdvancedFilter();
    typeDate(dialog, 'Start date', '2026-10-01');
    typeDate(dialog, 'End date', '2026-10-10');
    await selectCreators(dialog, ['Zhang San']);
    await addTagCondition(dialog, 1, ['frontend']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => {
      const last = requests.at(-1)!;
      expect(last.get('tag')).toBe('free-tag');
      expect(last.get('createdFrom')).toBe(FROM);
      expect(last.get('createdTo')).toBe(TO);
      expect(last.get('creatorIds')).toBe('12');
      expect(tagConditionsOf(last)).toEqual([{ op: 'AND', tags: ['frontend'] }]);
    });
  });

  it('drops only the cleared tag condition from subsequent queries', async () => {
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    const requests: URLSearchParams[] = [];
    useRecordingServer(requests);
    useTagOptionsServer();
    renderPage();
    await screen.findByText('Range work item 1');

    const dialog = await openAdvancedFilter();
    await addTagCondition(dialog, 1, ['frontend']);
    await addTagCondition(dialog, 2, ['backend']);
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => expect(tagConditionsOf(requests.at(-1)!)).toEqual([
      { op: 'AND', tags: ['frontend'] },
      { op: 'AND', tags: ['backend'] },
    ]));

    await userEvent.click(screen.getByTestId('workitem-tag-condition-clear-1'));

    await waitFor(() => expect(tagConditionsOf(requests.at(-1)!)).toEqual([{ op: 'AND', tags: ['backend'] }]));
    expect(screen.getAllByTestId('workitem-tag-condition-tag')).toHaveLength(1);
  });
});


describe('WorkitemListPage work item tags', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    message.destroy();
    useAuthStore.getState().clear();
  });

  it('shows tags in the table and filters by a suggested tag', async () => {
    const requests: URLSearchParams[] = [];
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    server.use(
      http.get('/api/workitems/tag-options', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: ['release', 'online'],
      })),
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: pageData([{
            id: 900, title: 'Tagged work item', workType: 'REQ', statusCategory: 'IN_PROGRESS', statusName: 'In Development',
            priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, tags: ['release', 'backend'],
            version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
          }]),
        });
      }),
    );

    renderPage();
    await screen.findByText('Tagged work item');
    const cell = screen.getByTestId('workitem-tags-cell-900');
    expect(within(cell).getByText('release')).toBeInTheDocument();
    expect(within(cell).getByText('backend')).toBeInTheDocument();

    const tagInput = screen.getByPlaceholderText('Filter by tag');
    await userEvent.click(tagInput);
    await userEvent.type(tagInput, 'onl');
    await userEvent.click(await screen.findByText('online', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(requests.some((query) => query.get('tag') === 'online')).toBe(true));
    expect(tagInput).toHaveValue('online');
  });

  it('shows tags on kanban cards', async () => {
    server.use(http.get('/api/workitems', ({ request }) => {
      const category = new URL(request.url).searchParams.get('statusCategory');
      const list = category === 'IN_PROGRESS' ? [{
        id: 901, title: 'Kanban tagged work item', workType: 'REQ', statusCategory: 'IN_PROGRESS', statusName: 'In Development',
        priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, tags: ['release', 'online', 'backend'],
        version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
      }] : [];
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData(list) });
    }));

    renderPage();
    const card = await screen.findByTestId('workitem-card-901');
    expect(within(card).getByText('release')).toBeInTheDocument();
    expect(within(card).getByText('online')).toBeInTheDocument();
    expect(within(card).getByTestId('workitem-tags-overflow')).toHaveTextContent('+1');
  });

  it('shows three tags plus an overflow counter in the table column', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE', readOnlyDomains: [] });
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    server.use(
      http.get('/api/workitems/tag-options', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: ['Tag one'],
      })),
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData([{
          id: 910, title: 'Multi-tag work item', workType: 'REQ', statusCategory: 'IN_PROGRESS', statusName: 'In Development',
          priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null,
          tags: ['Tag one', 'Tag two', 'Tag three', 'Tag four'],
          version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
        }]),
      })),
    );

    renderPage();
    await screen.findByText('Multi-tag work item');
    const cell = screen.getByTestId('workitem-tags-cell-910');
    expect(within(cell).getByText('Tag one')).toBeInTheDocument();
    expect(within(cell).getByText('Tag two')).toBeInTheDocument();
    expect(within(cell).getByText('Tag three')).toBeInTheDocument();
    expect(within(cell).queryByText('Tag four')).not.toBeInTheDocument();
    expect(within(cell).getByTestId('workitem-tags-overflow')).toHaveTextContent('+1');
  });

  it('prompts read-only members instead of opening the writable tag editor', async () => {
    useAuthStore.setState({ accessLevel: 'READ_ONLY', readOnlyDomains: [] });
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    server.use(
      http.get('/api/workitems/tag-options', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: ['release'],
      })),
      http.get('/api/workitems', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: pageData([{
          id: 911, title: 'Read-only tagged work item', workType: 'REQ', statusCategory: 'IN_PROGRESS', statusName: 'In Development',
          priority: 2, assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, tags: ['release'],
          version: 1, gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
        }]),
      })),
    );

    renderPage();
    await screen.findByText('Read-only tagged work item');
    const cell = screen.getByTestId('workitem-tags-cell-911');
    expect(within(cell).queryByRole('button', { name: 'Edit tags' })).not.toBeInTheDocument();

    await userEvent.click(within(cell).getByText('release'));

    expect(await screen.findByText(/Edit tags requires Read and write access/)).toBeInTheDocument();
    expect(screen.queryByTestId('workitem-tags-editor')).not.toBeInTheDocument();
  });

  it('keeps free-text tag filtering usable when suggestions fail to load', async () => {
    const requests: URLSearchParams[] = [];
    window.localStorage.setItem('autowonder.workitems.view', 'table');
    server.use(
      http.get('/api/workitems/tag-options', () => HttpResponse.json(
        { success: false, code: '50000', message: 'boom', traceId: null, data: null },
        { status: 500 },
      )),
      http.get('/api/workitems', ({ request }) => {
        requests.push(new URL(request.url).searchParams);
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData([]) });
      }),
    );

    renderPage();
    expect(await screen.findByTestId('workitem-tag-options-error')).toHaveTextContent('Could not load tag suggestions');

    const tagInput = screen.getByPlaceholderText('Filter by tag');
    await userEvent.type(tagInput, 'free-tag');
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(requests.some((query) => query.get('tag') === 'free-tag')).toBe(true));
  });
});

describe('WorkitemListPage table status transitions', () => {
  function transitionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 61, title: 'Transition work item', workType: 'REQ', statusName: 'New', statusCategory: 'NEW',
      statusNodeId: 20, templateId: 10, version: 3, priority: 2,
      assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null,
      gmtCreate: '2026-07-01', gmtModified: '2026-07-01',
      ...overrides,
    };
  }

  const templateDetail = {
    id: 10, workType: 'REQ', name: 'Default flow', isDefault: true,
    nodes: [
      { id: 20, templateId: 10, code: 'TODO', name: 'New', category: 'INIT', sort: 1 },
      { id: 22, templateId: 10, code: 'DONE', name: 'Done', category: 'DONE', sort: 2 },
      { id: 21, templateId: 10, code: 'DOING', name: 'In Development', category: 'IN_PROGRESS', sort: 3 },
    ],
    transitions: [{ id: 1, templateId: 10, fromNodeId: 20, toNodeId: 21, name: 'Start development' }],
  };

  function listResponse(row: unknown) {
    return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: pageData([row]) });
  }

  async function openTable() {
    renderPage();
    await userEvent.click(await screen.findByLabelText('Table view'));
    return screen.findByTestId('workitem-status-61');
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('picks a candidate, confirms again, then submits with fromNodeId + expectedVersion and refreshes the list', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    const submitted = vi.fn();
    let current = transitionRow();
    server.use(
      http.get('/api/workitems', () => listResponse(current)),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: templateDetail })),
      http.post('/api/workitems/61/transition', async ({ request }) => {
        submitted(await request.json());
        current = { ...current, statusNodeId: 21, statusName: 'In Development', version: 4 };
        return HttpResponse.json({ success: true, data: current });
      }),
    );

    const tag = await openTable();
    await userEvent.click(tag);

    const recommended = await screen.findByTestId('workitem-transition-target-21');
    expect(screen.getAllByTestId(/^workitem-transition-target-/).map((el) => el.getAttribute('data-testid')))
      .toEqual(['workitem-transition-target-21', 'workitem-transition-target-22']);
    expect(within(recommended).getByText('Recommended')).toBeInTheDocument();

    await userEvent.click(recommended);
    const confirm = await screen.findByTestId('workitem-transition-confirm');
    expect(confirm).toHaveTextContent('New');
    expect(confirm).toHaveTextContent('In Development');

    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(submitted).toHaveBeenCalledWith({ toNodeId: 21, fromNodeId: 20, expectedVersion: 3 }));
    await waitFor(() => expect(screen.getByTestId('workitem-transition-confirm')).not.toBeVisible());
    await waitFor(() => expect(screen.getByTestId('workitem-status-61')).toHaveTextContent('In Development'));
  });

  it('the status tag opens with keyboard Enter/Space and can be toggled closed again', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow())),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: templateDetail })),
    );

    const tag = await openTable();
    fireEvent.keyDown(tag, { key: 'Enter' });
    expect(await screen.findByTestId('workitem-transition-candidates')).toBeInTheDocument();

    fireEvent.keyDown(tag, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('workitem-transition-candidates')).not.toBeVisible());

    fireEvent.keyDown(tag, { key: ' ' });
    await waitFor(() => expect(screen.getByTestId('workitem-transition-candidates')).toBeVisible());

    await userEvent.click(tag);
    await waitFor(() => expect(screen.getByTestId('workitem-transition-candidates')).not.toBeVisible());
  });

  it('the status tag of a workitem without a status workflow is not clickable and explains why', async () => {
    const templateRequests = vi.fn();
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow({ templateId: null, statusNodeId: null }))),
      http.get('/api/status-templates/:id', () => {
        templateRequests();
        return HttpResponse.json({ success: true, data: templateDetail });
      }),
    );

    const tag = await openTable();
    expect(tag).not.toHaveAttribute('role', 'button');
    await userEvent.hover(tag);
    expect(await screen.findByText('This work item has no status workflow and cannot be transitioned.')).toBeInTheDocument();

    await userEvent.click(tag);
    expect(templateRequests).not.toHaveBeenCalled();
    expect(screen.queryByTestId('workitem-transition-confirm')).not.toBeInTheDocument();
  });

  it('reports no transitionable status when the template has no other nodes', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow())),
      http.get('/api/status-templates/10', () => HttpResponse.json({
        success: true,
        data: { ...templateDetail, nodes: [templateDetail.nodes[0]], transitions: [] },
      })),
    );

    const tag = await openTable();
    await userEvent.click(tag);
    expect(await screen.findByText('This template has no other status to transition to.')).toBeInTheDocument();
  });

  it('shows a loading state first when opening the candidate list', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow())),
      http.get('/api/status-templates/10', async () => {
        await delay('infinite');
        return HttpResponse.json({ success: true, data: templateDetail });
      }),
    );

    const tag = await openTable();
    await userEvent.click(tag);
    expect(await screen.findByTestId('workitem-transition-loading')).toBeInTheDocument();
  });

  it('prompts a refresh on version conflict and keeps the original status without writing', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    const submitted = vi.fn();
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow())),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: templateDetail })),
      http.post('/api/workitems/61/transition', async ({ request }) => {
        submitted(await request.json());
        return HttpResponse.json({ success: false, code: '13005', message: 'Work item has changed. Try again', traceId: null, data: null });
      }),
    );

    const tag = await openTable();
    await userEvent.click(tag);
    await userEvent.click(await screen.findByTestId('workitem-transition-target-21'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('This work item has changed and the list was refreshed. Choose the target status again.')).toBeInTheDocument();
    expect(submitted).toHaveBeenCalledWith({ toNodeId: 21, fromNodeId: 20, expectedVersion: 3 });
    await waitFor(() => expect(screen.getByTestId('workitem-transition-confirm')).not.toBeVisible());
    expect(screen.getByTestId('workitem-status-61')).toHaveTextContent('New');
  });

  it('shows the server error message for other failure reasons', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow())),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: templateDetail })),
      http.post('/api/workitems/61/transition', () => HttpResponse.json(
        { success: false, code: '50000', message: 'Status service unavailable', traceId: null, data: null },
        { status: 500 },
      )),
    );

    const tag = await openTable();
    await userEvent.click(tag);
    await userEvent.click(await screen.findByTestId('workitem-transition-target-21'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('Status service unavailable')).toBeInTheDocument();
  });

  it('lets an out-of-template transition through and shows the server warning', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    let current = transitionRow();
    server.use(
      http.get('/api/workitems', () => listResponse(current)),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: templateDetail })),
      http.post('/api/workitems/61/transition', () => {
        current = { ...current, statusNodeId: 22, statusName: 'Done', version: 4, transitionWarning: 'This transition is outside the template recommendations.' };
        return HttpResponse.json({ success: true, data: current });
      }),
    );

    const tag = await openTable();
    await userEvent.click(tag);
    await userEvent.click(await screen.findByTestId('workitem-transition-target-22'));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('This transition is outside the template recommendations.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('workitem-status-61')).toHaveTextContent('Done'));
  });

  it('read-only members cannot open the transition candidates', async () => {
    useAuthStore.setState({ accessLevel: 'READ_ONLY' });
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow())),
      http.get('/api/status-templates/10', () => HttpResponse.json({ success: true, data: templateDetail })),
    );

    const tag = await openTable();
    await userEvent.click(tag);

    expect(await screen.findByText(/Change work item status requires Read and write access/)).toBeInTheDocument();
    expect(screen.queryByTestId('workitem-transition-candidates')).not.toBeInTheDocument();
  });

  it('the kanban card watch entry issues /watch and refreshes the list', async () => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
    const requests: string[] = [];
    server.use(
      http.get('/api/workitems', () => listResponse(transitionRow({ id: 65, title: 'Kanban watch work item', watched: false }))),
      http.post('/api/workitems/:id/watch', ({ request }) => {
        requests.push(new URL(request.url).pathname);
        return HttpResponse.json({ success: true, data: { workitemId: 65, watched: true, watcherCount: 1 } });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByTestId('workitem-card-watch-65'));

    await waitFor(() => expect(requests).toEqual(['/api/workitems/65/watch']));
  });
});
