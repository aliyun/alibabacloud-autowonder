import { i18n } from '@/shared/i18n';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigProvider, message } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createMemoryRouter, RouterProvider, MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { SquadListPage } from './SquadListPage';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Wrap with the zhCN locale to match production App.tsx; otherwise antd's default en_US would render the dialog confirm key as "OK".
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider locale={zhCN}>
        <MemoryRouter><SquadListPage /></MemoryRouter>
      </ConfigProvider>
    </QueryClientProvider>,
  );
}

/** Mounts the page at a URL and mirrors the live query string so tests can watch it get consumed. */
function renderPageAt(url: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <SquadListPage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function LocationProbe() {
  return <span data-testid="location-search">{useLocation().search || '(empty)'}</span>;
}

describe('SquadListPage', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });

  it('renders compact squad cards with summary metrics and CRUD buttons', async () => {
    server.use(
      http.get('/api/squads', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [{
              id: 1,
              name: 'Team Alpha',
              description: 'Frontend squad',
              memberCount: 3,
              roleCount: 2,
              executorOnlineCount: 1,
              executorTotalCount: 2,
              sdlcCount: 1,
              gmtCreate: '2026-07-01',
            }],
            total: 1,
            pageNum: 1,
            pageSize: 20,
          },
        });
      }),
    );
    const { container } = renderPage();
    expect(await screen.findByText('Team Alpha')).toBeInTheDocument();
    expect(screen.getByText('Frontend squad')).toBeInTheDocument();
    const card = container.querySelector('.squad-summary-card') as HTMLElement;
    const metrics = [...card.querySelectorAll('.squad-metric')].map((metric) => metric.textContent);
    expect(metrics).toEqual(['Agents3', 'Roles2', 'SDLCs1']);
    expect(within(card).getByText('Executors 1/2 online')).toBeInTheDocument();
    const createButton = screen.getByRole('button', { name: 'Create squad' });
    expect(createButton).toHaveTextContent(/^Create$/);
    const toolbar = createButton.closest('.aw-toolbar') as HTMLElement;
    expect(within(toolbar).getByRole('button', { name: /Refresh/ })).toBeInTheDocument();
    expect(within(toolbar).getByText(/^Total squads/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'View squad Team Alpha' })).toBeInTheDocument();
    for (const name of ['Members', 'Edit', 'Copy to workspace', 'Delete']) {
      expect(within(card).getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders squads when backend returns raw list data', async () => {
    server.use(
      http.get('/api/squads', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{ id: 2, name: 'API expert squad', description: 'Responsible for API governance', memberCount: 0, gmtCreate: '2026-07-11' }],
        });
      }),
    );

    renderPage();

    expect(await screen.findByText('API expert squad')).toBeInTheDocument();
    expect(screen.getByText('Responsible for API governance')).toBeInTheDocument();
  });

  it('shows zero members when backend omits memberCount and memberAgentIds is null', async () => {
    server.use(
      http.get('/api/squads', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{
            id: 10000,
            name: 'AutoWonder project development group',
            description: 'Squad for development, testing, and frontend Web UI acceptance',
            ownerId: null,
            version: 0,
            gmtCreate: '2026-07-11T08:45:10.909+00:00',
            memberAgentIds: null,
          }],
        });
      }),
    );

    const { container } = renderPage();

    expect(await screen.findByText('AutoWonder project development group')).toBeInTheDocument();
    expect(container.querySelector('.squad-metric')).toHaveTextContent('Agents0');
  });

  it('opens a visual squad detail modal with member role and SDLC details', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 1, name: 'Team Alpha', description: 'Frontend squad', memberCount: 1, gmtCreate: '2026-07-01' }], total: 1, pageNum: 1, pageSize: 20 },
      })),
      http.get('/api/squads/1/members', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{
          agentId: 10,
          agentName: 'Frontend Alpha',
          roleCode: 'FRONTEND_DEV',
          roleName: '前端开发工程师',
          responsibilities: 'Responsible for page implementation, component splitting, and API integration',
          sdlcId: 20,
          sdlcName: 'Frontend standard flow',
          sdlcSteps: [
            { id: 21, stepOrder: 1, name: 'Requirement clarification', handlerType: 'AGENT', handlerRoleRef: 'PM_PRODUCT' },
            { id: 22, stepOrder: 2, name: 'Development implementation', handlerType: 'AGENT', handlerRoleRef: 'FRONTEND_DEV' },
          ],
        }, {
          agentId: 11,
          agentName: 'QA Beta',
          roleCode: 'QA',
          roleName: '测试工程师',
          responsibilities: 'Responsible for testing and verification',
          sdlcId: 30,
          sdlcName: 'Quality assurance flow',
          sdlcSteps: [
            { id: 31, stepOrder: 1, name: 'Test design', handlerType: 'AGENT', handlerRoleRef: 'QA' },
            { id: 32, stepOrder: 2, name: 'Regression verification', handlerType: 'AGENT', handlerRoleRef: 'QA' },
          ],
        }],
      })),
    );

    renderPage();

    expect(await screen.findByText('Team Alpha')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^View squad/ }));

    expect(await screen.findByText('SDLC workflows')).toBeInTheDocument();
    expect(screen.getAllByText('Frontend Alpha').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Frontend developer').length).toBeGreaterThan(0);
    expect(screen.getByText('Responsible for page implementation, component splitting, and API integration')).toBeInTheDocument();
    expect(screen.getAllByText('Frontend standard flow').length).toBeGreaterThan(0);
    expect(screen.getByText('Requirement clarification')).toBeInTheDocument();
    expect(screen.getByText('Development implementation')).toBeInTheDocument();
    expect(screen.getAllByText('QA Beta').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Quality assurance flow').length).toBeGreaterThan(0);
    expect(screen.getByText('Test design')).toBeInTheDocument();
    expect(screen.getByText('Regression verification')).toBeInTheDocument();
  });

  it('keeps create visible but does not open the form for a read-only member', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
      })),
    );
    renderPage();

    await screen.findAllByRole('button', { name: /Create squad/ });
    await userEvent.click(screen.getAllByRole('button', { name: /Create squad/ })[0]);

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Create squad requires Read and write access.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('edits the squad debug log switch and persists the new value', async () => {
    const user = userEvent.setup();
    let putBody: { name?: string; debugLogEnabled?: boolean } | null = null;
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{
            id: 1, name: 'Team Alpha', description: 'Frontend squad', memberCount: 0,
            ownerId: 44, debugLogEnabled: true, gmtCreate: '2026-07-01',
          }],
          total: 1, pageNum: 1, pageSize: 20,
        },
      })),
      http.put('/api/squads/1', async ({ request }) => {
        putBody = await request.json() as { name?: string; debugLogEnabled?: boolean };
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { id: 1, name: 'Team Alpha', debugLogEnabled: false },
        });
      }),
    );

    renderSquadRoute();
    await screen.findByText('Team Alpha');
    // The Debug tag appears on the card
    expect(screen.getByText('Debug')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const debugSwitch = await screen.findByTestId('debug-log-switch');
    expect(debugSwitch).toHaveAttribute('aria-checked', 'true');

    await user.click(debugSwitch);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByRole('switch', { name: 'Debug log collection' })).toBe(debugSwitch);
    expect(screen.getByLabelText('Squad name')).toHaveValue('Team Alpha');
    await user.click(screen.getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody).toEqual({ name: 'Team Alpha', description: 'Frontend squad', ownerId: 44, debugLogEnabled: false });
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });

  it('does not render the debug switch in the create modal', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
      })),
    );

    renderPage();
    await user.click(screen.getByRole('button', { name: /Create squad/ }));
    await screen.findByLabelText('Squad name');

    expect(screen.queryByTestId('debug-log-switch')).not.toBeInTheDocument();
  });

  // The backend PUT /api/squads/{id} only applies COALESCE to debug_log_enabled;
  // name/description/owner_id are overwritten unconditionally, so toggling the switch must submit the whole object.
  it('submits the whole squad object so owner and description survive a debug switch toggle', async () => {
    const user = userEvent.setup();
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{
            id: 1, name: 'Team Alpha', description: 'Frontend squad', ownerId: 7, memberCount: 0,
            debugLogEnabled: false, gmtCreate: '2026-07-01',
          }],
          total: 1, pageNum: 1, pageSize: 20,
        },
      })),
      http.put('/api/squads/1', async ({ request }) => {
        putBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { id: 1, name: 'Team Alpha', description: 'Frontend squad', ownerId: 7, debugLogEnabled: true },
        });
      }),
    );

    renderPage();
    await screen.findByText('Team Alpha');
    expect(screen.queryByText('Debug')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const debugSwitch = await screen.findByTestId('debug-log-switch');
    expect(debugSwitch).toHaveAttribute('aria-checked', 'false');

    await user.click(debugSwitch);
    await user.click(screen.getByRole('button', { name: /OK/ }));

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody).toEqual({
      name: 'Team Alpha',
      description: 'Frontend squad',
      ownerId: 7,
      debugLogEnabled: true,
    });
  });

  it('opens the squad detail from a ?squadId= deep link and consumes the param', async () => {
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{ id: 1, name: 'Team Alpha', description: 'Frontend squad', memberCount: 1, gmtCreate: '2026-07-01' }],
          total: 1, pageNum: 1, pageSize: 20,
        },
      })),
      http.get('/api/squads/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          id: 1, name: 'Team Alpha', memberAgentIds: [10], memberCount: 1, roleCount: 1,
          executorOnlineCount: 1, executorTotalCount: 1, sdlcCount: 1, version: 0, gmtCreate: null,
          sdlcs: [{ id: 30, name: 'Full-stack delivery', workType: 'REQ', status: 'ENABLED' }],
          executors: [{
            id: 91, agentId: 10, agentName: 'Alpha', name: 'dev-machine-01',
            status: 'ONLINE', clientKind: 'QODER_CLI', lastHeartbeat: null,
          }],
        },
      })),
      http.get('/api/squads/1/members', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ agentId: 10, agentName: 'Alpha', roleCode: 'FRONTEND_DEV', roleName: '', sdlcId: null, sdlcSteps: [] }],
      })),
    );

    renderPageAt('/squads?squadId=1');

    // Squad tags on the agent / SDLC / executor pages link here; no click is involved.
    expect(await screen.findByText('dev-machine-01')).toBeInTheDocument();
    // Consumed once matched, otherwise closing the modal would immediately reopen it.
    await waitFor(() => expect(screen.getByTestId('location-search')).not.toHaveTextContent('squadId'));
    expect(screen.getByTestId('location-search')).toHaveTextContent('(empty)');
  });

  it('resolves a ?squadId= deep link whose squad sits beyond the first page', async () => {
    const detailCalls: string[] = [];
    const firstPage = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1, name: `Squad ${index + 1}`, description: '', memberCount: 0, gmtCreate: '2026-07-01',
    }));
    const secondPage = Array.from({ length: 5 }, (_, index) => ({
      id: 21 + index, name: `Squad ${21 + index}`, description: '', memberCount: 0, gmtCreate: '2026-07-01',
    }));
    server.use(
      http.get('/api/squads', ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1');
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { list: page === 1 ? firstPage : secondPage, total: 25, pageNum: page, pageSize: 20 },
        });
      }),
      http.get('/api/squads/25', () => {
        detailCalls.push('25');
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 25, name: 'Squad 25', memberAgentIds: [], memberCount: 0, roleCount: 0,
            executorOnlineCount: 1, executorTotalCount: 1, sdlcCount: 0, version: 0, gmtCreate: null,
            sdlcs: [],
            executors: [{
              id: 95, agentId: 20, agentName: 'Gamma', name: 'paged-executor',
              status: 'ONLINE', clientKind: 'QODER_CLI', lastHeartbeat: null,
            }],
          },
        });
      }),
      http.get('/api/squads/25/members', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ agentId: 20, agentName: 'Gamma', roleCode: 'QA', roleName: '', sdlcId: null, sdlcSteps: [] }],
      })),
    );

    renderPageAt('/squads?squadId=25');

    // Page 1's 20 rows do not include id=25, so the detail must be fetched directly by id; the old implementation silently did nothing here.
    // The deep link resolves through several async steps (consume param -> detail query -> modal render); allow extra time under parallel load.
    expect(await screen.findByText('paged-executor', undefined, { timeout: 3000 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location-search')).not.toHaveTextContent('squadId'));
    expect(detailCalls.length).toBeGreaterThan(0);

    // Pagination was removed: all squads are fetched at once, page 2 rows are directly visible, and the param is not written back to the URL.
    expect(await screen.findByText('Squad 21')).toBeInTheDocument();
    expect(screen.getByTestId('location-search')).toHaveTextContent('(empty)');
  });

  it('warns instead of failing silently when a deep-linked squad cannot be resolved', async () => {
    const warning = vi.spyOn(message, 'warning').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.warning>,
    );
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{ id: 1, name: 'Team Alpha', description: '', memberCount: 0, gmtCreate: '2026-07-01' }],
          total: 1, pageNum: 1, pageSize: 20,
        },
      })),
      http.get('/api/squads/999', () => HttpResponse.json({
        success: false, code: '10000', message: 'Squad not found', traceId: null, data: null,
      })),
    );

    renderPageAt('/squads?squadId=999');

    // A deep-link failure must not block the list page or fail silently: show a visible warning, and the param is still consumed.
    expect(await screen.findByText('Team Alpha')).toBeInTheDocument();
    await waitFor(() => expect(warning).toHaveBeenCalledWith('Squad #999 does not exist or your account does not have access.'));
    await waitFor(() => expect(screen.getByTestId('location-search')).not.toHaveTextContent('squadId'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows placeholders when the squad has no members or SDLC flows', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 2, name: 'Team Beta', description: '', memberCount: 0, gmtCreate: '2026-07-01' }], total: 1, pageNum: 1, pageSize: 20 },
      })),
      http.get('/api/squads/2', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { id: 2, name: 'Team Beta', memberAgentIds: [], memberCount: 0, roleCount: 0, executorOnlineCount: 0, executorTotalCount: 0, sdlcCount: 0, version: 0, gmtCreate: null, sdlcs: [], executors: [] },
      })),
      http.get('/api/squads/2/members', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );

    renderPage();
    expect(await screen.findByText('Team Beta')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^View squad/ }));

    expect(await screen.findByText('No members')).toBeInTheDocument();
    expect(screen.getByText('No SDLC workflows')).toBeInTheDocument();
  });

  it('opens the copy modal from the squad card for a write member', async () => {
    const user = userEvent.setup();
    let checkCalls = 0;
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{ id: 1, name: 'Team Alpha', description: '', memberCount: 1, gmtCreate: '2026-07-01' }],
          total: 1, pageNum: 1, pageSize: 20,
        },
      })),
      http.get('/api/squads/1/copy-check', () => {
        checkCalls += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { eligible: true, missingOnlineVersions: [] },
        });
      }),
      http.get('/api/squads/1/copy-targets', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 2, name: 'Target workspace A', description: '' }], total: 1, pageNum: 1, pageSize: 10 },
      })),
    );

    renderPage();
    await screen.findByText('Team Alpha');
    await user.click(screen.getByRole('button', { name: /Copy to workspace/ }));

    expect(await screen.findByText('Copy to workspace', { selector: '.ant-modal-title' })).toBeInTheDocument();
    expect(await screen.findByText('Target workspace A')).toBeInTheDocument();
    expect(checkCalls).toBe(1);
  });

  it('keeps copy visible but does not run the pre-check for a read-only member', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    let checkCalls = 0;
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{ id: 1, name: 'Team Alpha', description: '', memberCount: 1, gmtCreate: '2026-07-01' }],
          total: 1, pageNum: 1, pageSize: 20,
        },
      })),
      http.get('/api/squads/1/copy-check', () => {
        checkCalls += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { eligible: true, missingOnlineVersions: [] },
        });
      }),
    );

    renderPage();
    await screen.findByText('Team Alpha');
    await userEvent.click(screen.getByRole('button', { name: /Copy to workspace/ }));

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Copy to workspace requires Read and write access.');
    expect(screen.queryByText('Copy to workspace', { selector: '.ant-modal-title' })).not.toBeInTheDocument();
    expect(checkCalls).toBe(0);
  });
});


