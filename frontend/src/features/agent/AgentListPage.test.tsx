import { i18n } from '@/shared/i18n';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { createMemoryRouter, RouterProvider, MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { AgentListPage } from './AgentListPage';
import { AgentsHubPage } from './AgentsHubPage';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/agents']}>
        <Routes>
          <Route path="/agents" element={<AgentListPage />} />
          <Route path="/agents/:id" element={<div>Agent detail route</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AgentListPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    window.localStorage.removeItem('autowonder.agents.view');
    vi.restoreAllMocks();
  });

  it('renders compact agent cards with usage and executor status', async () => {
    server.use(
      http.get('/api/agents', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{
            id: 1,
            name: 'Alpha',
            avatarUrl: null,
            status: 'ONLINE',
            onlineVersionId: null,
            editingVersionId: null,
            latestVersionNo: 2,
            version: 1,
            gmtCreate: '2026-07-01',
            roleName: '前端开发工程师',
            roleCode: 'FRONTEND_DEV',
            executorOnlineCount: 1,
            executorTotalCount: 2,
            skillCount: 3,
            memoryCount: 4,
            repoPermCount: 5,
          }],
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(screen.getAllByText('In use').length).toBeGreaterThan(0);
    expect(screen.getByText('Frontend developer')).toBeInTheDocument();
    expect(screen.getByText('1/2 online')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Skills')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('Memories')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('Repository')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps create visible but does not navigate for a read-only member', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );
    // The create button sits at the right of the Agents tab toolbar (prototype 06); in read-only mode clicking it only reports a permission error without navigating.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/agents']}>
          <Routes>
            <Route path="/agents" element={<AgentsHubPage />} />
            <Route path="/agents/new" element={<div>Create agent route</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await screen.findByText('No agents');
    expect(screen.getAllByRole('button', { name: /Create/ })).toHaveLength(1);
    const create = screen.getByRole('button', { name: /Create an agent/ });
    expect(create.closest('.aw-toolbar')).not.toBeNull();
    await userEvent.click(create);

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Create an agent requires Read and write access.');
    expect(screen.queryByText('Create agent route')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Configuration guide' })).not.toBeInTheDocument();
  });

  it('shows the bound SDLC and one accessible detail link per card', async () => {
    server.use(
      http.get('/api/agents', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{
            id: 1,
            name: 'Alpha',
            avatarUrl: null,
            status: 'ONLINE',
            onlineVersionId: null,
            editingVersionId: null,
            latestVersionNo: 2,
            version: 1,
            gmtCreate: '2026-07-01',
            roleName: '前端开发工程师',
            roleCode: 'FRONTEND_DEV',
            executorOnlineCount: 1,
            executorTotalCount: 2,
            skillCount: 3,
            memoryCount: 4,
            repoPermCount: 5,
          }],
        });
      }),
    );
    renderPage();
    await screen.findByText('Alpha');

    expect(document.querySelector('.agent-card-sdlc')).toHaveTextContent('Not bound');

    const detailLink = screen.getByRole('link', { name: 'View details and configuration for Alpha' });
    expect(detailLink).toHaveAttribute('href', '/agents/1');
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('navigates to agent detail page when clicking the card', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{
            id: 1,
            name: 'Alpha',
            avatarUrl: null,
            status: 'ONLINE',
            onlineVersionId: null,
            editingVersionId: null,
            latestVersionNo: 2,
            version: 1,
            gmtCreate: '2026-07-01',
            roleName: '前端开发工程师',
            roleCode: 'FRONTEND_DEV',
            executorOnlineCount: 1,
            executorTotalCount: 2,
            skillCount: 3,
            memoryCount: 4,
            repoPermCount: 5,
          }],
        });
      }),
    );
    renderPage();

    await user.click(await screen.findByRole('link', { name: 'View details and configuration for Alpha' }));

    expect(await screen.findByText('Agent detail route')).toBeInTheDocument();
  });

  it('defaults to the standard tab and requests kind=STANDARD', async () => {
    const kinds: (string | null)[] = [];
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [], total: 0, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/agents', ({ request }) => {
        kinds.push(new URL(request.url).searchParams.get('kind'));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] });
      }),
    );
    renderPage();
    expect(await screen.findByRole('radio', { name: 'Standard agents' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Platform agents' })).toBeInTheDocument();
    await screen.findByText('No agents');
    expect(kinds).toContain('STANDARD');
  });

  it('switches to the platform tab, requests kind=PLATFORM and shows the platform badge', async () => {
    const user = userEvent.setup();
    const kinds: (string | null)[] = [];
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [], total: 0, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/agents', ({ request }) => {
        const kind = new URL(request.url).searchParams.get('kind');
        kinds.push(kind);
        const data = kind === 'PLATFORM'
          ? [{
              id: 9,
              name: 'Chief of Staff',
              avatarUrl: null,
              status: 'ONLINE',
              kind: 'PLATFORM',
              onlineVersionId: 5,
              editingVersionId: null,
              latestVersionNo: 1,
              version: 1,
              gmtCreate: '2026-09-04',
              roleName: 'Platform assistant',
              roleCode: 'chief_of_staff',
              executorOnlineCount: 0,
              executorTotalCount: 0,
              skillCount: 0,
              memoryCount: 0,
              repoPermCount: 0,
            }]
          : [];
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
      }),
    );
    renderPage();
    await user.click(await screen.findByText('Platform agents'));
    expect(await screen.findByText('Chief of Staff')).toBeInTheDocument();
    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(kinds).toContain('PLATFORM');
    expect(screen.queryByRole('button', { name: /Create/ })).not.toBeInTheDocument();
  });

  function useSquadsAndAgents(agents: unknown[]) {
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 7, name: 'Squad A' }, { id: 8, name: 'Squad B' }], total: 2, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: agents,
      })),
    );
  }

  function agentRow(id: number, name: string, squadIds?: number[] | null, squadNames?: string[] | null) {
    return {
      id, name, status: 'ONLINE', roleName: '前端开发工程师', version: 1, latestVersionNo: 1,
      gmtCreate: '2026-07-01', squadIds, squadNames,
    };
  }

  it('tags each agent card with its squads and marks unaffiliated ones', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'list');
    useSquadsAndAgents([
      agentRow(1, 'Alpha', [7, 8], ['Squad A', 'Squad B']),
      agentRow(2, 'Beta', [], []),
    ]);

    renderPage();

    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Squad A' })).toHaveAttribute('href', '/squads?squadId=7');
    expect(screen.getByRole('link', { name: 'Squad B' })).toHaveAttribute('href', '/squads?squadId=8');
    expect(screen.getByText('Ungrouped')).toBeInTheDocument();
  });

  it('re-requests the list with the selected squad ids comma joined', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 7, name: 'Squad A' }, { id: 8, name: 'Squad B' }], total: 2, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/agents', ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [agentRow(1, 'Alpha', [7], ['Squad A'])],
        });
      }),
    );

    renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
    await user.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(seen.some((query) => query.includes('squadIds=7'))).toBe(true));
    // axios' default array form (`squadIds[]=7`) is not bindable by Spring's @RequestParam List<Long>.
    expect(seen.some((query) => query.includes('squadIds%5B%5D'))).toBe(false);
  });

  it('opens grouped by default, buckets agents by squad and keeps unaffiliated ones visible', async () => {
    useSquadsAndAgents([
      agentRow(1, 'Alpha', [7], ['Squad A']),
      agentRow(2, 'Beta', [8], ['Squad B']),
      agentRow(3, 'Gamma', null, null),
    ]);

    const { container } = renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    await waitFor(() => expect(container.querySelectorAll('.agent-squad-group-header')).toHaveLength(3));
    const headers = [...container.querySelectorAll('.agent-squad-group-header')]
      .map((header) => header.textContent ?? '');
    expect(headers[0]).toContain('Squad A');
    expect(headers[1]).toContain('Squad B');
    expect(headers[2]).toContain('Ungrouped');
    expect(headers[2]).toContain('1 agent');
    // An agent in two squads shows up under both, so no group looks empty and none is dropped.
    expect(screen.getByText('Gamma')).toBeInTheDocument();
  });

  it('collapses and expands a squad group from its keyboard-operable header', async () => {
    const user = userEvent.setup();
    useSquadsAndAgents([agentRow(1, 'Alpha', [7], ['Squad A'])]);

    renderPage();
    await screen.findByText('Alpha');

    const toggle = screen.getByRole('button', { name: 'Collapse group' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'agent-group-body-squad-7');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(screen.queryByText('Alpha')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Expand group' }));
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    // The header row itself is clickable too, not only the toggle button.
    // zh-CN plural rules always select the "_other" form, so count=1 renders "1 agents".
    await user.click(screen.getByText('1 agents'));
    await waitFor(() => expect(screen.queryByText('Alpha')).not.toBeInTheDocument());
  });

  it('restores the stored flat list view and persists every toggle', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('autowonder.agents.view', 'list');
    useSquadsAndAgents([
      agentRow(1, 'Alpha', [7], ['Squad A']),
      agentRow(2, 'Beta', [8], ['Squad B']),
      agentRow(3, 'Gamma', null, null),
    ]);

    const { container } = renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(container.querySelectorAll('.agent-squad-group-header')).toHaveLength(0);
    // The list view is now a table and no longer renders pagination.
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.queryByText('3 records')).not.toBeInTheDocument();

    await user.click(screen.getByText('Grouped'));

    await waitFor(() => expect(container.querySelectorAll('.agent-squad-group-header')).toHaveLength(3));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('autowonder.agents.view')).toBe('grouped');

    await user.click(screen.getByText('List'));

    await waitFor(() => expect(container.querySelectorAll('.agent-squad-group-header')).toHaveLength(0));
    expect(window.localStorage.getItem('autowonder.agents.view')).toBe('list');
  });

  it('renders ID first, combined name/role, short executor text and an accessible detail icon', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'list');
    useSquadsAndAgents([agentRow(1, 'Alpha', [7], ['Squad A'])]);

    renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    const headerCells = [...screen.getAllByRole('columnheader')].map((cell) => cell.textContent ?? '');
    expect(headerCells[0]).toBe('ID');
    expect(headerCells[1]).toBe('Name / Role');
    expect(headerCells).not.toContain('Role');
    expect(headerCells).not.toContain('Created at');
    expect(headerCells[headerCells.length - 1]).toBe('Actions');
    expect(screen.getByText('Alpha').closest('td')).toContainElement(screen.getByText('前端开发工程师'));

    // The table executor column omits the "Executor" prefix; the card view's full copy is unaffected.
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.queryByText('Executor offline')).not.toBeInTheDocument();
    const detail = screen.getByRole('button', { name: 'View details and configuration for Alpha' });
    expect(detail.querySelector('[data-glyph="eye"]')).not.toBeNull();
    expect(detail).toHaveTextContent('');
    await userEvent.click(detail);
    expect(await screen.findByText('Agent detail route')).toBeInTheDocument();
  });

  it('filters the table server-side by the selected status', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('autowonder.agents.view', 'list');
    const seen: string[] = [];
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [], total: 0, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/agents', ({ request }) => {
        const params = new URL(request.url).searchParams;
        seen.push(`status=${params.get('status')}`);
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [agentRow(1, 'Alpha', [7], ['Squad A'])],
        });
      }),
    );

    renderPage();
    expect(await screen.findByRole('table')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Filter by status' }));
    await user.click(await screen.findByText('In use', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(seen.some((entry) => entry === 'status=ONLINE')).toBe(true));
    // The grouped view shares the same filters: after switching to grouped the status filter remains and keeps its selected value.
    await user.click(screen.getByText('Grouped'));
    expect(screen.getByRole('combobox', { name: 'Filter by status' })).toBeInTheDocument();
    expect(seen[seen.length - 1]).toBe('status=ONLINE');
  });

  it('searches name and ID across all loaded pages without adding API query parameters', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'list');
    const requests: URLSearchParams[] = [];
    const agents = Array.from({ length: 101 }, (_, index) => agentRow(index + 1, `Worker ${index + 1}`));
    agents[100] = agentRow(101, 'Beyond First Page');
    server.use(http.get('/api/agents', ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      const page = Number(params.get('page'));
      return HttpResponse.json({ success: true, data: agents.slice((page - 1) * 100, page * 100) });
    }));
    renderPage();
    await screen.findByText('Beyond First Page');
    expect(requests.map(params => params.get('page'))).toEqual(['1', '2']);
    expect(requests.every(params => params.get('size') === '100')).toBe(true);
    const input = screen.getByRole('textbox', { name: 'Search by name or ID' });
    fireEvent.change(input, { target: { value: '  bEyOnD  ' } });
    expect(screen.getByText('Beyond First Page')).toBeInTheDocument();
    expect(screen.queryByText('Worker 1')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: '101' } });
    expect(screen.getByText('Beyond First Page')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'missing' } });
    expect(screen.getByText('No matching agents')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByText('Worker 1')).toBeInTheDocument();
    expect(requests).toHaveLength(2);
    expect(requests.every(params => !params.has('search') && !params.has('roleCode'))).toBe(true);
  });

  it('combines name search with canonical role filtering and applies the same filters to grouped cards', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'list');
    useSquadsAndAgents([
      { ...agentRow(1, 'Alpha Frontend'), roleCode: 'FRONTEND_DEV' },
      { ...agentRow(2, 'Alpha Backend'), roleCode: 'BACKEND_DEV' },
      { ...agentRow(3, 'Beta Frontend'), roleCode: 'FRONTEND_DEV' },
    ]);
    renderPage();
    await screen.findByText('Alpha Frontend');
    await userEvent.type(screen.getByRole('textbox', { name: 'Search by name or ID' }), 'Alpha');
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by role' }));
    expect(document.querySelectorAll('.ant-select-item-option-content')).toHaveLength(14);
    await userEvent.click(screen.getByText('Frontend developer', { selector: '.ant-select-item-option-content' }));
    expect(screen.getByText('Alpha Frontend')).toBeInTheDocument();
    expect(screen.queryByText('Alpha Backend')).not.toBeInTheDocument();
    expect(screen.queryByText('Beta Frontend')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText('Grouped'));
    expect(screen.getByText('Alpha Frontend')).toBeInTheDocument();
    expect(screen.queryByText('Alpha Backend')).not.toBeInTheDocument();
    expect(screen.queryByText('Beta Frontend')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Search by name or ID' })).toHaveValue('Alpha');
    expect(screen.getByRole('combobox', { name: 'Filter by role' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    expect(localStorage.getItem('autowonder.agents.view')).toBe('grouped');
    await userEvent.click(screen.getByText('List'));
    expect(screen.getByRole('textbox', { name: 'Search by name or ID' })).toHaveValue('Alpha');
    expect(screen.queryByText('Alpha Backend')).not.toBeInTheDocument();
  });

  it('offers view, edit and delete row operations, hiding delete for in-use agents', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('autowonder.agents.view', 'list');
    const deleted: string[] = [];
    useSquadsAndAgents([
      agentRow(1, 'Alpha'),
      { ...agentRow(2, 'Draft'), status: 'OFFLINE' },
      { ...agentRow(3, 'Pending'), status: 'PENDING_REVIEW' },
    ]);
    server.use(http.delete('/api/agents/:id', ({ params }) => {
      deleted.push(String(params.id));
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
    }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/agents']}>
          <Routes>
            <Route path="/agents" element={<AgentListPage />} />
            <Route path="/agents/:id/edit" element={<div>Edit agent route</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('3 agents · 1 in use · 1 pending review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Alpha' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete Alpha' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Pending' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete Draft' }));
    await user.click(await screen.findByRole('button', { name: 'Confirm deletion' }));
    await waitFor(() => expect(deleted).toEqual(['2']));

    await user.click(screen.getByRole('button', { name: 'Edit Alpha' }));
    expect(await screen.findByText('Edit agent route')).toBeInTheDocument();
  });

  it('filters authored custom roles by code or missing-code name without conflating them', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'list');
    useSquadsAndAgents([
      { ...agentRow(1, 'Coded'), roleCode: 'CUSTOM', roleName: '<b>Custom role</b>' },
      { ...agentRow(2, 'Uncoded'), roleCode: null, roleName: 'CUSTOM' },
      { ...agentRow(3, 'No role'), roleCode: null, roleName: null },
    ]);
    renderPage();
    await screen.findByText('Coded');
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by role' }));
    await userEvent.click(screen.getByText('<b>Custom role</b>', { selector: '.ant-select-item-option-content' }));
    expect(screen.getByText('Coded')).toBeInTheDocument();
    expect(screen.queryByText('Uncoded')).not.toBeInTheDocument();
    expect(screen.queryByText('No role')).not.toBeInTheDocument();
    expect(screen.queryByText('Custom role')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by role' }).closest('.ant-select')).toHaveStyle({ width: '140px' });
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by role' }));
    await userEvent.click(screen.getByText('CUSTOM', { selector: '.ant-select-item-option-content' }));
    expect(screen.getByText('Uncoded')).toBeInTheDocument();
    expect(screen.queryByText('Coded')).not.toBeInTheDocument();
    const clear = screen.getByRole('combobox', { name: 'Filter by role' })
      .closest('.ant-select')?.querySelector('.ant-select-clear') as HTMLElement;
    await userEvent.click(clear);
    expect(screen.getByText('Coded')).toBeInTheDocument();
    expect(screen.getByText('Uncoded')).toBeInTheDocument();
    expect(screen.getByText('No role')).toBeInTheDocument();
  });

  it('refetches the current query on refresh, shows loading and retains local filters', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'list');
    useSquadsAndAgents([]);
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    server.use(http.get('/api/agents', async () => {
      calls += 1;
      if (calls > 1) await pending;
      return HttpResponse.json({ success: true, data: [
        { ...agentRow(1, calls === 1 ? 'Alpha Before' : 'Alpha After'), roleCode: 'QA' },
        { ...agentRow(2, 'Beta'), roleCode: 'BACKEND_DEV' },
      ] });
    }));
    renderPage();
    await screen.findByText('Alpha Before');
    const input = screen.getByRole('textbox', { name: 'Search by name or ID' });
    await userEvent.type(input, 'Alpha');
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by role' }));
    await userEvent.click(screen.getByText('QA engineer', { selector: '.ant-select-item-option-content' }));
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await userEvent.click(refresh);
    await waitFor(() => expect(calls).toBe(2));
    expect(refresh).toHaveClass('ant-btn-loading');
    expect(screen.getByText('Alpha Before')).toBeInTheDocument();
    await act(async () => { release(); });
    expect(await screen.findByText('Alpha After')).toBeInTheDocument();
    await waitFor(() => expect(refresh).not.toHaveClass('ant-btn-loading'));
    expect(input).toHaveValue('Alpha');
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('falls back to the grouped view when the stored view value is invalid', async () => {
    window.localStorage.setItem('autowonder.agents.view', 'bogus');
    useSquadsAndAgents([agentRow(1, 'Alpha', [7], ['Squad A'])]);

    const { container } = renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    await waitFor(() => expect(container.querySelectorAll('.agent-squad-group-header')).toHaveLength(1));
    expect(container.querySelector('.agent-squad-group-header')).toHaveTextContent('Squad A');
  });
});


describe('routed squad grouping localization', () => {
  it('refreshes group fallbacks and preserves authored labels without rebuilding group identity', async () => {
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    localStorage.removeItem('autowonder.agents.view');
    server.use(
      http.get('/api/squads', () => HttpResponse.json({ success: true, data: [{ id: 7, name: '<b>Custom squad</b>', memberAgentIds: [] }] })),
      http.get('/api/squads/7', () => HttpResponse.json({ success: true, data: { id: 7, name: '<b>Custom squad</b>', memberAgentIds: [] } })),
      http.get('/api/agents', () => HttpResponse.json({ success: true, data: [{ id: 1, name: '<b>Custom resource</b>', status: 'ONLINE', roleCode: 'CUSTOM', roleName: 'Custom role', squadIds: [], squadNames: [] }, { id: 2, name: 'Known', status: 'ONLINE', squadIds: [7], squadNames: ['<b>Custom squad</b>'] }, { id: 3, name: 'Missing', status: 'ONLINE', squadIds: [42] }] })),
    );
    const router = createMemoryRouter([{ path: '/', element: <AgentListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    await screen.findByRole('combobox', { name: 'Filter by squad' });

    await screen.findAllByText('Ungrouped');
    const groupHeader = screen.getAllByText('Ungrouped')[0];
    await act(async () => { await i18n.changeLanguage('en-US'); });
    await screen.findAllByText('Ungrouped');
    expect(screen.getAllByText('Ungrouped')[0]).toBe(groupHeader);
    expect(screen.getAllByText('Squad #42').length).toBeGreaterThan(0);
    expect(screen.getAllByText('<b>Custom squad</b>').length).toBeGreaterThan(0);
    expect(screen.getByText('<b>Custom resource</b>')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by squad' })).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });
});

function tagOk(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

function tagAgent(id: number, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id, name, avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null,
    latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01',
    roleName: '前端开发工程师', roleCode: 'FRONTEND_DEV',
    executorOnlineCount: 0, executorTotalCount: 0, skillCount: 0, memoryCount: 0, repoPermCount: 0,
    systemTags: [], customTags: [],
    ...overrides,
  };
}

describe('AgentListPage tags', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    window.localStorage.setItem('autowonder.agents.view', 'list');
    vi.restoreAllMocks();
    server.use(http.get('/api/squads', () => tagOk({ list: [], total: 0, pageNum: 1, pageSize: 100 })));
  });

  it('renders the tags column between name and status with an inline edit entry', async () => {
    server.use(http.get('/api/agents', () => tagOk([
      tagAgent(1, 'Alpha', { systemTags: ['REQ_CLARIFY'], customTags: ['Reports', 'React'] }),
      tagAgent(2, 'Beta'),
    ])));

    renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    const headers = [...screen.getAllByRole('columnheader')].map((cell) => cell.textContent ?? '');
    expect(headers[1]).toBe('Name / Role');
    expect(headers[2]).toBe('Tags');
    expect(headers[3]).toBe('Status');

    const alphaCell = screen.getByTestId('agent-tags-cell-1');
    expect(within(alphaCell).getByText('Requirement Clarification')).toBeInTheDocument();
    expect(within(alphaCell).getByText('Reports')).toBeInTheDocument();
    expect(within(alphaCell).getByText('+1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit tags for Alpha' })).toBeInTheDocument();
    expect(screen.getByTestId('agent-tags-cell-2')).toHaveTextContent('—');
  });

  it('keeps read-only members without any tag edit entry', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(http.get('/api/agents', () => tagOk([tagAgent(1, 'Alpha', { customTags: ['Reports'] })])));

    renderPage();
    await screen.findByText('Alpha');

    expect(screen.getByText('Reports')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit tags for Alpha' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('agent-tags-cell-1'));
    expect(screen.queryByTestId('agent-tags-editor')).not.toBeInTheDocument();
  });

  it('keeps platform agent tags read-only with a lock hint even for writers', async () => {
    server.use(http.get('/api/agents', () => tagOk([
      tagAgent(9, 'Chief', { kind: 'PLATFORM', systemTags: ['REQ_CLARIFY'] }),
    ])));

    renderPage();
    await screen.findByText('Chief');

    expect(screen.queryByRole('button', { name: 'Edit tags for Chief' })).not.toBeInTheDocument();
    await userEvent.hover(screen.getByTestId('agent-tags-cell-9'));
    expect(await screen.findByText('Platform workers have read-only tags')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('agent-tags-cell-9'));
    expect(screen.queryByTestId('agent-tags-editor')).not.toBeInTheDocument();
  });

  it('saves tags from the row popover and refreshes the row', async () => {
    let tags: { systemTags: string[]; customTags: string[] } = { systemTags: [], customTags: [] };
    const puts: unknown[] = [];
    server.use(
      http.get('/api/agents', () => tagOk([tagAgent(1, 'Alpha', tags)])),
      http.get('/api/agents/tag-options', () => tagOk(['Reports'])),
      http.put('/api/agents/1/tags', async ({ request }) => {
        const body = await request.json() as { systemTags: string[]; customTags: string[] };
        puts.push(body);
        tags = body;
        return tagOk(tagAgent(1, 'Alpha', tags));
      }),
    );

    renderPage();
    await screen.findByText('Alpha');
    expect(screen.getByTestId('agent-tags-cell-1')).toHaveTextContent('—');

    await userEvent.click(screen.getByRole('button', { name: 'Edit tags for Alpha' }));
    expect(await screen.findByTestId('agent-tags-editor')).toBeInTheDocument();

    await userEvent.click(await screen.findByText('Requirement Clarification', { selector: '.ant-select-item-option-content' }));
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => expect(puts).toEqual([{ systemTags: ['REQ_CLARIFY'], customTags: [] }]));
    await waitFor(() => expect(screen.queryByTestId('agent-tags-editor')).not.toBeInTheDocument());
    expect(await within(screen.getByTestId('agent-tags-cell-1')).findByText('Requirement Clarification')).toBeInTheDocument();
  });

  it('shows read-only tags on grouped cards and folds the overflow', async () => {
    window.localStorage.removeItem('autowonder.agents.view');
    server.use(http.get('/api/agents', () => tagOk([
      tagAgent(1, 'Alpha', {
        systemTags: ['REQ_CLARIFY', 'PROTOTYPE_DESIGN'], customTags: ['Reports', 'React'],
      }),
      tagAgent(2, 'Beta'),
    ])));

    renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();

    const cardTags = await screen.findByTestId('agent-card-tags');
    expect(within(cardTags).getByText('Requirement Clarification')).toBeInTheDocument();
    expect(within(cardTags).getByText('Prototype Design')).toBeInTheDocument();
    expect(within(cardTags).getByText('Reports')).toBeInTheDocument();
    expect(within(cardTags).getByText('+1')).toBeInTheDocument();
    await userEvent.hover(within(cardTags).getByText('+1'));
    expect(await screen.findByText('React')).toBeInTheDocument();
    // A worker without tags renders no tag row at all.
    expect(screen.getAllByTestId('agent-card-tags')).toHaveLength(1);
  });
});
