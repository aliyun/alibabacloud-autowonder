import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { createAppRoutes } from '@/app/router';
import { useAuthStore } from '@/shared/auth/store';
import { USER_IM_IDENTITIES_QUERY_KEY, USER_PROFILE_QUERY_KEY } from './profileApi';
import type { UpdateDingTalkIdentityParams } from './profileApi';
import { ProfileSettingsPage } from './ProfileSettingsPage';
import { getMcpPermissionHint } from '@/features/open-platform/McpTokenSettingsPanel';

const successMock = vi.hoisted(() => vi.fn());
const errorMock = vi.hoisted(() => vi.fn());

vi.mock('antd', async () => {
  const actual = await vi.importActual<typeof import('antd')>('antd');
  return {
    ...actual,
    message: {
      ...actual.message,
      success: successMock,
      error: errorMock,
    },
  };
});

vi.mock('@/shared/ui/NotificationBell', () => ({
  NotificationBell: () => <div data-testid="notification-bell">bell</div>,
}));

function identityPayload(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    success: true,
    code: '0',
    message: '',
    traceId: null,
    data: [
      {
        provider: 'DINGTALK',
        externalUserId: 'staff-42',
        configured: true,
        platformReady: true,
        testAvailable: true,
        ...overrides,
      },
    ],
  };
}

function renderPage(initialEntry = '/profile/settings?tab=im') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <ProfileSettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { queryClient, ...utils };
}

function mcpPayload(data: unknown) {
  return { success: true, code: '0', message: '', traceId: null, data };
}

function stubMcpEndpoints(tokens: unknown[] = []) {
  server.use(
    http.get('/api/mcp/tokens', () => HttpResponse.json(mcpPayload(tokens))),
    http.get('/api/mcp/tokens/tools', () => HttpResponse.json(mcpPayload([
      {
        name: 'autowonder.get_workitem',
        description: 'Get one AutoWonder workitem by id.',
        inputSchema: {
          type: 'object',
          properties: {
            workspaceId: { type: 'integer', description: 'Required. Target workspace id.' },
            id: { type: 'integer' },
          },
          required: ['workspaceId', 'id'],
        },
      },
    ]))),
  );
}

function stubMemoryMcpTools() {
  server.use(
    http.get('/api/mcp/tokens', () => HttpResponse.json(mcpPayload([]))),
    http.get('/api/mcp/tokens/tools', () => HttpResponse.json(mcpPayload([
      {
        name: 'autowonder.create_memory',
        description: 'Create a reusable memory.',
        inputSchema: { type: 'object', properties: {}, required: [] },
      },
      {
        name: 'autowonder.search_memories',
        description: 'Search reusable memories.',
        inputSchema: { type: 'object', properties: {}, required: [] },
      },
    ]))),
  );
}

function stubExecutorMcpTools() {
  const executorTools = [
    'autowonder.list_executors',
    'autowonder.get_executor',
    'autowonder.list_executor_client_kinds',
    'autowonder.get_executor_launch_options',
    'autowonder.create_executor',
    'autowonder.get_executor_token',
    'autowonder.delete_executor',
    'autowonder.build_executor_launch_command',
  ].map((name) => ({
    name,
    description: `Executor tool ${name}.`,
    inputSchema: { type: 'object', properties: {}, required: [] },
  }));
  server.use(
    http.get('/api/mcp/tokens', () => HttpResponse.json(mcpPayload([]))),
    http.get('/api/mcp/tokens/tools', () => HttpResponse.json(mcpPayload([
      ...executorTools,
      {
        name: 'autowonder.list_repos',
        description: 'List repositories.',
        inputSchema: { type: 'object', properties: {}, required: [] },
      },
    ]))),
  );
}