describe('routed squad localization', () => {
  beforeEach(async () => {
    message.destroy();
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });
  it('switches existing validation errors while keeping drafts and canonical create payloads', async () => {
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    let payload: unknown;
    let finish!: () => void;
    const responseReady = new Promise<void>(resolve => { finish = resolve; });
    server.use(http.post('/api/squads', async ({ request }) => {
      payload = await request.json();
      await responseReady;
      return HttpResponse.json({ success: true, data: { id: 9, ...payload as object } });
    }));
    const router = createMemoryRouter([{ path: '/squads', element: <SquadListPage /> }], { initialEntries: ['/squads'] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name: /Create squad$/ }));
    const pristineName = screen.getByLabelText('Squad name');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.queryByText('Enter a squad name')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Squad name')).toBe(pristineName);
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    await userEvent.type(screen.getByLabelText('Description'), '<b>Retained description</b>');
    await userEvent.click(screen.getByRole('button', { name: /OK/ }));
    expect(await screen.findByText('Enter a squad name')).toBeInTheDocument();
    const nameInput = screen.getByLabelText('Squad name');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(await screen.findByText('Enter a squad name')).toBeInTheDocument();
    expect(screen.getByLabelText('Squad name')).toBe(nameInput);
    expect(screen.getByLabelText('Description')).toHaveValue('<b>Retained description</b>');
    await userEvent.type(nameInput, '<img>Custom squad');
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(payload).toEqual({ name: '<img>Custom squad', description: '<b>Retained description</b>' }));
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    finish();
    expect(await screen.findByText('Squad created')).toBeInTheDocument();
  });
});