describe('ProfileSettingsPage', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    successMock.mockClear();
    errorMock.mockClear();
    useAuthStore.getState().clear();
    server.use(
      http.get('/api/users/me/im-identities', () => HttpResponse.json(identityPayload())),
      http.get('/api/users/me/profile', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: {
          id: 1,
          username: 'alice',
          nickname: 'Alice',
          email: 'alice@example.com',
          phone: '+86 138-0000-0000',
        },
      })),
    );
  });

  it('opens the basic info tab by default and keeps the legacy tabs reachable', async () => {
    renderPage('/profile/settings');

    expect(await screen.findByText('Your username is your sign-in ID and cannot be changed.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Nickname')).toHaveValue('Alice'));

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.getAttribute('data-prof-tab'))).toEqual(['basic', 'im', 'federated', 'mcp', 'password', 'deactivate']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');

    await userEvent.click(screen.getByRole('tab', { name: /IM identity/ }));
    expect(await screen.findByLabelText('DingTalk user ID')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /Enterprise identity/ }));
    expect(await screen.findByTestId('federated-empty')).toBeInTheDocument();
  });

  it('loads existing DINGTALK identity and saves updated staff id', async () => {
    let savedBody: Record<string, unknown> | null = null;
    server.use(
      http.put('/api/users/me/im-identities/dingtalk', async ({ request }) => {
        savedBody = await request.json() as Record<string, unknown>;
        const externalUserId = String(savedBody.externalUserId ?? '');
        return HttpResponse.json({
          ...identityPayload(),
          data: [{ ...identityPayload().data[0], externalUserId }],
        });
      }),
    );

    renderPage();

    const staffInput = await screen.findByLabelText('DingTalk user ID');
    await waitFor(() => {
      expect(staffInput).toHaveValue('staff-42');
      expect(staffInput).not.toBeDisabled();
    });

    await userEvent.clear(staffInput);
    await userEvent.type(staffInput, 'staff-99');
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(savedBody).toEqual({ externalUserId: 'staff-99' });
      expect(successMock).toHaveBeenCalledWith('IM identity saved');
    });
  });

  it('does not overwrite a dirty staff id when identities refetch', async () => {
    let backendExternalUserId = 'staff-42';
    server.use(
      http.get('/api/users/me/im-identities', () => HttpResponse.json(identityPayload({
        externalUserId: backendExternalUserId,
      }))),
    );
    const { queryClient } = renderPage();

    const staffInput = await screen.findByLabelText('DingTalk user ID');
    await waitFor(() => {
      expect(staffInput).toHaveValue('staff-42');
      expect(staffInput).not.toBeDisabled();
    });

    await userEvent.clear(staffInput);
    await userEvent.type(staffInput, 'draft-99');

    backendExternalUserId = 'staff-43';
    await queryClient.refetchQueries({ queryKey: USER_IM_IDENTITIES_QUERY_KEY });
    await waitFor(() => {
      expect(queryClient.getQueryData(USER_IM_IDENTITIES_QUERY_KEY)).toMatchObject([
        { externalUserId: 'staff-43' },
      ]);
    });

    expect(staffInput).toHaveValue('draft-99');
  });

  it('disables test button and shows robot not configured hint when test is unavailable', async () => {
    server.use(
      http.get('/api/users/me/im-identities', () => HttpResponse.json(identityPayload({ testAvailable: false, platformReady: false }))),
    );

    renderPage();

    expect(await screen.findByText('The platform DingTalk bot is not configured')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send test/ })).toBeDisabled();
  });

  it('shows save staff id hint instead of robot hint when personal identity is not configured', async () => {
    server.use(
      http.get('/api/users/me/im-identities', () => HttpResponse.json(identityPayload({
        externalUserId: '',
        configured: false,
        platformReady: true,
        testAvailable: false,
      }))),
    );

    renderPage();

    const staffInput = await screen.findByLabelText('DingTalk user ID');
    await waitFor(() => {
      expect(staffInput).toHaveValue('');
      expect(staffInput).not.toBeDisabled();
    });
    expect(screen.getByText('Save your DingTalk user ID before testing')).toBeInTheDocument();
    expect(screen.queryByText('The platform DingTalk bot is not configured')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send test/ })).toBeDisabled();
  });

  it('shows save staff id hint instead of robot hint when identities list is empty', async () => {
    server.use(
      http.get('/api/users/me/im-identities', () => HttpResponse.json({
        ...identityPayload(),
        data: [],
      })),
    );

    renderPage();

    const staffInput = await screen.findByLabelText('DingTalk user ID');
    await waitFor(() => {
      expect(staffInput).toHaveValue('');
      expect(staffInput).not.toBeDisabled();
    });
    expect(screen.getByText('Save your DingTalk user ID before testing')).toBeInTheDocument();
    expect(screen.queryByText('The platform DingTalk bot is not configured')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send test/ })).toBeDisabled();
  });

  it('sends one-click test when test is available and staff id is saved', async () => {
    let testCalled = false;
    server.use(
      http.post('/api/users/me/im-identities/dingtalk/test', () => {
        testCalled = true;
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          traceId: null,
          data: null,
        });
      }),
    );

    renderPage();

    await screen.findByDisplayValue('staff-42');
    await userEvent.click(screen.getByRole('button', { name: /Send test/ }));

    await waitFor(() => {
      expect(testCalled).toBe(true);
      expect(successMock).toHaveBeenCalledWith('Test message sent');
    });
  });

  it('saves empty staff id to disable DINGTALK identity', async () => {
    let savedBody: Record<string, unknown> | null = null;
    server.use(
      http.put('/api/users/me/im-identities/dingtalk', async ({ request }) => {
        savedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          ...identityPayload(),
          data: [{ ...identityPayload().data[0], externalUserId: '', configured: false }],
        });
      }),
    );

    renderPage();

    const staffInput = await screen.findByLabelText('DingTalk user ID');
    await waitFor(() => {
      expect(staffInput).toHaveValue('staff-42');
      expect(staffInput).not.toBeDisabled();
    });
    await userEvent.clear(staffInput);
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(savedBody).toEqual({ externalUserId: '' });
      expect(successMock).toHaveBeenCalledWith('IM identity saved');
    });
  });

  it('keeps personal settings reachable without a current workspace', async () => {
    useAuthStore.getState().setTokens('test-access', 'test-refresh');
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    server.use(
      http.get('/api/workspaces/mine', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: [],
      })),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(createAppRoutes(), {
      initialEntries: ['/profile/settings'],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/profile/settings');
    });
    expect(await screen.findByRole('heading', { name: 'Personal settings' })).toBeInTheDocument();
  });

  it('renders MCP token management inside personal settings', async () => {
    stubMcpEndpoints([
      {
        id: 10,
        name: 'local-codex',
        tokenPrefix: 'awmcp_abcdef',
        lastUsedAt: null,
        revokedAt: null,
        gmtCreate: '2026-08-03 10:00:00',
      },
    ]);

    renderPage('/profile/settings?tab=mcp');

    expect(await screen.findByText('local-codex')).toBeInTheDocument();
    expect(screen.getByText(getMcpPermissionHint())).toBeInTheDocument();
  });

  it('drops the configured and effective access level columns', async () => {
    stubMcpEndpoints([
      {
        id: 10,
        name: 'local-codex',
        tokenPrefix: 'awmcp_abcdef',
        lastUsedAt: null,
        revokedAt: null,
        gmtCreate: '2026-08-03 10:00:00',
      },
    ]);

    renderPage('/profile/settings?tab=mcp');

    await screen.findByText('local-codex');
    expect(screen.queryByText('Configured access')).not.toBeInTheDocument();
    expect(screen.queryByText('Effective access')).not.toBeInTheDocument();
  });

  it('creates a token with only a name in the request body', async () => {
    let createdBody: unknown = null;
    stubMcpEndpoints();
    server.use(
      http.post('/api/mcp/tokens', async ({ request }) => {
        createdBody = await request.json();
        return HttpResponse.json(mcpPayload({
          id: 11,
          name: 'local-codex',
          tokenPrefix: 'awmcp_abcdef',
          token: 'awmcp_' + 'a'.repeat(43),
        }));
      }),
    );

    renderPage('/profile/settings?tab=mcp');

    const createButton = await screen.findByRole('button', { name: /New token/ });
    await waitFor(() => expect(createButton).toBeEnabled());
    await userEvent.click(createButton);
    expect(await screen.findByText('New MCP token')).toBeInTheDocument();
    const nameInput = await screen.findByLabelText('Name');
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'local-codex');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));

    await waitFor(() => {
      expect(createdBody).toEqual({ name: 'local-codex' });
    });
  });

  it('shows the required workspaceId parameter in the expanded tool schema', async () => {
    stubMcpEndpoints();

    renderPage('/profile/settings?tab=mcp');

    await userEvent.click(await screen.findByText('Tools', { selector: '.ant-segmented-item-label' }));
    await userEvent.click(await screen.findByRole('button', { name: /Work item management/ }));

    const toolRow = (await screen.findByText('autowonder.get_workitem')).closest('tr') as HTMLElement;
    await userEvent.click(within(toolRow).getByRole('button', { name: 'Expand row' }));

    expect(await screen.findByText('workspaceId')).toBeInTheDocument();
  });

  it('groups memory MCP tools under memory management', async () => {
    stubMemoryMcpTools();

    renderPage('/profile/settings?tab=mcp');

    await userEvent.click(await screen.findByText('Tools', { selector: '.ant-segmented-item-label' }));

    expect(await screen.findByText('Memory management')).toBeInTheDocument();
    expect(screen.queryByText('autowonder.create_memory')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Memory management/ }));
    expect(screen.getByText('autowonder.create_memory')).toBeInTheDocument();
    expect(screen.getByText('autowonder.search_memories')).toBeInTheDocument();
    expect(screen.queryByText('Other capabilities')).not.toBeInTheDocument();
  });

  it('groups executor MCP tools under executor management', async () => {
    stubExecutorMcpTools();

    renderPage('/profile/settings?tab=mcp');

    await userEvent.click(await screen.findByText('Tools', { selector: '.ant-segmented-item-label' }));

    expect(await screen.findByText('Executor management')).toBeInTheDocument();
    expect(screen.getByText('8 tools')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Executor management/ }));
    expect(screen.getByText('autowonder.list_executors')).toBeInTheDocument();
    expect(screen.getByText('autowonder.create_executor')).toBeInTheDocument();
    expect(screen.getByText('autowonder.get_executor_launch_options')).toBeInTheDocument();
    expect(screen.getByText('autowonder.build_executor_launch_command')).toBeInTheDocument();

    expect(screen.getByText('Other capabilities')).toBeInTheDocument();
    // The default test locale is zh-CN, which only has the "other" plural category, so the
    // mirrored English plural form renders even for a count of one.
    expect(screen.getByText('1 tools')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Other capabilities/ }));
    expect(screen.getByText('autowonder.list_repos')).toBeInTheDocument();
  });

  it('keeps IM and MCP tabs equally fluid without a maximum width', async () => {
    stubMcpEndpoints();

    renderPage();

    const imShell = await screen.findByTestId('profile-settings-shell');
    expect(imShell.style.maxWidth).toBe('');

    document.body.innerHTML = '';
    renderPage('/profile/settings?tab=mcp');

    const mcpShell = await screen.findByTestId('profile-settings-shell');
    expect(mcpShell.style.maxWidth).toBe('');
  });

  it('renders MCP tools table and schema tables with stable test ids', async () => {
    stubMcpEndpoints();

    renderPage('/profile/settings?tab=mcp');

    await userEvent.click(await screen.findByText('Tools', { selector: '.ant-segmented-item-label' }));
    await userEvent.click(await screen.findByRole('button', { name: /Work item management/ }));

    expect(await screen.findByText('autowonder.get_workitem')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-tools-table')).toBeInTheDocument();

    const toolRow = screen.getByText('autowonder.get_workitem').closest('tr') as HTMLElement;
    await userEvent.click(within(toolRow).getByRole('button', { name: 'Expand row' }));

    expect(await screen.findByText('workspaceId')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-input-schema-table')).toBeInTheDocument();
    expect(screen.getByTestId('mcp-output-schema-table')).toBeInTheDocument();
  });

  it('redirects the legacy open platform route into personal settings', async () => {
    useAuthStore.getState().setTokens('test-access', 'test-refresh');
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    stubMcpEndpoints();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(createAppRoutes(), {
      initialEntries: ['/open-platform'],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/profile/settings');
      expect(router.state.location.search).toBe('?tab=mcp');
    });
  });
});