function renderSquadRoute() {
  const router = createMemoryRouter([{ path: '/squads', element: <SquadListPage /> }], { initialEntries: ['/squads'] });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
}

describe('routed squad detail and member localization', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN');
    message.destroy();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });

  it('keeps distinct role and SDLC rows when a custom role matches a translated preset label', async () => {
    server.use(
      http.get('/api/squads', () => HttpResponse.json({ success: true, data: [{ id: 1, name: '<b>Custom squad</b>', memberCount: 3 }] })),
      http.get('/api/squads/1', () => HttpResponse.json({ success: true, data: {
        id: 1, name: '<b>Custom squad</b>', sdlcs: [], executors: [
          { id: 7, agentId: 10, name: 'Original executor', agentName: null, status: 'ONLINE' },
          { id: 8, agentId: 11, name: 'Future executor', agentName: 'Original name', status: 'FUTURE_STATE' },
        ],
      } })),
      http.get('/api/squads/1/members', () => HttpResponse.json({ success: true, data: [
        { agentId: 10, agentName: '<img>Original agent', roleCode: 'FRONTEND_DEV', roleName: '前端开发工程师', responsibilities: '<b>Original responsibilities</b>', sdlcId: 20, sdlcName: '<b>Original flow</b>', sdlcSteps: [{ id: 30, name: '<i>Original step</i>', handlerType: 'AGENT', handlerRoleRef: null }] },
        { agentId: 11, agentName: 'Custom agent', roleCode: 'CUSTOM', roleName: 'Frontend developer', sdlcId: 20, sdlcName: '<b>Original flow</b>', sdlcSteps: [] },
        { agentId: 12, agentName: 'Unconfigured agent', roleCode: '', roleName: '', sdlcId: null, sdlcSteps: [] },
      ] })),
    );
    renderSquadRoute();
    await userEvent.click(await screen.findByRole('button', { name: /^View squad/ }));
    const dialog = await screen.findByRole('dialog');
    const zhRole = within(dialog).getAllByText('Frontend developer', { selector: 'span' })[0];
    const customRole = within(dialog).getAllByText('Frontend developer', { selector: 'span' })[1];
    const rawFlow = within(dialog).getByText('<b>Original flow</b>', { selector: '.squad-flow-name' });
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(dialog).getAllByText('Frontend developer', { selector: 'span' })).toEqual([zhRole, customRole]);
    expect(within(dialog).getByText('<b>Original flow</b>', { selector: '.squad-flow-name' })).toBe(rawFlow);
    expect(within(dialog).getByText('<img>Original agent, Custom agent')).toBeInTheDocument();
    expect(within(dialog).getByText('Not bound')).toBeInTheDocument();
    expect(within(dialog).getByText('<img>Original agent')).toBeInTheDocument();
    expect(within(dialog).getByText('<b>Original responsibilities</b>')).toBeInTheDocument();
    expect(within(dialog).getByText('<i>Original step</i>')).toBeInTheDocument();
    expect(within(dialog).getByText('Agent', { exact: true })).toBeInTheDocument();
    expect(within(dialog).getByText('Original executor')).toBeInTheDocument();
    expect(within(dialog).getByText('FUTURE_STATE')).toBeInTheDocument();
    expect(within(dialog).getByText('No Executor')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(within(dialog).getAllByText('Frontend developer', { selector: 'span' })[0]).toBe(zhRole);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await userEvent.click(screen.getByRole('button', { name: /Delete$/ }));
    await screen.findByText('Delete this squad?');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByText('Delete this squad?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });

  it('preserves the selected Agent id and membership request across language switches', async () => {
    let payload: unknown;
    server.use(
      http.get('/api/squads', () => HttpResponse.json({ success: true, data: [{ id: 1, name: 'Original squad', memberCount: 0 }] })),
      http.get('/api/squads/1/members', () => HttpResponse.json({ success: true, data: [] })),
      http.get('/api/agents', () => HttpResponse.json({ success: true, data: [{ id: 10, name: '<img>Original agent', roleCode: 'CUSTOM', roleName: 'Original role' }] })),
      http.post('/api/squads/1/members', async ({ request }) => {
        payload = await request.json();
        return HttpResponse.json({ success: true, data: null });
      }),
    );
    renderSquadRoute();
    await userEvent.click(await screen.findByRole('button', { name: /Members$/ }));
    const combo = await screen.findByRole('combobox', { name: 'Select an Agent to add to the squad' });
    await userEvent.click(combo);
    await userEvent.click(await screen.findByText('<img>Original agent', { selector: '.squad-opt-name' }));
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByRole('combobox', { name: 'Select an Agent to add to the squad' })).toBe(combo);
    expect(combo.closest('.ant-select')).toHaveTextContent('<img>Original agent');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(payload).toEqual({ agentIds: [10] }));
    expect(await screen.findByText('Member added')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });
});