it('edits and tests the platform-selected Feishu identity', async () => {
  let saved: UpdateDingTalkIdentityParams | undefined;
  let tests = 0;
  server.use(
    http.get('/api/users/me/im-identities', () => HttpResponse.json(identityPayload({ provider: 'FEISHU', externalUserId: saved?.externalUserId ?? 'fs-user' }))),
    http.put('/api/users/me/im-identities/feishu', async ({ request }) => {
      saved = await request.json() as UpdateDingTalkIdentityParams;
      return HttpResponse.json({ ...identityPayload(), data: { provider: 'FEISHU', ...saved } });
    }),
    http.post('/api/users/me/im-identities/feishu/test', () => { tests++; return HttpResponse.json(mcpPayload(null)); }),
    http.get('/api/users/me/profile', () => HttpResponse.json(mcpPayload({ id: 1, username: 'alice', nickname: 'Alice', email: 'alice@example.com', phone: '' }))),
  );
  const { queryClient } = renderPage();
  // The page fetches the profile on mount; even when a test only looks at the IM tab, wait for it to land, otherwise the request fires after the test ends and MSW treats it as unhandled.
  await waitFor(() => expect(queryClient.getQueryState(USER_PROFILE_QUERY_KEY)?.status).toBe('success'));
  const input = await screen.findByLabelText('Feishu user ID');
  expect(screen.queryByLabelText('DingTalk user ID')).not.toBeInTheDocument();
  expect(screen.getByText(/not an employee number or open_id/)).toBeInTheDocument();
  await userEvent.clear(input); await userEvent.type(input, 'fs-new');
  expect(screen.getByRole('button', { name: /Send test/ })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /Save/ }));
  await waitFor(() => expect(saved).toEqual({ externalUserId: 'fs-new' }));
  await waitFor(() => expect(screen.getByRole('button', { name: /Send test/ })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: /Send test/ }));
  await waitFor(() => expect(tests).toBe(1));
});
