import { i18n } from '@/shared/i18n';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { message } from 'antd';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import {
  resetExecutorLaunchConfigStore, setExecutorLaunchConfig, setExecutorLaunchFixture, resolveLaunchCommand,
  launchConfigUpdatesFor, executorFixtureClientKind,
} from '@/test/mocks/handlers';
import type { SeededLaunchConfig } from '@/test/mocks/handlers';
import {
  ExecutorListPage, isQoderClientKind, isClientKindMissing, CREATABLE_CLIENT_KINDS, isLaunchConfigured, launchErrorMessage,
  isUpdateInProgress, updateStatusLabel, updateStatusColor, upgradeBlockReason, describeUpdateAllResult,
} from './ExecutorListPage';
import type { ExecutorUpdateAllResultVO, ExecutorUpdateVO, ExecutorVO } from './api';
import { resolveQoderModelOptions, qoderOptionsForModel, resolveQoderLaunchOptions } from './qoderOptions';
import { ApiError } from '@/shared/types/common';
import { useAuthStore } from '@/shared/auth/store';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');
const ownedQueryClients = new Set<QueryClient>();
const pendingResponses = new Set<() => void>();
const pendingNotifications = new Set<() => Promise<void>>();

beforeEach(async () => {
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

async function cleanupExecutorListPage() {
  try {
    await act(async () => { pendingResponses.forEach((release) => release()); });
    pendingResponses.clear();
    const notifications = Array.from(pendingNotifications);
    pendingNotifications.clear();
    await act(async () => {
      await Promise.all(notifications.map((close) => close()));
    });
    await waitFor(() => {
      for (const client of ownedQueryClients) expect(client.isMutating()).toBe(0);
    });
    await waitFor(() => {
      for (const client of ownedQueryClients) expect(client.isFetching()).toBe(0);
    });
  } finally {
    cleanup();
    for (const client of ownedQueryClients) client.clear();
    ownedQueryClients.clear();
    await act(async () => { message.destroy(); });
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
    if (originalExecCommand) {
      Object.defineProperty(document, 'execCommand', originalExecCommand);
    } else {
      Reflect.deleteProperty(document, 'execCommand');
    }
  }
}

function decodePowerShellCommand(command: string): string {
  const encoded = command.replace(/^powershell -NoProfile -EncodedCommand /, '');
  const binary = atob(encoded);
  let decoded = '';
  for (let index = 0; index < binary.length; index += 2) {
    decoded += String.fromCharCode(binary.charCodeAt(index) | (binary.charCodeAt(index + 1) << 8));
  }
  return decoded;
}

// Startup config is stored only in the database: the browser allows only auth state, the msw cookie, and the list view preference.
const AUTH_STORAGE_KEY = 'aw-auth';
const INFRA_STORAGE_KEYS = new Set([AUTH_STORAGE_KEY, 'MSW_COOKIE_STORE', 'autowonder.executors.view']);

function unexpectedLocalStorageKeys(): string[] {
  const keys: string[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && !INFRA_STORAGE_KEYS.has(key)) keys.push(key);
  }
  return keys;
}

function renderPage(queryRetry: boolean | number = false, staleTime = 0, entry = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: queryRetry, retryDelay: 0, staleTime } } });
  ownedQueryClients.add(queryClient);
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[entry]}><ExecutorListPage /></MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

describe('ExecutorListPage', () => {
  afterEach(cleanupExecutorListPage);

  beforeEach(() => {
    localStorage.setItem('aw-auth', JSON.stringify({
      state: {
        accessToken: null,
        refreshToken: null,
        user: null,
        currentWorkspace: { id: 1, name: 'O', description: '' },
        accessLevel: 'ADMIN',
      },
      version: 2,
    }));
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    // The page's default view is now Group by Squad; the existing grouping cases in this file were written for the Group by Agent view,
    // so we pin the old view per case here; new persistence-related cases override this value inside their own test bodies.
    localStorage.setItem('autowonder.executors.view', 'agent');
    resetExecutorLaunchConfigStore();
    vi.restoreAllMocks();
  });

  it('switches a routed create draft and its visible validation without changing values', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    let created: Record<string, unknown> | undefined;
    server.use(
      mockSameNameAgents(), ...mockSquadApis(), mockEmptyExecutors(),
      http.get('/api/executor-model-catalogs/:provider', () => HttpResponse.json({ success: false, code: '10000', message: 'unavailable' })),
      http.post('/api/agents/40170/executors', async ({ request }) => {
        created = await request.json() as Record<string, unknown>;
        return HttpResponse.json({ success: true, data: { id: 20000, agentId: 40170, ...created, token: 'unchanged-token', configVersion: 1 } });
      }),
    );
    const router = createMemoryRouter([{ path: '/', element: <ExecutorListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ownedQueryClients.add(client);
    const { container } = render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    const page = within(container);
    const create = await page.findByRole('button', { name: 'Create executor' });
    await act(async () => { await user.click(create); });
    const dialog = await findModalByTitle('Create executor');
    await act(async () => { await user.type(within(dialog).getByLabelText('Executor name'), '<b>My machine</b>'); });
    await act(async () => { await user.click(within(dialog).getByRole('button', { name: 'OK' })); });
    expect(await within(dialog).findByText('Select an owning Agent')).toBeInTheDocument();
    const draft = within(dialog).getByLabelText('Executor name');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(await within(dialog).findByText('Select an owning Agent')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Executor name')).toBe(draft);
    expect(draft).toHaveValue('<b>My machine</b>');
    expect(within(dialog).queryByRole('button', { name: 'Increase Value' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Decrease Value' })).not.toBeInTheDocument();
    expect(within(dialog).getByText('Platform memory (recommended)')).toBeInTheDocument();
    expect(within(dialog).getByText('Auto (default)')).toBeInTheDocument();
    expect(within(dialog).getByText('Medium')).toBeInTheDocument();
    expect(page.getByRole('button', { name: 'Create executor' })).toBeInTheDocument();
    const concurrent = within(dialog).getByLabelText('Maximum concurrent tasks');
    await act(async () => { await user.clear(concurrent); });
    await act(async () => { await user.type(concurrent, '5'); });
    await act(async () => { await user.click(within(dialog).getByRole('combobox', { name: 'Owning Agent' })); });
    const agent = await screen.findByText('全栈开发 (开发+评审双人组)');
    await act(async () => { await user.click(agent); });
    await act(async () => { await user.click(within(dialog).getByRole('button', { name: 'Qoder CLI CN' })); });
    expect(within(dialog).getByRole('button', { name: 'Qoder CLI CN' })).toHaveAttribute('aria-pressed', 'true');
    await selectInForm(user, dialog, 'Reasoning effort', 'Low');
    await selectInForm(user, dialog, 'Context window', '1M');
    await selectInForm(user, dialog, 'Qoder model', 'Ultimate');
    await selectInForm(user, dialog, 'Memory mode', 'Local Agent memory');
    await act(async () => { await user.click(within(dialog).getByRole('button', { name: 'OK' })); });
    await screen.findByText('Executor created');
    expect(created).toEqual({ name: '<b>My machine</b>', clientKind: 'QODER_CN_CLI', memoryMode: 'provider-local', maxConcurrentDispatches: 5, model: 'ultimate', reasoningEffort: 'low', contextWindow: '1000000' });
  }, 15_000);

  it('bounds create concurrency through keyboard arrows without spinner controls', async () => {
    const user = userEvent.setup();
    server.use(mockSameNameAgents(), ...mockSquadApis(), mockEmptyExecutors());
    renderPage();
    const create = await screen.findByRole('button', { name: 'Create executor' });
    await act(async () => { await user.click(create); });
    const dialog = screen.getByRole('dialog');
    const concurrent = within(dialog).getByLabelText('Maximum concurrent tasks');
    expect(within(dialog).queryByRole('button', { name: 'Increase Value' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Decrease Value' })).not.toBeInTheDocument();
    await act(async () => { await user.clear(concurrent); });
    await act(async () => { await user.type(concurrent, '9'); });
    await act(async () => { await user.keyboard('{ArrowUp}'); });
    await act(async () => { await user.keyboard('{ArrowUp}'); });
    expect(concurrent).toHaveValue('10');
    await act(async () => { await user.clear(concurrent); });
    await act(async () => { await user.type(concurrent, '2'); });
    await act(async () => { await user.keyboard('{ArrowDown}'); });
    await act(async () => { await user.keyboard('{ArrowDown}'); });
    expect(concurrent).toHaveValue('1');
  });

  it('keeps an issued token unchanged when toggling visibility by keyboard and switching locale', async () => {
    await i18n.changeLanguage('en-US');
    const user = userEvent.setup();
    server.use(
      mockSameNameAgents(), ...mockSquadApis(), mockEmptyExecutors(),
      http.post('/api/agents/40170/executors', () => HttpResponse.json({
        success: true, data: { id: 20000, agentId: 40170, name: 'token-test', token: 'unchanged-token', configVersion: 1 },
      })),
    );
    const { container } = renderPage();
    const create = await within(container).findByRole('button', { name: 'Create executor' });
    await act(async () => { await user.click(create); });
    const dialog = await findModalByTitle('Create executor');
    await act(async () => { await user.type(within(dialog).getByLabelText('Executor name'), 'token-test'); });
    await act(async () => { await user.click(within(dialog).getByRole('combobox', { name: 'Owning Agent' })); });
    const agent = await screen.findByText('全栈开发 (开发+评审双人组)');
    await act(async () => { await user.click(agent); });
    await act(async () => { await user.click(within(dialog).getByRole('button', { name: 'OK' })); });
    const issued = await findModalByTitle('Executor created');
    const token = within(issued).getByDisplayValue('unchanged-token');
    expect(token).toHaveAttribute('type', 'password');
    await act(async () => {
      within(issued).getByRole('button', { name: 'Show' }).focus();
      await user.keyboard('{Enter}');
    });
    expect(token).toHaveAttribute('type', 'text');
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(within(issued).getByDisplayValue('unchanged-token')).toBe(token);
    await act(async () => { await user.click(within(issued).getByRole('button', { name: 'Hide' })); });
    expect(token).toHaveAttribute('type', 'password');
    expect(token).toHaveValue('unchanged-token');
  });

  it('switches a routed startup draft while preserving the unsaved preview and form values', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', name: '<b>My machine</b>', agentName: '<b>My Agent</b>' });
    const router = createMemoryRouter([{ path: '/', element: <ExecutorListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ownedQueryClients.add(client);
    const { container } = render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    const page = within(container);
    const row = await page.findByRole('button', { name: '<b>My machine</b>' });
    const header = page.getByText('<b>My Agent</b> (Unassigned)');
    await user.click(page.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · <b>My machine</b>');
    await within(dialog).findByText(/--model auto/);
    const concurrency = within(dialog).getByLabelText('Maximum concurrent tasks');
    await user.clear(concurrency);
    await user.type(concurrency, '7');
    await waitFor(() => expect(previewedCommand(dialog)).toContain('--max-tasks 7'));
    const command = within(dialog).getByLabelText('Command preview').textContent;
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(page.getByText('<b>My Agent</b> (Unassigned)')).toBe(header);
    expect(page.getByRole('button', { name: '<b>My machine</b>' })).toBe(row);
    expect(page.getByText('1 Executor')).toBeInTheDocument();
    // The prototype group header only shows non-zero status badges; an executor that defaults to OFFLINE renders only Offline 1
    expect(page.getByText('Offline 1')).toBeInTheDocument();
    expect(page.queryByText('Online 0')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Select this option')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Maximum concurrent tasks')).toBe(concurrency);
    expect(concurrency).toHaveValue('7');
    expect(within(dialog).getByLabelText('Command preview').textContent).toBe(command);
    expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));
    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
    expect(launchConfigUpdatesFor(10000).at(-1)).toMatchObject({ memoryMode: 'platform', model: 'auto', reasoningEffort: 'medium', contextWindow: '260000', maxConcurrentDispatches: 7, version: 1 });
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });

  it('relocalizes a cached launch failure and retains its raw backend reason for unknown errors', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.get('/api/executors/10000/launch-config', () => HttpResponse.json({ success: false, code: '10000', message: 'Network Error' })));
    const router = createMemoryRouter([{ path: '/', element: <ExecutorListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ownedQueryClients.add(client);
    const { container } = render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    const page = within(container);
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(page.getByRole('button', { name: /Startup command$/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    expect((await within(dialog).findAllByText('Failed to read the startup configuration. A command cannot be generated.')).length).toBe(2);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(dialog).getAllByText('Failed to read the startup configuration. A command cannot be generated.')).toHaveLength(2);
    expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeDisabled();
    expect(launchErrorMessage(new ApiError('__proto__', '<b>Original reason</b>', null), 'fallback')).toBe('<b>Original reason</b>');
    expect(updateStatusLabel('__proto__')).toBe('__proto__');
    expect(updateStatusColor('__proto__')).toBe('default');
    expect(describeUpdateAllResult({ targetVersion: '1.2.3', total: 1, scheduled: 1, alreadyUpToDate: 0, skipped: [] })).toBe('Target version 1.2.3; Command sent to 1 Executor');
  });

  it('uses the completion locale for an in-flight startup save and keeps the English save payload canonical', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    let complete!: () => void;
    const response = new Promise<void>((resolve) => { complete = resolve; });
    pendingResponses.add(complete);
    let saved: Record<string, unknown> | undefined;
    server.use(http.put('/api/executors/10000/launch-config', async ({ request }) => {
      saved = await request.json() as Record<string, unknown>;
      await response;
      return HttpResponse.json({ success: true, data: { ...saved, version: 2 } });
    }));
    const router = createMemoryRouter([{ path: '/', element: <ExecutorListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ownedQueryClients.add(client);
    const { container } = render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    const page = within(container);
    try {
      await expandAgentGroup(user, 'A (Unassigned)', container);
      await user.click(page.getByRole('button', { name: /Startup command$/ }));
      const dialog = await findModalByTitle('Startup command · dev-machine-01');
      await within(dialog).findByText(/--model auto/);
      const input = within(dialog).getByLabelText('Maximum concurrent tasks');
      await user.clear(input);
      await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));
      expect(await within(dialog).findByText('Enter an integer from 1 to 10')).toBeInTheDocument();
      await act(async () => { await i18n.changeLanguage('en-US'); });
      expect(await within(dialog).findByText('Enter an integer from 1 to 10')).toBeInTheDocument();
      expect(input).toHaveValue('');
      await user.clear(input);
      await user.type(input, '6');
      await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));
      await waitFor(() => expect(saved).toMatchObject({ model: 'auto', reasoningEffort: 'medium', contextWindow: '260000', memoryMode: 'platform', maxConcurrentDispatches: 6, version: 1 }));
      await act(async () => { await i18n.changeLanguage('zh-CN'); });
    } finally {
      await act(async () => { complete(); });
    }
    await waitFor(() => expect(client.isMutating()).toBe(0));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
  });

  it('refreshes an open routed detail drawer and retained bulk results with raw server reasons intact', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    serveExecutor({ name: '<b>Kept machine</b>', version: '1.0.0', modelName: 'Catalog original name', status: 'ONLINE', lastStartedAt: 'invalid-date', upgradeAvailable: true, upgradeSupported: true, versionComparable: true });
    server.use(
      http.get('/api/platform/runtime-auto-update', () => HttpResponse.json({ success: true, data: { executorAutoUpdateEnabled: false, targetVersion: '1.2.3' } })),
      http.post('/api/executors/update-all', () => HttpResponse.json({ success: true, data: { targetVersion: '1.2.3', total: 3, scheduled: 1, alreadyUpToDate: 1, skipped: [{ executorId: 77, executorName: '<em>Kept name</em>', reason: '<b>Original reason</b>' }] } })),
    );
    const router = createMemoryRouter([{ path: '/', element: <ExecutorListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ownedQueryClients.add(client);
    const { container } = render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    const page = within(container);
    await expandAgentGroup(user, 'A (Unassigned)', container);
    expect(page.getByText('—')).toBeInTheDocument();
    await user.click(page.getByRole('button', { name: '<b>Kept machine</b>' }));
    const drawer = await screen.findByRole('dialog');
    await within(drawer).findByText('Runtime information');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(drawer).getByText('Runtime information')).toBeInTheDocument();
    expect(within(drawer).getByText('Current version')).toBeInTheDocument();
    expect(within(drawer).getByText('Connection credentials')).toBeInTheDocument();
    expect([...page.getAllByText('Catalog original name'), ...within(drawer).getAllByText('Catalog original name')]).toHaveLength(2);
    expect(within(drawer).getByText('<b>Kept machine</b> · Executor details')).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Close' }));
    await user.click(page.getByRole('button', { name: 'Update all' }));
    const dialog = await findModalByTitle('Update all');
    expect(within(dialog).getByText('Target version 1.2.3. 1 Executor in the current selection can be updated.')).toBeInTheDocument();
    expect(within(dialog).getByText('Automatic updates are disabled. Skipped Executors will not retry automatically; handle each one in the results.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Send update commands' }));
    const result = await findModalByTitle('Bulk update commands sent');
    expect(within(result).getByText('Target version 1.2.3; Command sent to 1 Executor; 1 Executor already up to date; 1 Executor skipped')).toBeInTheDocument();
    expect(within(result).getByText('<em>Kept name</em>')).toBeInTheDocument();
    expect(within(result).getByText('· <b>Original reason</b>')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(within(result).getByText('Bulk update commands sent')).toBeInTheDocument();
    expect(within(result).getByText('Target version 1.2.3; Commands sent to 1 Executors; 1 Executors already up to date; 1 Executors skipped')).toBeInTheDocument();
  });

  it.each([
    ['REQUESTED', 'Request sent. Waiting for the client response.', 'Request sent. Waiting for the client response.'],
    ['FAILED', 'Send failed. Try again later.', 'Send failed. Try again later.'],
    ['TIMED_OUT', 'No heartbeat was received after the restart. Check the client.', 'No heartbeat was received after the restart. Check the client.'],
    ['COMPLETED', 'The client has restarted and is online.', 'The client has restarted and is online.'],
  ])('relocalizes a held SYSTEM restart %s without another query or rebuilding its drawer', async (status, chinese, english) => {
    const user = userEvent.setup();
    const executor = mockExecutor({ name: '<b>Send failed. Try again later.</b>', restart: { requestId: 'r1', status, messageOrigin: 'SYSTEM', message: chinese, issuedAt: '2026-09-01T00:00:00Z', update: false } });
    let requests = 0;
    server.use(http.get('/api/executors', () => { requests += 1; return HttpResponse.json({ success: true, data: [executor] }); }));
    const { queryClient, container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: executor.name }));
    const drawer = screen.getByRole('dialog');
    const drawerRoot = drawer.closest('.ant-drawer') as HTMLElement;
    const rawCache = queryClient.getQueryData(['executors', undefined, []]);
    expect(within(drawer).getByText(chinese)).toBeInTheDocument();
    const before = requests;
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(drawer).getByText(english)).toBeInTheDocument();
    expect(within(drawerRoot).getByRole('dialog')).toBe(drawer);
    expect(within(container).getByRole('button', { name: executor.name })).toBeInTheDocument();
    expect(queryClient.getQueryData(['executors', undefined, []])).toBe(rawCache);
    expect(requests).toBe(before);
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(within(drawer).getByText(chinese)).toBeInTheDocument();
    expect(requests).toBe(before);
  });

  it.each([
    ['REQUESTED', 'Request sent. Waiting for the client response.', 'Request sent. Waiting for the client response.', 'info-circle'],
    ['FAILED', 'Send failed. Try again later.', 'Send failed. Try again later.', 'close-circle'],
    ['TIMED_OUT', 'No heartbeat was received after the restart. Check the client.', 'No heartbeat was received after the restart. Check the client.', 'close-circle'],
    ['COMPLETED', 'The client has restarted and is online.', 'The client has restarted and is online.', 'check-circle'],
  ].flatMap(([status, chinese, english, glyph]) => [
    ['zh-CN', status, chinese, glyph], ['en-US', status, english, glyph],
  ]))('hides the installed decorative restart Alert icon in %s for %s', async (locale, status, description, glyph) => {
    await i18n.changeLanguage(locale);
    const user = userEvent.setup();
    serveExecutor({ restart: { requestId: 'r1', status, messageOrigin: 'SYSTEM', message: 'Original status message', issuedAt: '2026-09-01T00:00:00Z', update: false } });
    renderPage();
    await expandAgentGroup(user, locale === 'zh-CN' ? 'A (Unassigned)' : 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'dev-machine-01' }));
    const drawer = screen.getByRole('dialog');
    const alert = within(drawer).getAllByRole('alert').find((candidate) => within(candidate).queryByText(description));
    expect(alert).toBeDefined();
    const installedIcon = within(alert!).getByRole('img', { hidden: true });
    expect(installedIcon).toHaveAttribute('aria-label', glyph);
    expect(within(alert!).queryByRole('img')).not.toBeInTheDocument();
    expect(installedIcon).toHaveAttribute('aria-hidden', 'true');
    expect(within(alert!).getByText(description)).toBeInTheDocument();
  });

  it.each([
    ['CLIENT', 'FAILED', 'Client send failed, retry later'],
    [undefined, 'FAILED', 'Client send failed, retry later'],
    ['UNKNOWN', 'FAILED', '<b>Client original text</b>'],
    ['SYSTEM', '__proto__', '<b>Unknown status</b>'],
  ])('keeps cached raw restart origin %s/status %s intact across language switches', async (messageOrigin, status, raw) => {
    const user = userEvent.setup();
    serveExecutor({ restart: { requestId: 'r1', status, messageOrigin, message: raw, issuedAt: '2026-09-01T00:00:00Z', update: false } });
    const { container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: 'dev-machine-01' }));
    const drawer = screen.getByRole('dialog');
    for (const locale of ['en-US', 'zh-CN']) {
      await act(async () => { await i18n.changeLanguage(locale); });
      expect(within(drawer).getByText(raw)).toBeInTheDocument();
      expect(within(drawer).queryByText('Send failed. Try again later.')).not.toBeInTheDocument();
      expect(drawer.querySelector('b')).toBeNull();
    }
  });

  it('uses the completion locale for an in-flight SYSTEM restart failure', async () => {
    const user = userEvent.setup();
    serveExecutor({ status: 'ONLINE', restartSupported: true, updateRestartSupported: true });
    let complete!: () => void;
    let posted = false;
    const pending = new Promise<void>((resolve) => { complete = resolve; });
    pendingResponses.add(complete);
    server.use(http.post('/api/executors/10000/restart', async () => {
      posted = true;
      await pending;
      return HttpResponse.json({ success: true, data: { requestId: 'r1', status: 'FAILED', messageOrigin: 'SYSTEM', message: 'Send failed. Try again later.' } });
    }));
    const { queryClient, container } = renderPage();
    try {
      await expandAgentGroup(user, 'A (Unassigned)', container);
      await user.click(within(container).getByRole('button', { name: 'dev-machine-01' }));
      const drawer = screen.getByRole('dialog');
      await user.click(within(drawer).getByRole('button', { name: 'Restart client' }));
      await waitFor(() => expect(posted).toBe(true));
      await act(async () => { await i18n.changeLanguage('en-US'); });
    } finally {
      await act(async () => { complete(); });
    }
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(await screen.findByText('Send failed. Try again later.')).toBeInTheDocument();
  });

  it('relocalizes a retained batch result using finite reason codes and keeps raw collisions and names', async () => {
    const user = userEvent.setup();
    serveExecutor({ status: 'ONLINE', upgradeAvailable: true, upgradeSupported: true, versionComparable: true });
    let batches = 0;
    server.use(http.post('/api/executors/update-all', () => {
      batches += 1;
      return HttpResponse.json({ success: true, data: { targetVersion: '1.2.3', total: 5, scheduled: 1, alreadyUpToDate: 0, skipped: [
        { executorId: 11, executorName: '<b>An update is already in progress.</b>', reasonCode: 'ACTIVE_TASK', reason: 'An update is already in progress.' },
        { executorId: 12, executorName: 'The client does not support remote updates.', reasonCode: 'UNSUPPORTED_CLIENT', reason: 'The client does not support remote updates.' },
        { executorId: 13, executorName: '<i>Old record</i>', reason: 'An update is already in progress.' },
        { executorId: 14, executorName: '<i>Unknown code</i>', reasonCode: '__proto__', reason: '<b>Unknown original text</b>' },
      ] } });
    }));
    const { queryClient, container } = renderPage();
    await within(container).findByText('A (Unassigned)');
    await user.click(within(container).getByRole('button', { name: 'Update all' }));
    const confirm = await findModalByTitle('Update all');
    await user.click(within(confirm).getByRole('button', { name: 'Send update commands' }));
    const result = await findModalByTitle('Bulk update commands sent');
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    const beforeQueries = queryClient.getQueryCache().getAll().map((query) => [query.queryHash, query.state.dataUpdatedAt]);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    // The ACTIVE_TASK code relocalizes to the same English as the colliding raw reason (the legacy record), so both render identically in en-US as well.
    expect(within(result).getAllByText('· An update is already in progress.')).toHaveLength(2);
    expect(within(result).getByText('· The client does not support remote updates.')).toBeInTheDocument();
    expect(within(result).getByText('· <b>Unknown original text</b>')).toBeInTheDocument();
    expect(within(result).getByText('<b>An update is already in progress.</b>')).toBeInTheDocument();
    expect(within(result).getByText('The client does not support remote updates.')).toBeInTheDocument();
    expect(result.querySelector('b')).toBeNull();
    expect(batches).toBe(1);
    expect(queryClient.getQueryCache().getAll().map((query) => [query.queryHash, query.state.dataUpdatedAt])).toEqual(beforeQueries);
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(within(result).getAllByText('· An update is already in progress.')).toHaveLength(2);
    expect(within(result).getByText('· The client does not support remote updates.')).toBeInTheDocument();
    expect(batches).toBe(1);
  });

  it('renders agent selector and create button', async () => {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [],
      })),
    );
    renderPage();
    expect(await screen.findByText('Executor management')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create executor/ })).toBeInTheDocument();
  });

  it('shows every executor under its owning agent group once the group is expanded', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-01', status: 'OFFLINE', clientKind: 'QODER_CLI', lastHeartbeat: null, gmtCreate: '2026-07-01' }],
      })),
    );
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');

    expect(screen.getByText('runner-01')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.queryByText(/Please select an Agent in the top right/)).not.toBeInTheDocument();
  });

  it('shows machine hostname and ip in the list so same-agent executors are distinguishable', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-mac', status: 'ONLINE', clientKind: 'QODER_CLI', lastConnectIp: '203.0.113.50', lastConnectHostname: 'build-mac-01', lastHeartbeat: null, gmtCreate: '2026-07-01' },
          { id: 11, agentId: 1, agentName: 'Alpha', name: 'runner-legacy', status: 'OFFLINE', clientKind: 'CLAUDE_CODE', lastConnectIp: '203.0.113.51', lastConnectHostname: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
          { id: 12, agentId: 1, agentName: 'Alpha', name: 'runner-never', status: 'OFFLINE', clientKind: 'CLAUDE_CODE', lastConnectIp: null, lastConnectHostname: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
        ],
      })),
    );
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');

    expect(screen.getAllByText('Machine').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('build-mac-01')).toBeInTheDocument();
    expect(screen.getByText('203.0.113.50')).toBeInTheDocument();
    // When an older client did not report a hostname, the IP is still on the secondary line, so the two machines remain distinguishable
    expect(screen.getByText('203.0.113.51')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'runner-mac' }));
    expect((await screen.findAllByText('Hostname')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Connection IP').length).toBeGreaterThanOrEqual(1);
  });

  it('renders version column with reported version or dash fallback', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-ver', status: 'ONLINE', clientKind: 'QODER_CLI', version: '0.2.152', lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
          { id: 11, agentId: 1, agentName: 'Alpha', name: 'runner-legacy', status: 'OFFLINE', clientKind: 'CLAUDE_CODE', version: null, lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
        ],
      })),
    );
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');

    expect(screen.getAllByText('Client / version').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('0.2.152')).toBeInTheDocument();
    expect(screen.getByText('Version not reported')).toBeInTheDocument();
  });

  it('renders current model with display name, id fallback, or not-reported fallback', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-named', status: 'ONLINE', clientKind: 'QODER_CLI', version: '0.2.152', model: 'qoder3-coder-plus', modelName: 'Qoder3 Coder Plus', lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
          { id: 11, agentId: 1, agentName: 'Alpha', name: 'runner-id-only', status: 'ONLINE', clientKind: 'QODER_CLI', version: '0.2.152', model: 'qoder3-next', modelName: null, lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
          { id: 12, agentId: 1, agentName: 'Alpha', name: 'runner-legacy', status: 'OFFLINE', clientKind: 'CLAUDE_CODE', version: null, model: null, modelName: null, lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
        ],
      })),
    );
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');

    expect(screen.getByText('Qoder3 Coder Plus')).toBeInTheDocument();
    expect(screen.getByText('qoder3-next')).toBeInTheDocument();
    expect(screen.getByText('Model not reported')).toBeInTheDocument();
  });

  it('shows the current model in the detail drawer', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-named', status: 'ONLINE', clientKind: 'QODER_CLI', version: '0.2.152', model: 'qoder3-coder-plus', modelName: 'Qoder3 Coder Plus', lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
          { id: 11, agentId: 1, agentName: 'Alpha', name: 'runner-legacy', status: 'OFFLINE', clientKind: 'CLAUDE_CODE', version: null, model: null, modelName: null, lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' },
        ],
      })),
    );
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'runner-named' }));

    expect(await screen.findByText('Current model')).toBeInTheDocument();
    expect(screen.getAllByText('Qoder3 Coder Plus').length).toBeGreaterThanOrEqual(2);
  });

  it('opens the startup dialog with the launch config persisted in the database', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', name: 'qoder-runner', agentName: 'Alpha' });
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · qoder-runner');

    expect(within(dialog).getByText('Qoder model')).toBeInTheDocument();
    expect(within(dialog).getByText('Reasoning effort')).toBeInTheDocument();
    expect(within(dialog).getByText('Context window')).toBeInTheDocument();
    // Both the form and the preview come from the server: the form is filled with the database values, and the server assembles the command from the same config
    await expectContextWindowSelected(dialog, '260K', '260000');
    expect(unexpectedLocalStorageKeys()).toEqual([]);
  });

  it('copies the server-generated command when the Clipboard API is unavailable', async () => {
    const user = userEvent.setup();
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: execCommand,
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    serveExecutor({ clientKind: 'QODER_CLI', name: 'qoder-runner', agentName: 'Alpha' });
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · qoder-runner');
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('selects target agent in create modal', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [],
      })),
    );
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Create executor/ }));

    expect(within(screen.getByRole('dialog', { name: 'Create executor' })).getByText('Owning Agent')).toBeInTheDocument();
    expect(screen.getAllByText('Select Agent').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Qoder CLI')).toBeInTheDocument();
    expect(screen.getByText('Qoder CLI CN')).toBeInTheDocument();
    expect(screen.queryByText('Claude Code')).not.toBeInTheDocument();
    expect(screen.queryByText('Codex CLI')).not.toBeInTheDocument();
    expect(screen.queryByText('Cursor CLI')).not.toBeInTheDocument();
    expect(screen.getByText('Memory mode')).toBeInTheDocument();
    expect(screen.getByText('Qoder model')).toBeInTheDocument();
    expect(screen.getByText('Reasoning effort')).toBeInTheDocument();
    expect(screen.getByText('Context window')).toBeInTheDocument();
  });

  function mockAgent(id: number, name: string, squadNames: string[] | null = null) {
    return {
      id, name, avatarUrl: null, status: 'ONLINE', onlineVersionId: null,
      editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01',
      squadNames,
    };
  }

  // The owner label comes from squadNames in GET /api/agents; GET /api/squads only provides the filter dropdown,
  // so there is no longer a need to stub a details endpoint for each squad here.
  function mockSquadApis() {
    const squad = (id: number, name: string) => ({
      id, name, description: '', ownerId: 1, version: 0,
      gmtCreate: '2026-07-11T08:45:10.909+00:00',
      memberAgentIds: null, memberCount: 0,
    });
    return [
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          squad(40131, '独立开发者小队'),
          squad(40132, '开发+评审双人组'),
          squad(40133, 'Quality assurance squad'),
        ],
      })),
    ];
  }

  function mockSameNameAgents() {
    return http.get('/api/agents', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: [
        mockAgent(40169, '全栈开发', ['独立开发者小队']),
        mockAgent(40170, '全栈开发', ['开发+评审双人组']),
        mockAgent(40171, '代码评审', ['开发+评审双人组', 'Quality assurance squad']),
        mockAgent(40172, '测试工程师'),
      ],
    }));
  }

  function mockEmptyExecutors() {
    return http.get('/api/executors', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: [],
    }));
  }

  async function openAgentDropdownInCreateModal(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: /Create executor/ }));
    const createDialog = await screen.findByRole('dialog', { name: 'Create executor' });
    const agentSelect = within(createDialog).getAllByRole('combobox')[0];
    await user.click(agentSelect);
    return { createDialog, agentSelect };
  }

  it('distinguishes same-named agents by squad suffix in the create modal dropdown', async () => {
    const user = userEvent.setup();
    server.use(mockSameNameAgents(), ...mockSquadApis(), mockEmptyExecutors());
    renderPage();

    await openAgentDropdownInCreateModal(user);

    expect(await screen.findByText('全栈开发 (独立开发者小队)')).toBeInTheDocument();
    expect(screen.getByText('全栈开发 (开发+评审双人组)')).toBeInTheDocument();
    expect(screen.getByText('代码评审 (开发+评审双人组, Quality assurance squad)')).toBeInTheDocument();
    expect(screen.getByText('测试工程师 (Unassigned)')).toBeInTheDocument();
  });

  it('filters the agent dropdown by squad name', async () => {
    const user = userEvent.setup();
    server.use(mockSameNameAgents(), ...mockSquadApis(), mockEmptyExecutors());
    renderPage();

    const { agentSelect } = await openAgentDropdownInCreateModal(user);
    expect(await screen.findByText('代码评审 (开发+评审双人组, Quality assurance squad)')).toBeInTheDocument();

    await user.type(agentSelect, 'Quality assurance');

    expect(screen.getByText('代码评审 (开发+评审双人组, Quality assurance squad)')).toBeInTheDocument();
    expect(screen.queryByText('全栈开发 (独立开发者小队)')).not.toBeInTheDocument();
    expect(screen.queryByText('全栈开发 (开发+评审双人组)')).not.toBeInTheDocument();
    expect(screen.queryByText('测试工程师 (Unassigned)')).not.toBeInTheDocument();
  });

  it('still submits the selected agent id after the label gains a squad suffix', async () => {
    const user = userEvent.setup();
    let createdPathname: string | null = null;
    let createBody: Record<string, unknown> | null = null;
    server.use(
      mockSameNameAgents(),
      ...mockSquadApis(),
      mockEmptyExecutors(),
      http.post('/api/agents/40170/executors', async ({ request }) => {
        createdPathname = new URL(request.url).pathname;
        createBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { id: 20, agentId: 40170, name: 'runner-01', token: 'exec_squad_token' },
        });
      }),
    );
    renderPage();

    await openAgentDropdownInCreateModal(user);
    await user.click(await screen.findByText('全栈开发 (开发+评审双人组)'));

    await user.type(screen.getByPlaceholderText('Example: dev-machine-01'), 'runner-01');
    await user.click(screen.getByRole('dialog', { name: 'Create executor' }).querySelector('.ant-modal-footer button.ant-btn-primary')!);

    await screen.findByText('Executor created');
    expect(createdPathname).toBe('/api/agents/40170/executors');
    expect(createBody).toMatchObject({ name: 'runner-01', clientKind: 'QODER_CLI' });
  });

  it('shows creation success without driving read/write members into credential flows', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    let commandRequests = 0;
    server.use(
      mockSameNameAgents(),
      ...mockSquadApis(),
      mockEmptyExecutors(),
      http.post('/api/agents/40170/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { id: 20, agentId: 40170, name: 'runner-01', token: null, clientKind: 'QODER_CLI' },
      })),
      http.post('/api/executors/:id/launch-command', () => {
        commandRequests += 1;
        return HttpResponse.json({ success: false, code: '10403', message: 'denied' });
      }),
    );
    renderPage();

    await openAgentDropdownInCreateModal(user);
    await user.click(await screen.findByText('全栈开发 (开发+评审双人组)'));
    await user.type(screen.getByPlaceholderText('Example: dev-machine-01'), 'runner-01');
    await user.click(screen.getByRole('dialog', { name: 'Create executor' }).querySelector('.ant-modal-footer button.ant-btn-primary')!);

    // Non-admin creation succeeds: show the success and the admin credential-retrieval guidance, without the token box or a command-endpoint request.
    expect(await screen.findByText('Executor created. The plaintext token is available to administrators only; ask an administrator to retrieve it and hand it over.')).toBeInTheDocument();
    expect(screen.queryByText('Copy and save the token now. It cannot be viewed again after closing this dialog.')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Token:')).not.toBeInTheDocument();
    expect(commandRequests).toBe(0);
  });

  it('keeps agent squad suffixes from the agent list when the squad list request fails', async () => {
    const user = userEvent.setup();
    server.use(
      mockSameNameAgents(),
      mockEmptyExecutors(),
      http.get('/api/squads', () => new HttpResponse(null, { status: 500 })),
    );
    renderPage();

    await openAgentDropdownInCreateModal(user);

    // The label depends only on squadNames from /api/agents; even if the filter dropdown fails, it must not degrade into indistinguishable same names.
    expect(await screen.findByText('全栈开发 (独立开发者小队)')).toBeInTheDocument();
    expect(screen.getByText('全栈开发 (开发+评审双人组)')).toBeInTheDocument();
    expect(screen.getByText('代码评审 (开发+评审双人组, Quality assurance squad)')).toBeInTheDocument();
  });

  it('loads separate dynamic catalogs for Qoder and QoderCN in the create modal', async () => {
    const user = userEvent.setup();
    const catalogRequests: string[] = [];
    server.use(
      http.get('/api/executor-model-catalogs/qoder', () => {
        catalogRequests.push('qoder');
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            provider: 'qoder',
            models: [{ id: 'qoder-model-id', name: 'Qoder dynamic model' }],
            lastSuccessfulAt: '2026-09-01T00:00:00Z',
          },
        });
      }),
      http.get('/api/executor-model-catalogs/qodercn', () => {
        catalogRequests.push('qodercn');
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            provider: 'qodercn',
            models: [{ id: 'qodercn-model-id', name: 'QoderCN dynamic model' }],
            lastSuccessfulAt: '2026-09-01T00:00:00Z',
          },
        });
      }),
    );
    renderPage();

    expect(catalogRequests).toEqual([]);
    await user.click(await screen.findByRole('button', { name: /Create executor/ }));
    const dialog = screen.getByRole('dialog', { name: 'Create executor' });
    expect(await within(dialog).findByText('Qoder dynamic model')).toBeInTheDocument();
    expect(catalogRequests).toEqual(['qoder']);

    await user.click(within(dialog).getByText('Qoder CLI CN'));
    expect(await within(dialog).findByText('QoderCN dynamic model')).toBeInTheDocument();
    expect(catalogRequests).toEqual(['qoder', 'qodercn']);
    expect(within(dialog).queryByText('Qoder dynamic model')).not.toBeInTheDocument();
  });

  it.each([
    ['empty catalog', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { provider: 'qoder', models: [], lastSuccessfulAt: null },
    }), 'success'],
    ['catalog 404', () => HttpResponse.json({ success: false, code: '404', message: 'not found', traceId: null }, { status: 404 }), 'error'],
    ['catalog server error', () => HttpResponse.json({ success: false, code: '500', message: 'unavailable', traceId: null }, { status: 500 }), 'error'],
  ])('falls back to static Qoder models after the %s query settles', async (_scenario, response, queryStatus) => {
    const user = userEvent.setup();
    const catalogRequestStarted = vi.fn();
    let resolveCatalogResponse!: () => void;
    const catalogResponse = new Promise<void>((resolve) => {
      resolveCatalogResponse = resolve;
    });
    pendingResponses.add(resolveCatalogResponse);
    server.use(http.get('/api/executor-model-catalogs/qoder', async () => {
      catalogRequestStarted();
      await catalogResponse;
      return response();
    }));
    const { queryClient, container } = renderPage(3);
    let dialog!: HTMLElement;

    try {
      await user.click(await within(container).findByRole('button', { name: /Create executor/ }));
      dialog = await findModalByTitle('Create executor');
      await waitFor(() => expect(catalogRequestStarted).toHaveBeenCalledTimes(1));
    } finally {
      await act(async () => { resolveCatalogResponse(); });
    }
    await waitFor(() => {
      const query = queryClient.getQueryState(['executor-model-catalog', 'qoder']);
      expect(query?.fetchStatus).toBe('idle');
      expect(query?.status).toBe(queryStatus);
      expect(catalogRequestStarted).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));

    await user.click(within(dialog).getByRole('combobox', { name: 'Qoder model' }));
    expect(await screen.findByText('Qwen3.7-Plus')).toBeInTheDocument();
  });

  it('keeps create manageable for read/write roles unless the role marks executors read-only', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );
    renderPage();

    // New semantics: executor operations are governed by read-write level + the role's EXECUTOR read-only domain; the create modal opens when read-only is not checked.
    const createButton = await screen.findByRole('button', { name: /Create executor/ });
    expect(createButton).toBeEnabled();
    await user.click(createButton);
    expect(await screen.findByRole('dialog', { name: 'Create executor' })).toBeInTheDocument();
  });

  it('blocks executor creation before opening the modal when the role marks executors read-only', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    useAuthStore.getState().setReadOnlyDomains(['EXECUTOR']);
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );
    renderPage();

    const createButton = await screen.findByRole('button', { name: /Create executor/ });
    expect(createButton).toBeEnabled();
    await user.click(createButton);

    expect(screen.queryByRole('dialog', { name: 'Create executor' })).not.toBeInTheDocument();
    expect(await screen.findByText('“Executors” is read-only for your role; cannot Create executor.')).toBeInTheDocument();
  });

  it('opens the startup configuration for read/write roles', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    serveExecutor();
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');

    await user.click(await screen.findByRole('button', { name: 'Startup command' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Maximum concurrent tasks')).toBeInTheDocument();
    // The command preview belongs to the credentials surface: read-write members see the admin notice and do not request the ADMIN command endpoint.
    expect(await screen.findByText('The startup command embeds the executor token and is visible to administrators only.')).toBeInTheDocument();
  });

  it('blocks the startup configuration when the role marks executors read-only', async () => {
    await i18n.changeLanguage('zh-CN');
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    useAuthStore.getState().setReadOnlyDomains(['EXECUTOR']);
    serveExecutor();
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');

    await user.click(await screen.findByRole('button', { name: 'Startup command' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('“Executors” is read-only for your role; cannot View Executor startup command.')).toBeInTheDocument();
  });

  it('uses provider model IDs and fixed Qoder runtime choices', () => {
    expect(resolveQoderModelOptions([]).map((model) => model.value)).toEqual([
      'auto', 'ultimate', 'performance', 'efficient', 'lite',
      'qmodel_38max', 'qfmodel', 'qmodel_latest', 'qmodel',
      'kmodel_latest', 'kmodel', 'gmodel', 'gfmodel',
      'dmodel', 'dfmodel', 'mmodel',
    ]);
    expect(resolveQoderModelOptions([])).toContainEqual({ value: 'qmodel_38max', label: 'Qwen3.8-Max' });
    expect(resolveQoderModelOptions([])).toContainEqual({ value: 'auto', label: 'Auto (default)' });
    expect(resolveQoderModelOptions([])).toContainEqual({ value: 'qfmodel', label: 'Qwen3.8-Flash' });
    expect(resolveQoderModelOptions([])).toContainEqual({ value: 'gmodel', label: 'GLM-5.3' });
    expect(resolveQoderModelOptions([])).toContainEqual({ value: 'gfmodel', label: 'GLM-5.3-Flash' });
    expect(resolveQoderModelOptions([]).some((model) => model.value === 'cmodel' || model.value === 'gm51model')).toBe(false);
    expect(qoderOptionsForModel('ultimate').contextWindows).toEqual([
      { value: '1000000', label: '1M' },
      { value: '400000', label: '400K' },
      { value: '260000', label: '260K' },
    ]);
    expect(qoderOptionsForModel('ultimate').reasoningEfforts.map((option) => option.value)).toEqual([
      'max', 'xhigh', 'high', 'medium', 'low', 'none',
    ]);
    expect(qoderOptionsForModel('qfmodel').defaultReasoningEffort).toBe('medium');
    expect(qoderOptionsForModel('gmodel').defaultContextWindow).toBe('260000');
  });

  it('defaults only missing or unsupported Qoder options when changing models', () => {
    expect(resolveQoderLaunchOptions('ultimate', { reasoningEffort: 'none', contextWindow: '400000' })).toEqual({
      model: 'ultimate', reasoningEffort: 'none', contextWindow: '400000',
    });
    expect(resolveQoderLaunchOptions('ultimate', { reasoningEffort: 'unsupported', contextWindow: '1000000' })).toEqual({
      model: 'ultimate', reasoningEffort: 'high', contextWindow: '1000000',
    });
    expect(resolveQoderLaunchOptions('auto', { reasoningEffort: 'max', contextWindow: 'invalid' })).toEqual({
      model: 'auto', reasoningEffort: 'max', contextWindow: '260000',
    });
    expect(resolveQoderLaunchOptions('auto', {})).toEqual({
      model: 'auto', reasoningEffort: 'medium', contextWindow: '260000',
    });
  });

  it('treats both Qoder client kinds as Qoder without normalizing them', () => {
    expect(isQoderClientKind('QODER_CLI')).toBe(true);
    expect(isQoderClientKind('QODER_CN_CLI')).toBe(true);
    expect(isQoderClientKind('CLAUDE_CODE')).toBe(false);
    expect(isQoderClientKind('CODEX_CLI')).toBe(false);
    expect(isQoderClientKind('CURSOR_CLI')).toBe(false);
    expect(isQoderClientKind(undefined)).toBe(false);
  });

  // client_kind persisted by version 0.8 and earlier may be NULL, an empty string, or a blank string; all three count as "Missing client type"
  it('treats null, empty and blank client kinds as missing legacy data', () => {
    expect(isClientKindMissing(null)).toBe(true);
    expect(isClientKindMissing(undefined)).toBe(true);
    expect(isClientKindMissing('')).toBe(true);
    expect(isClientKindMissing('   ')).toBe(true);
    expect(isClientKindMissing('QODER_CLI')).toBe(false);
    expect(isClientKindMissing('CLAUDE_CODE')).toBe(false);
  });

  it('restricts creatable client kinds to the two Qoder CLIs', () => {
    expect(CREATABLE_CLIENT_KINDS.map((kind) => kind.value)).toEqual(['QODER_CN_CLI', 'QODER_CLI']);
  });

  it('offers only Qoder kinds in the create modal while the list keeps rendering legacy kinds', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 11, agentId: 1, agentName: 'Alpha', name: 'legacy-runner', status: 'OFFLINE', clientKind: 'CLAUDE_CODE', lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' }],
      })),
    );
    renderPage();
    await expandAgentGroup(user, 'Alpha (Unassigned)');

    expect(screen.getByText('legacy-runner')).toBeInTheDocument();
    expect(screen.getByText('Claude Code')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Create executor/ }));
    const createDialog = screen.getByRole('dialog', { name: 'Create executor' });
    expect(within(createDialog).getByText('Qoder CLI')).toBeInTheDocument();
    expect(within(createDialog).getByText('Qoder CLI CN')).toBeInTheDocument();
    expect(within(createDialog).queryByText('Claude Code')).not.toBeInTheDocument();
    expect(within(createDialog).queryByText('Codex CLI')).not.toBeInTheDocument();
    expect(within(createDialog).queryByText('Cursor CLI')).not.toBeInTheDocument();
  });

  // Legacy data's clientKind may be null (the create entry now requires it): the list must clearly mark "Missing client type", never leaving it blank
  it('marks legacy executors whose clientKind is missing instead of rendering a blank', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null, editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 12, agentId: 1, agentName: 'Alpha', name: 'legacy-no-kind', status: 'OFFLINE', clientKind: null, lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-07-01' }],
      })),
    );
    renderPage();

    await expandAgentGroup(user, 'Alpha (Unassigned)');

    expect(await screen.findByText('legacy-no-kind')).toBeInTheDocument();
    expect(screen.getByText('Missing client type')).toBeInTheDocument();
  });

  function mockExecutor(overrides: Record<string, unknown> = {}) {
    return {
      id: 10000, agentId: 1, name: 'dev-machine-01', agentName: 'A', clientKind: 'CLAUDE_CODE',
      status: 'OFFLINE', restartPolicySupported: true, lastConnectIp: null, lastHeartbeat: null,
      gmtCreate: '2026-08-24T10:00:00Z', ...overrides,
    };
  }

  // The default startup config in the database: Qoder-family clients have all four values; other clients persist only the memory mode
  function defaultLaunchConfig(clientKind: string): SeededLaunchConfig {
    return isQoderClientKind(clientKind)
      ? {
        memoryMode: 'platform', model: 'auto', reasoningEffort: 'medium',
        contextWindow: '260000', version: 1,
      }
      : {
        memoryMode: 'platform', model: null, reasoningEffort: null,
        contextWindow: null, version: 1,
      };
  }

  // Passing config as null means there is no config in the database, used to cover the "not configured" branch
  function serveExecutor(overrides: Record<string, unknown> = {}, config: SeededLaunchConfig | null = {}) {
    const executor = mockExecutor(overrides);
    const id = executor.id as number;
    const clientKind = executor.clientKind as string;
    setExecutorLaunchFixture(id, { clientKind, token: 'exec_test_token' });
    if (config) {
      setExecutorLaunchConfig(id, { ...defaultLaunchConfig(clientKind), ...config });
    }
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        // After the recovery save, the fixture's type is updated; the list refetch must read the latest type,
        // otherwise the "reopen the modal after saving" assertion would see stale data for the legacy missing-type entry.
        success: true, code: '0', message: '', traceId: null,
        data: [{ ...executor, clientKind: executorFixtureClientKind(id) ?? executor.clientKind }],
      })),
      http.get('/api/executors/10000/token', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: 'exec_test_token',
      })),
    );
  }

  async function selectInForm(
    user: ReturnType<typeof userEvent.setup>,
    dialog: HTMLElement,
    label: string,
    optionText: string,
  ) {
    await act(async () => { await user.click(formItemSelect(dialog, label)); });
    const option = await screen.findByText(optionText, { selector: '.ant-select-item-option-content' });
    await act(async () => { await user.click(option); });
  }

  it.each([
    [undefined, '@alicloud/autowonder@0.3.33'],
    ['0.3.32', 'autowonder@0.3.32'],
    ['0.3.33', '@alicloud/autowonder@0.3.33'],
    ['0.4.0', '@alicloud/autowonder@0.4.0'],
  ])('displays the server command for runtime %s without rewriting the package', async (runtimeVersion, packageSpec) => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' }, { runtimeVersion });
    // The package-name boundary (scoped packages since 0.3.33) is decided by the server; the frontend only displays it as-is and must not rewrite the package name or version
    server.use(http.post('/api/executors/10000/launch-command', async (info) => {
      const payload = await (await resolveLaunchCommand(info)).json() as { data: { command: string } };
      return HttpResponse.json({
        ...payload,
        data: {
          ...payload.data,
          command: payload.data.command.replace(/(?:@alicloud\/)?autowonder@[0-9.]+/, packageSpec),
        },
      });
    }));
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await waitFor(() => expect(previewedCommand(dialog)).toContain(`npx -y ${packageSpec} connect`));
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`npx -y ${packageSpec} connect`));
    // Copying no longer closes the modal; continue editing the full command directly in the same modal
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit full command' }));
    const input = await within(dialog).findByRole('textbox', { name: 'Full startup command' });
    expect((input as HTMLTextAreaElement).value).toContain(`npx -y ${packageSpec} connect`);
  });

  it.each(['QODER_CLI', 'QODER_CN_CLI'])('preserves edited options across model changes in %s previews without saving and discards them on cancel', async (clientKind) => {
    const user = userEvent.setup();
    serveExecutor({ clientKind }, { runtimeVersion: '0.3.9', workspaceRoot: '/data/saved tasks' });
    const { container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await within(dialog).findByText(/--model auto/);
    await selectInForm(user, dialog, 'Reasoning effort', 'Low');
    await selectInForm(user, dialog, 'Context window', '1M');
    for (const [label, model] of [['Ultimate', 'ultimate'], ['Auto (default)', 'auto'], ['Ultimate', 'ultimate']]) {
      await selectInForm(user, dialog, 'Qoder model', label);
      await waitFor(() => {
        expect(previewedCommand(dialog)).toContain(`--model ${model}`);
        expect(previewedCommand(dialog)).toContain('--reasoning-effort low');
        expect(previewedCommand(dialog)).toContain('--context-window 1000000');
      });
      expect(within(dialog).getByText('Low', { selector: '.ant-select-selection-item' })).toBeInTheDocument();
      expect(within(dialog).getByText('1M', { selector: '.ant-select-selection-item' })).toBeInTheDocument();
    }
    await selectInForm(user, dialog, 'Memory mode', 'Local Agent memory');
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: /Maximum concurrent tasks/ }), { target: { value: '7' } });
    await waitFor(() => {
      const preview = previewedCommand(dialog);
      // The fixed 0.3.9 in the database does not enter the command: the package version is always the platform-recommended version
      for (const arg of ['--model ultimate', '--reasoning-effort low', '--context-window 1000000',
        '--memory-mode provider-local', '--max-tasks 7', '@alicloud/autowonder@0.3.48', "--workspace-root '/data/saved tasks'"]) {
        expect(preview).toContain(arg);
      }
      expect(preview).not.toContain('autowonder@0.3.9');
    });
    expect(within(dialog).getByText('Unsaved')).toBeInTheDocument();
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: /Cancel/ }));
    await user.click(within(container).getByRole('button', { name: 'Startup command' }));
    const reopened = await findModalByTitle('Startup command · dev-machine-01', dialog);
    await waitFor(() => expect(previewedCommand(reopened)).toContain('--model auto'));
    expect(previewedCommand(reopened)).toContain('--context-window 260000');
    expect(within(reopened).queryByText('Unsaved')).not.toBeInTheDocument();
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
  }, 15_000);

  it('refetches the server-built command on reopen so a changed recommendation replaces the cached one', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' }, { runtimeVersion: '0.3.27' });
    let recommended = '0.3.30';
    let builds = 0;
    server.use(http.post('/api/executors/10000/launch-command', async (info) => {
      builds += 1;
      const payload = await (await resolveLaunchCommand(info)).json() as { data: Record<string, unknown> };
      return HttpResponse.json({
        ...payload,
        data: {
          ...payload.data,
          runtimeVersion: recommended,
          command: (payload.data.command as string).replace(/autowonder@[0-9.]+/, `autowonder@${recommended}`),
        },
      });
    }));
    // The production QueryClient has a 30s staleTime: only by actively invalidating when the modal opens can reopening get the new recommended version
    renderPage(false, 30_000);
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await waitFor(() => expect(previewedCommand(dialog)).toContain('autowonder@0.3.30'));

    recommended = '0.3.31';
    await user.click(within(dialog).getByRole('button', { name: /Cancel/ }));
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const reopened = await findModalByTitle('Startup command · dev-machine-01');
    await waitFor(() => expect(previewedCommand(reopened)).toContain('autowonder@0.3.31'));
    expect(previewedCommand(reopened)).not.toContain('autowonder@0.3.30');
    expect(builds).toBeGreaterThanOrEqual(2);
  });

  it('uses unsaved values for Windows previews and full command editing without a config write', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await within(dialog).findByText(/--context-window 260000/);
    await selectInForm(user, dialog, 'Context window', '1M');
    await user.click(within(dialog).getByText('Windows'));
    await waitFor(() => expect(previewedCommand(dialog)).toContain('--context-window 1000000'));
    expect(previewedCommand(dialog)).toContain('[Console]::OutputEncoding');
    await user.click(within(dialog).getByRole('button', { name: 'Edit full command' }));
    const input = await within(dialog).findByRole('textbox', { name: 'Full startup command' });
    expect((input as HTMLTextAreaElement).value).toContain('--context-window 1000000');
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
  });

  it('opens a startup command modal with a server-built preview for non-Qoder executors', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));

    expect(await screen.findByText(/Startup command · dev-machine-01/)).toBeInTheDocument();
    expect(await screen.findByText(/--provider claude/)).toBeInTheDocument();
    expect(screen.queryByText(/--model/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy startup command' })).toBeEnabled();
  });

  it('lets read/write roles apply the saved startup configuration online', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    let appliedVersion: number | undefined;
    server.use(http.post('/api/executors/10000/launch-command/apply', async ({ request }) => {
      const body = await request.json() as { version: number };
      appliedVersion = body.version;
      return HttpResponse.json({ success: true, data: {
        requestId: 'command-request', status: 'REQUESTED', message: 'Request sent. Waiting for the client response.',
        messageOrigin: 'SYSTEM', issuedAt: '2026-10-16T00:00:00Z', update: false,
      } });
    }));
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply online (restart)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restart when idle' }));
    // Before applying, the outer config is saved first (version +1), then applied online with that version.
    await waitFor(() => expect(appliedVersion).toBe(2));
  });

  it('returns to the refreshed command preview after saving and applies the latest outer form separately', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    let savedBody: { command: string; version: number } | undefined;
    let appliedVersion: number | undefined;
    let appliedMode: string | undefined;
    const restart = { requestId: 'command-request', status: 'REQUESTED', message: 'Request sent. Waiting for the client response.', messageOrigin: 'SYSTEM', issuedAt: '2026-10-16T00:00:00Z', update: false };
    server.use(
      http.put('/api/executors/10000/launch-command', async ({ request }) => {
        savedBody = await request.json() as typeof savedBody;
        const config = { ...defaultLaunchConfig('QODER_CLI'), model: 'ultimate', runtimeVersion: '0.3.9', runtimeVersionPinned: true, workspaceRoot: '/data/new tasks', version: savedBody!.version + 1 };
        setExecutorLaunchConfig(10000, config);
        return HttpResponse.json({ success: true, data: config });
      }),
      http.post('/api/executors/10000/launch-command/apply', async ({ request }) => {
        const body = await request.json() as { version: number; restartMode: string };
        appliedVersion = body.version;
        appliedMode = body.restartMode;
        return HttpResponse.json({ success: true, data: restart });
      }),
    );
    const { queryClient } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.indexOf(within(dialog).getByRole('button', { name: 'Apply online (restart)' })))
      .toBeGreaterThan(buttons.indexOf(within(dialog).getByRole('button', { name: 'Copy startup command' })));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Edit full command' }));
    expect(within(dialog).queryByRole('button', { name: 'Apply online (restart)' })).not.toBeInTheDocument();
    const input = await within(dialog).findByRole('textbox', { name: 'Full startup command' });
    const draft = (input as HTMLTextAreaElement).value.replace(/(?:@alicloud\/)?autowonder@[0-9.]+/, 'autowonder@0.3.9').replace('--model auto', '--model ultimate') + " --workspace-root '/data/new tasks'";
    expect(draft).toContain('npx -y autowonder@0.3.9 connect');
    expect(draft).not.toContain('@alicloud/');
    fireEvent.change(input, { target: { value: draft } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save command' }));
    expect(await within(dialog).findByRole('button', { name: 'Edit full command' })).toBeEnabled();
    expect(within(dialog).queryByRole('textbox', { name: 'Full startup command' })).not.toBeInTheDocument();
    const preview = within(dialog).getByRole('region', { name: 'Command preview' });
    expect(preview).toHaveTextContent('npx -y autowonder@0.3.9 connect');
    expect(preview).toHaveTextContent("--workspace-root '/data/new tasks'");
    expect(within(dialog).getByText('Ultimate')).toBeInTheDocument();
    expect(savedBody).toEqual({ command: draft, version: 1 });
    expect(appliedVersion).toBeUndefined();
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole('spinbutton', { name: /Maximum concurrent tasks/ }), { target: { value: '7' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply online (restart)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restart when idle' }));
    await waitFor(() => expect(appliedVersion).toBe(3));
    expect(appliedMode).toBe('WHEN_IDLE');
    expect(launchConfigUpdatesFor(10000)).toEqual([expect.objectContaining({ version: 2, model: 'ultimate', maxConcurrentDispatches: 7 })]);
    expect(preview).toHaveTextContent('npx -y autowonder@0.3.9 connect');
    expect(preview).not.toHaveTextContent('@alicloud/autowonder@0.3.48');
    expect(preview).toHaveTextContent("--workspace-root '/data/new tasks'");
    expect(await within(dialog).findByText('Waiting for response')).toBeInTheDocument();
    expect(within(dialog).queryByText('Restart succeeded')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply online (restart)' })).toBeDisabled();
    server.use(http.get('/api/executors', () => HttpResponse.json({ success: true, data: [mockExecutor({
      clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true, version: '0.3.9', restart: { ...restart, status: 'COMPLETED' },
    })] })));
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['executors'] }); });
    expect(await within(dialog).findByText('Restart succeeded')).toBeInTheDocument();
  });

  it('keeps the saved command preview when an older initial preview finishes after saving', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    let releasePreview!: () => void;
    const pendingPreview = new Promise<void>((resolve) => { releasePreview = resolve; });
    let commandRequests = 0;
    let saved = false;
    server.use(
      http.post('/api/executors/10000/launch-command', async (input) => {
        const response = await resolveLaunchCommand(input);
        if (++commandRequests === 1) await pendingPreview;
        return response;
      }),
      http.put('/api/executors/10000/launch-command', () => {
        const config = {
          ...defaultLaunchConfig('QODER_CLI'), workspaceRoot: '/data/new tasks',
          daemonName: 'new-daemon', debug: true, version: 2,
        };
        setExecutorLaunchConfig(10000, config);
        saved = true;
        return HttpResponse.json({ success: true, data: config });
      }),
    );
    const { queryClient } = renderPage();
    queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 30_000 } });
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await waitFor(() => expect(commandRequests).toBe(1));
    await user.click(within(dialog).getByRole('button', { name: 'Edit full command' }));
    const input = await within(dialog).findByRole('textbox', { name: 'Full startup command' });
    const draft = (input as HTMLTextAreaElement).value
      + " --workspace-root '/data/new tasks' --name new-daemon --debug";
    fireEvent.change(input, { target: { value: draft } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save command' }));
    await waitFor(() => expect(saved).toBe(true));
    await act(async () => { releasePreview(); });
    await waitFor(() => {
      const preview = within(dialog).getByRole('region', { name: 'Command preview' });
      expect(preview).toHaveTextContent("--workspace-root '/data/new tasks'");
      expect(preview).toHaveTextContent('--name');
      expect(preview).toHaveTextContent('new-daemon');
      expect(preview).toHaveTextContent('--debug');
    });
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
  });

  it('blocks online application in Windows command mode and restores it for macOS / Linux', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    let applications = 0;
    server.use(http.post('/api/executors/10000/launch-command/apply', () => {
      applications += 1;
      return HttpResponse.json({ success: true, data: { requestId: 'posix-only', status: 'REQUESTED' } });
    }));
    const { container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    const apply = await within(dialog).findByRole('button', { name: 'Apply online (restart)' });
    await waitFor(() => expect(apply).toBeEnabled());
    await user.click(within(dialog).getByText('Windows'));
    expect(apply).toBeDisabled();
    expect(within(dialog).getByText('Online application only supports macOS / Linux. Copy the Windows command and run it locally.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: 'Save configuration' })).toBeEnabled();
    await user.click(apply);
    expect(applications).toBe(0);
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(dialog).getByText('Online application only supports macOS / Linux. Copy the Windows command and run it locally.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Apply online (restart)' })).toBeDisabled();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    await user.click(within(dialog).getByText('macOS / Linux'));
    expect(apply).toBeEnabled();
    expect(within(dialog).queryByText('Online application only supports macOS / Linux. Copy the Windows command and run it locally.')).not.toBeInTheDocument();
    await user.click(apply);
    const choice = await findModalByTitle('Choose how to apply online');
    await user.click(within(choice).getByRole('button', { name: 'Restart when idle' }));
    await waitFor(() => expect(applications).toBe(1));
    expect(launchConfigUpdatesFor(10000)).toHaveLength(1);
  });

  it('requires an explicit restart choice, supports cancel and force, and translates the choice dialog', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    let appliedBody: { version: number; restartMode: string } | undefined;
    server.use(http.post('/api/executors/10000/launch-command/apply', async ({ request }) => {
      appliedBody = await request.json() as typeof appliedBody;
      return HttpResponse.json({ success: true, data: { requestId: 'force-request', status: 'RESTARTING' } });
    }));
    const { container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(await within(dialog).findByRole('button', { name: 'Apply online (restart)' }));
    const choice = await findModalByTitle('Choose how to apply online');
    expect(within(choice).getByRole('button', { name: 'Force restart' })).toBeEnabled();
    expect(within(choice).getByRole('button', { name: 'Restart when idle' })).toBeEnabled();
    expect(appliedBody).toBeUndefined();
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
    await user.click(within(choice).getByRole('button', { name: /Cancel/ }));
    expect(appliedBody).toBeUndefined();
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Apply online (restart)' }));
    await findModalByTitle('Choose how to apply online', choice);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(choice).getByRole('button', { name: 'Restart when idle' })).toBeEnabled();
    expect(within(choice).getByText(/Conversations may not resume/)).toBeInTheDocument();
    await user.click(within(choice).getByRole('button', { name: 'Force restart' }));
    await waitFor(() => expect(appliedBody).toEqual({ version: 2, restartMode: 'FORCE' }));
    expect(launchConfigUpdatesFor(10000)).toHaveLength(1);
  });

  it('disables online application for a legacy client without restart policies', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true, restartPolicySupported: false });
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    expect(await within(dialog).findByRole('button', { name: 'Apply online (restart)' })).toBeDisabled();
    expect(within(dialog).getByText('This client does not support restart policies. Upgrade the client first.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save configuration' })).toBeEnabled();
  });

  it('keeps an idle restart pending and renders its status across languages', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true,
      restart: { requestId: 'queued', status: 'WAITING_IDLE', message: 'client diagnostic' } });
    const { container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    expect(await within(dialog).findByRole('button', { name: 'Apply online (restart)' })).toBeDisabled();
    expect(within(dialog).getByText('Waiting for idle')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(dialog).getByText('Waiting for idle')).toBeInTheDocument();
    expect(within(dialog).getByText('client diagnostic')).toBeInTheDocument();
  });

  it('retains an edited command after a conflict and never sends it to the executor', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    let applied = false;
    server.use(
      http.put('/api/executors/10000/launch-command', () => HttpResponse.json({ success: false, code: '17005', message: 'conflict' })),
      http.post('/api/executors/10000/launch-command/apply', () => { applied = true; return HttpResponse.json({ success: true }); }),
    );
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(await within(dialog).findByRole('button', { name: 'Edit full command' }));
    const input = await within(dialog).findByRole('textbox', { name: 'Full startup command' });
    fireEvent.change(input, { target: { value: (input as HTMLTextAreaElement).value + " --workspace-root '/data/retain draft'" } });
    const draft = (input as HTMLTextAreaElement).value;
    await user.click(within(dialog).getByRole('button', { name: 'Save command' }));
    expect(await screen.findByText('The configuration has changed. Refresh and try again.')).toBeInTheDocument();
    expect(input).toHaveValue(draft);
    expect(applied).toBe(false);
  });

  it.each(['OFFLINE', 'ONLINE'])('keeps command saving available for a %s executor without online command capability', async (status) => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status, launchCommandSupported: false });
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    expect(await within(dialog).findByRole('button', { name: 'Apply online (restart)' })).toBeDisabled();
    await user.click(await within(dialog).findByRole('button', { name: 'Edit full command' }));
    expect(await within(dialog).findByRole('button', { name: 'Save command' })).toBeEnabled();
    expect(within(dialog).queryByRole('button', { name: 'Apply online (restart)' })).not.toBeInTheDocument();
  });

  it('reports a saved command separately from an online application failure and preserves it across locale changes', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    server.use(
      http.put('/api/executors/10000/launch-command', async ({ request }) => {
        const body = await request.json() as { version: number };
        const config = { ...defaultLaunchConfig('QODER_CLI'), version: body.version + 1 };
        setExecutorLaunchConfig(10000, config);
        return HttpResponse.json({ success: true, data: config });
      }),
      http.post('/api/executors/10000/launch-command/apply', () => HttpResponse.json({ success: false, code: '10001', message: 'runtime is busy' })),
    );
    const { container } = renderPage();
    await expandAgentGroup(user, 'A (Unassigned)', container);
    await user.click(within(container).getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(await within(dialog).findByRole('button', { name: 'Edit full command' }));
    const input = await within(dialog).findByRole('textbox', { name: 'Full startup command' });
    const draft = (input as HTMLTextAreaElement).value;
    await user.click(within(dialog).getByRole('button', { name: 'Save command' }));
    const preview = await within(dialog).findByRole('region', { name: 'Command preview' });
    expect(preview).toHaveTextContent(draft);
    await user.click(within(dialog).getByRole('button', { name: 'Apply online (restart)' }));
    const choice = await findModalByTitle('Choose how to apply online');
    await user.click(within(choice).getByRole('button', { name: 'Restart when idle' }));
    expect(await screen.findByText('Command saved, but online application failed: runtime is busy')).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(within(dialog).getByRole('region', { name: 'Command preview' })).toHaveTextContent(draft);
    expect(within(dialog).getByRole('button', { name: 'Apply online (restart)' })).toBeEnabled();
  });

  it('does not apply an outer form when saving its configuration conflicts', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI', status: 'ONLINE', launchCommandSupported: true });
    let applied = false;
    server.use(
      http.put('/api/executors/10000/launch-config', () => HttpResponse.json({ success: false, code: '17005', message: 'conflict' })),
      http.post('/api/executors/10000/launch-command/apply', () => { applied = true; return HttpResponse.json({ success: true }); }),
    );
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Startup command' }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(await within(dialog).findByRole('button', { name: 'Apply online (restart)' }));
    await user.click(await screen.findByRole('button', { name: 'Restart when idle' }));
    expect(await screen.findByText('The configuration has changed. Refresh and try again.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Edit full command' })).toBeEnabled();
    expect(applied).toBe(false);
  });

  it('opens the same modal with Qoder fields for Qoder executors', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));

    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    expect(within(dialog).getByText('Qoder model')).toBeInTheDocument();
    expect(within(dialog).getByText('Context window')).toBeInTheDocument();
    await expectContextWindowSelected(dialog, '260K', '260000');
  });

  it('uses the dynamic model ID from the persisted config in the server-built command', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/executor-model-catalogs/qoder', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          provider: 'qoder',
          models: [{ id: 'qoder-model-id', name: 'Qoder dynamic model' }],
          lastSuccessfulAt: '2026-09-01T00:00:00Z',
        },
      })),
    );
    serveExecutor({ clientKind: 'QODER_CLI' }, { model: 'qoder-model-id' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));

    expect(await screen.findByText('Qoder dynamic model')).toBeInTheDocument();
    expect(await screen.findByText(/--model qoder-model-id/)).toBeInTheDocument();
    expect(screen.queryByText(/--model Qoder dynamic model/)).not.toBeInTheDocument();
  });

  it('hides Qoder fields in the modal for non-Qoder executors', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'CODEX_CLI' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));

    expect(await screen.findByText(/Startup command · dev-machine-01/)).toBeInTheDocument();
    expect(screen.queryByText('Qoder model')).not.toBeInTheDocument();
  });

  // ---------- Recovery of legacy executors missing a type (client_kind NULL/blank) ----------

  const KIND_MISSING_ALERT = 'This older Executor has no client type. Select and save a client type before generating a startup command.';

  it('flags a legacy kindless executor in the startup modal with a recovery entry', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: null });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    // Clearly prompt the missing type and provide a recovery entry; before selection, model parameters are not shown and the preview truthfully shows 17011
    expect(within(dialog).getByText(KIND_MISSING_ALERT)).toBeInTheDocument();
    formItemSelect(dialog, 'Client type');
    expect(within(dialog).queryByText('Qoder model')).not.toBeInTheDocument();
    expect(await within(dialog).findByText('This Executor has no client type. A startup command cannot be generated.')).toBeInTheDocument();
  });

  it('treats a blank client kind as missing and offers the same recovery entry', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: '' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(within(dialog).getByText(KIND_MISSING_ALERT)).toBeInTheDocument();
    formItemSelect(dialog, 'Client type');
  });

  it('refuses to save a kindless executor until a client kind is picked', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: null });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    // The type is required: validation blocks the save and no PUT is sent
    expect(await within(dialog).findByText('Select a client type')).toBeInTheDocument();
    expect(launchConfigUpdatesFor(10000)).toHaveLength(0);
  });

  it('recovers a kindless executor by picking Qoder CN and copying the command', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: null });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    await selectInForm(user, dialog, 'Client type', 'Qoder CLI CN');
    // After selection, model parameters are shown according to the chosen type, with defaults filled in
    expect(within(dialog).getByText('Qoder model')).toBeInTheDocument();
    await waitFor(() => {
      expect(selectedValue(formItemSelect(dialog, 'Qoder model'))).toBe('Auto (default)');
    });

    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    // The save payload carries the selected type and all four model values; the command is then generated for qodercn and copied
    const bodies = launchConfigUpdatesFor(10000);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      clientKind: 'QODER_CN_CLI', memoryMode: 'platform', maxConcurrentDispatches: 5,
      model: 'auto', reasoningEffort: 'medium', contextWindow: '260000', version: 1,
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/--provider qodercn /);
    expect(writeText.mock.calls[0][0]).toMatch(/--model auto /);
    expect(await screen.findByText('Startup command copied.')).toBeInTheDocument();
  });

  it('recovers a kindless executor with Qoder and keeps the kind after reopening the dialog', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: null });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    let dialog = await findModalByTitle('Startup command · dev-machine-01');

    await selectInForm(user, dialog, 'Client type', 'Qoder CLI');
    await waitFor(() => {
      expect(selectedValue(formItemSelect(dialog, 'Qoder model'))).toBe('Auto (default)');
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));
    expect(await screen.findByText(/Startup configuration saved/)).toBeInTheDocument();

    // A successful save updates the record inside the modal: the missing-type notice disappears immediately in the same modal
    await waitFor(() => {
      expect(within(dialog).queryByText(KIND_MISSING_ALERT)).not.toBeInTheDocument();
    });

    // Close the modal, wait for the list to refresh with the filled-in type (the "Missing client type" marker disappears), then reopen the modal for the normal flow
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByText('Missing client type')).not.toBeInTheDocument();
    });
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    dialog = await findModalByTitle('Startup command · dev-machine-01');
    expect(within(dialog).queryByText(KIND_MISSING_ALERT)).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Client type', { selector: 'label' })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(selectedValue(formItemSelect(dialog, 'Qoder model'))).toBe('Auto (default)');
    });
  });

  it('separates a missing client kind from a missing launch config in the same flow', async () => {
    const user = userEvent.setup();
    // An old record that lacks even a startup config: the two kinds of missing data must be distinguishable and fillable in the same flow
    serveExecutor({ clientKind: null }, null);
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(within(dialog).getByText(KIND_MISSING_ALERT)).toBeInTheDocument();
    expect(await within(dialog).findByText('This Executor has no startup settings. Select and save them first.')).toBeInTheDocument();
    expect(await within(dialog).findByText('Not configured: select and save startup settings before generating a command.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeDisabled();

    await selectInForm(user, dialog, 'Client type', 'Qoder CLI CN');
    await selectInForm(user, dialog, 'Memory mode', 'Platform memory (recommended)');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText(/Startup configuration saved/)).toBeInTheDocument();
    const bodies = launchConfigUpdatesFor(10000);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      clientKind: 'QODER_CN_CLI', memoryMode: 'platform', maxConcurrentDispatches: 5,
      model: 'auto', reasoningEffort: 'medium', contextWindow: '260000', version: 1,
    });
    // Once the type and parameters are filled in, the correct command can be previewed and copied within the same modal
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeEnabled();
    });
    expect(await within(dialog).findByText(/--provider qodercn /)).toBeInTheDocument();
  });

  it('keeps typed executors on the original save path without sending a clientKind', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(within(dialog).queryByText(KIND_MISSING_ALERT)).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Client type', { selector: 'label' })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    // A normal executor does not carry clientKind or change the type; it only saves the startup parameters
    const bodies = launchConfigUpdatesFor(10000);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty('clientKind');
    expect(bodies[0]).toMatchObject({ memoryMode: 'platform', model: 'auto', version: 1 });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/--provider qoder /);
  });

  function mockClipboardWrite() {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    return writeText;
  }

  it('copies a bash debug command from the startup modal and warns about disk usage', async () => {
    const warning = vi.spyOn(console, 'error');
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const debug = await screen.findByRole('button', { name: 'More copy options' });
    await user.hover(debug);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(i18n.t('executor:debugWarning'));
    debug.focus(); await user.keyboard('{Enter}');
    await user.click(await screen.findByText('Mac / Linux (bash)'));

    expect(writeText).toHaveBeenCalledTimes(1);
    const cmd = writeText.mock.calls[0][0];
    expect(cmd).toMatch(/--debug$/);
    expect(cmd).not.toContain('tee');
    expect(await screen.findByText(/prevent logs from filling the disk/)).toBeInTheDocument();
    expect(warning.mock.calls.filter(args => args.some(value => String(value).includes('findDOMNode')))).toEqual([]);
  });

  it('copies a PowerShell debug command from the startup modal', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    await user.click(await screen.findByRole('button', { name: 'More copy options' }));
    await user.click(await screen.findByText('Windows (PowerShell 7+)'));

    expect(writeText).toHaveBeenCalledTimes(1);
    const cmd = writeText.mock.calls[0][0];
    expect(cmd).toMatch(/^powershell -NoProfile -EncodedCommand [A-Za-z0-9+/=]+$/);
    const decoded = decodePowerShellCommand(cmd);
    expect(decoded).toMatch(/--debug$/);
    expect(decoded).not.toContain('Tee-Object');
  });

  it('copies a plain startup command without the debug suffix', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    await user.click(await screen.findByRole('button', { name: 'Copy startup command' }));

    expect(writeText).toHaveBeenCalledTimes(1);
    const cmd = writeText.mock.calls[0][0];
    expect(cmd).not.toContain('--debug');
    expect(cmd).toContain('--provider claude');
    expect(await screen.findByText('Startup command copied.')).toBeInTheDocument();
  });

  const AGENT_ALPHA = {
    id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: null,
    editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01',
  };

  // The list does not contain the executor before creation succeeds, reproducing the real flow of "opening the startup command modal from the list for the first time after creation"
  // seenCreateBodies asserts that the create request carries the full startup parameters (the backend persists them in the same transaction as the executor)
  function serveCreateFlow(
    specs: { name: string; clientKind: string }[],
    seenCreateBodies: Record<string, unknown>[] = [],
  ) {
    const idByName = new Map<string, number>(specs.map((spec, index) => [spec.name, 71 + index] as [string, number]));
    const createdNames = new Set<string>();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [AGENT_ALPHA],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: specs.filter((spec) => createdNames.has(spec.name)).map((spec) => ({
          id: idByName.get(spec.name) as number, agentId: 1, agentName: null, name: spec.name,
          status: 'OFFLINE', clientKind: spec.clientKind,
          lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-09-03T10:00:00Z',
        })),
      })),
      http.post('/api/agents/1/executors', async ({ request }) => {
        const body = await request.json() as {
          name: string; clientKind: string; memoryMode?: string; model?: string;
          reasoningEffort?: string; contextWindow?: string;
        };
        seenCreateBodies.push(body as unknown as Record<string, unknown>);
        createdNames.add(body.name);
        const id = idByName.get(body.name) as number;
        // The backend persists the startup config in the same transaction as creation; here we write it to the mock store synchronously for later config reads / command generation
        setExecutorLaunchFixture(id, { clientKind: body.clientKind, token: `exec_token_${body.name}` });
        setExecutorLaunchConfig(id, {
          memoryMode: body.memoryMode ?? 'platform',
          model: body.model ?? null,
          reasoningEffort: body.reasoningEffort ?? null,
          contextWindow: body.contextWindow ?? null,
          version: 1,
        });
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id, agentId: 1, name: body.name, token: `exec_token_${body.name}`,
            clientKind: body.clientKind, memoryMode: body.memoryMode ?? 'platform',
            model: body.model ?? null, reasoningEffort: body.reasoningEffort ?? null,
            contextWindow: body.contextWindow ?? null, configVersion: 1,
          },
        });
      }),
      ...specs.map((spec) => http.get(`/api/executors/${idByName.get(spec.name)}/token`, () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: `exec_token_${spec.name}`,
      }))),
    );
    return idByName;
  }

  // Under NODE_ENV=test, rc-util fixes every overlay id to test-id; when multiple modals are mounted at once, aria-labelledby
  // all point to the first title in the DOM, so querying a modal by accessible name gets the wrong node — we can only locate it by title text.
  async function findModalByTitle(title: string, root: HTMLElement = document.body): Promise<HTMLElement> {
    const titleNode = await within(root).findByText(title, { selector: '.ant-modal-title' });
    const modal = titleNode.closest('[role="dialog"]');
    expect(modal).not.toBeNull();
    const wrap = (modal as HTMLElement).closest('.ant-modal-wrap') as HTMLElement;
    // A closed modal still remains in the DOM; we must wait until it is truly opened this time before returning, otherwise we would read the previous content
    await waitFor(() => {
      expect(wrap.style.display).not.toBe('none');
    });
    return modal as HTMLElement;
  }

  // On Windows the preview area renders a base64-encoded PowerShell command; decode it before asserting.
  // Read only the Command preview region: the surrounding dialog now renders English help text whose letters
  // are valid base64 characters, so matching against the whole dialog would swallow them and corrupt the decode.
  function previewedCommand(container: HTMLElement): string {
    const region = container.querySelector('[role="region"][aria-label="Command preview"]');
    const text = (region ?? container).textContent ?? '';
    const encoded = text.match(/powershell -NoProfile -EncodedCommand [A-Za-z0-9+/=]+/);
    return encoded ? decodePowerShellCommand(encoded[0]) : text;
  }

  // After the second form mounts, its field ids duplicate the first form's (both test-id_xxx); label.control points only to the former,
  // so the later-mounted control loses its accessible name and can only be located via label -> .ant-form-item -> .ant-select-selector.
  function formItemSelect(dialog: HTMLElement, label: string): HTMLElement {
    const labelNode = within(dialog).getByText(label, { selector: 'label' });
    const item = labelNode.closest('.ant-form-item') as HTMLElement | null;
    expect(item).not.toBeNull();
    const selector = (item as HTMLElement).querySelector('.ant-select-selector') as HTMLElement | null;
    expect(selector).not.toBeNull();
    return selector as HTMLElement;
  }

  function selectedValue(selector: HTMLElement): string | null {
    return selector.querySelector('.ant-select-selection-item')?.textContent ?? null;
  }

  // The creation flow must run through "form interaction -> create request -> two modal assertions"; when running the full suite in parallel or with coverage instrumentation,
  // jsdom slows down noticeably and vitest's default 5s would falsely time out
  const CREATE_FLOW_TIMEOUT = 20000;

  async function submitCreateForm(
    user: ReturnType<typeof userEvent.setup>,
    options: { name: string; contextWindowLabel: string; clientKindLabel?: string },
  ) {
    await user.click(await screen.findByRole('button', { name: /Create executor/ }));
    const dialog = await findModalByTitle('Create executor');
    if (options.clientKindLabel) {
      // ClientKindSelect is a custom card-style radio group, not an antd Select
      await user.click(within(dialog).getByText(options.clientKindLabel));
    }
    await user.click(formItemSelect(dialog, 'Owning Agent'));
    // The Owning Agent options carry a squad suffix (by default /api/squads returns an empty array, i.e. "Unassigned"); after creation succeeds, the group panel header
    // shows the same text, so we must restrict to the dropdown option node, otherwise creating a second executor in a row would match multiple elements.
    await user.click(await screen.findByText('Alpha (Unassigned)', { selector: '.ant-select-item-option-content' }));
    await user.click(formItemSelect(dialog, 'Context window'));
    await user.click(await screen.findByText(options.contextWindowLabel));
    await user.type(within(dialog).getByRole('textbox', { name: 'Executor name' }), options.name);
    await user.click(within(dialog).getByRole('button', { name: 'OK' }));
    return findModalByTitle('Executor created');
  }

  // The key step to reproduce the bug: close the creation-success modal without clicking any copy button
  async function closeIssuedDialogWithoutCopying(
    user: ReturnType<typeof userEvent.setup>,
    issuedDialog: HTMLElement,
  ) {
    await user.click(within(issuedDialog).getByRole('button', { name: 'OK' }));
    const wrap = issuedDialog.closest('.ant-modal-wrap') as HTMLElement;
    await waitFor(() => {
      expect(wrap.style.display).toBe('none');
    });
  }

  async function expectContextWindowSelected(dialog: HTMLElement, label: string, value: string) {
    const selector = formItemSelect(dialog, 'Context window');
    await waitFor(() => {
      expect(selectedValue(selector)).toBe(label);
    });
    expect(previewedCommand(dialog)).toContain(`--context-window ${value}`);
  }

  it.each([
    ['1M', '1000000'],
    ['400K', '400000'],
  ])('keeps the %s Context Window chosen at creation when the startup dialog is first opened from the list', async (label, value) => {
    const user = userEvent.setup();
    const createBodies: Record<string, unknown>[] = [];
    serveCreateFlow([{ name: 'dev-machine-01', clientKind: 'QODER_CLI' }], createBodies);
    renderPage();

    const issuedDialog = await submitCreateForm(user, { name: 'dev-machine-01', contextWindowLabel: label });
    expect(previewedCommand(issuedDialog)).toContain(`--context-window ${value}`);
    await closeIssuedDialogWithoutCopying(user, issuedDialog);

    // Creation persists immediately: startup parameters are sent to the server with the create request, leaving no executor preference in browser storage
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]).toMatchObject({
      name: 'dev-machine-01', clientKind: 'QODER_CLI', memoryMode: 'platform',
      model: 'auto', reasoningEffort: 'medium', contextWindow: value,
    });
    expect(unexpectedLocalStorageKeys()).toEqual([]);

    // The new executor lands in the default-collapsed Alpha group; expand it first to click the row button
    await expandAgentGroup(user, 'Alpha (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const startupDialog = await findModalByTitle('Startup command · dev-machine-01');
    await expectContextWindowSelected(startupDialog, label, value);
  }, CREATE_FLOW_TIMEOUT);

  it('restores the creation-time Context Window after the page reloads', async () => {
    const user = userEvent.setup();
    serveCreateFlow([{ name: 'dev-machine-01', clientKind: 'QODER_CLI' }]);
    const firstRender = renderPage();

    const issuedDialog = await submitCreateForm(user, { name: 'dev-machine-01', contextWindowLabel: '1M' });
    await closeIssuedDialogWithoutCopying(user, issuedDialog);
    firstRender.unmount();

    renderPage();
    // After remounting, the group returns to the default-collapsed state; expand it first as well
    await expandAgentGroup(user, 'Alpha (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const startupDialog = await findModalByTitle('Startup command · dev-machine-01');
    await expectContextWindowSelected(startupDialog, '1M', '1000000');
  }, CREATE_FLOW_TIMEOUT);

  it('does not let a second created executor overwrite the first executor Context Window', async () => {
    const user = userEvent.setup();
    const createBodies: Record<string, unknown>[] = [];
    serveCreateFlow([
      { name: 'runner-a', clientKind: 'QODER_CLI' },
      { name: 'runner-b', clientKind: 'QODER_CLI' },
    ], createBodies);
    renderPage();

    const firstIssued = await submitCreateForm(user, { name: 'runner-a', contextWindowLabel: '1M' });
    await closeIssuedDialogWithoutCopying(user, firstIssued);
    const secondIssued = await submitCreateForm(user, { name: 'runner-b', contextWindowLabel: '400K' });
    expect(within(secondIssued).getByText('runner-b')).toBeInTheDocument();
    expect(previewedCommand(secondIssued)).toContain('--context-window 400000');
    await closeIssuedDialogWithoutCopying(user, secondIssued);

    // The two executors are persisted separately without overwriting each other; the config exists only on the server
    expect(createBodies.map((body) => body.contextWindow)).toEqual(['1000000', '400000']);
    expect(unexpectedLocalStorageKeys()).toEqual([]);

    // Both executors are in the default-collapsed Alpha group; expand it first to locate them by row
    await expandAgentGroup(user, 'Alpha (Unassigned)');
    const rowA = screen.getByText('runner-a').closest('tr') as HTMLElement;
    await user.click(within(rowA).getByRole('button', { name: /Startup command/ }));
    const startupDialog = await findModalByTitle('Startup command · runner-a');
    await expectContextWindowSelected(startupDialog, '1M', '1000000');
  }, CREATE_FLOW_TIMEOUT);

  it('persists the Context Window chosen at creation for Qoder CLI CN', async () => {
    const user = userEvent.setup();
    const createBodies: Record<string, unknown>[] = [];
    serveCreateFlow([{ name: 'cn-runner', clientKind: 'QODER_CN_CLI' }], createBodies);
    renderPage();

    const issuedDialog = await submitCreateForm(user, {
      name: 'cn-runner', contextWindowLabel: '1M', clientKindLabel: 'Qoder CLI CN',
    });
    expect(previewedCommand(issuedDialog)).toContain('--context-window 1000000');
    expect(previewedCommand(issuedDialog)).toContain('--provider qodercn');
    await closeIssuedDialogWithoutCopying(user, issuedDialog);

    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]).toMatchObject({
      name: 'cn-runner', clientKind: 'QODER_CN_CLI', memoryMode: 'platform',
      model: 'auto', reasoningEffort: 'medium', contextWindow: '1000000',
    });
    expect(unexpectedLocalStorageKeys()).toEqual([]);

    // The new executor lands in the default-collapsed Alpha group; expand it first to click the row button
    await expandAgentGroup(user, 'Alpha (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const startupDialog = await findModalByTitle('Startup command · cn-runner');
    await expectContextWindowSelected(startupDialog, '1M', '1000000');
  }, CREATE_FLOW_TIMEOUT);

  it('never writes an executor startup preference into browser storage', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const startupDialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(within(startupDialog).getByRole('button', { name: 'Copy startup command' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    // Apart from auth state, no executor startup preference should appear in browser storage
    expect(unexpectedLocalStorageKeys()).toEqual([]);
    expect(localStorage.getItem(AUTH_STORAGE_KEY)).not.toBeNull();
    const cmd = writeText.mock.calls[0][0];
    expect(cmd).not.toContain('--context-window');
    expect(cmd).not.toContain('--model');
  });

  it('persists the copied Qoder startup config to the server and reloads it on reopen', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(formItemSelect(dialog, 'Context window'));
    await user.click(await screen.findByText('1M', { selector: '.ant-select-item-option-content' }));
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('--context-window 1000000');
    // Copying writes only to the server, leaving no executor preference in browser storage
    expect(unexpectedLocalStorageKeys()).toEqual([]);

    // The modal stays open after copying
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
    // Cancel and reopen: no preference was ever written locally, so 1M can only come from the server-persisted config
    await user.click(within(dialog).getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(wrap.style.display).toBe('none'));
    const row = screen.getByText('dev-machine-01').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /Startup command/ }));
    const reopened = await findModalByTitle('Startup command · dev-machine-01');
    await expectContextWindowSelected(reopened, '1M', '1000000');
  });

  // workitem 54723: the startup command modal adds a "Save configuration" button and unifies the footer button spacing
  it('writes the Qoder startup config to the server when Save configuration is clicked and keeps the dialog open', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    let putBody: Record<string, unknown> | null = null;
    server.use(http.put('/api/executors/10000/launch-config', async ({ request }) => {
      putBody = await request.json() as Record<string, unknown>;
      return HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { model: 'qmodel_latest', reasoningEffort: 'high', contextWindow: '1000000', memoryMode: 'platform', version: 2 },
      });
    }));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(formItemSelect(dialog, 'Context window'));
    await user.click(await screen.findByText('1M', { selector: '.ant-select-item-option-content' }));
    const concurrency = within(dialog).getByRole('spinbutton', { name: 'Maximum concurrent tasks' });
    expect(concurrency).toHaveValue('5');
    await user.clear(concurrency);
    await user.type(concurrency, '5');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
    // The current form values + the optimistic-lock version read when the modal opened are persisted together
    await waitFor(() => expect(putBody).toMatchObject({ contextWindow: '1000000', version: 1, maxConcurrentDispatches: 5 }));
    // Saving does not close the modal (unlike copying); you can keep adjusting or copy
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
  });

  it('persists only memoryMode for a non-Qoder executor when Save configuration is clicked', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    let putBody: Record<string, unknown> | null = null;
    server.use(http.put('/api/executors/10000/launch-config', async ({ request }) => {
      putBody = await request.json() as Record<string, unknown>;
      return HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { model: null, reasoningEffort: null, contextWindow: null, memoryMode: 'none', version: 2 },
      });
    }));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(formItemSelect(dialog, 'Memory mode'));
    await user.click(await screen.findByText('Disable memory', { selector: '.ant-select-item-option-content' }));
    expect(within(dialog).queryByRole('switch', { name: 'Automatic task model upgrades' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
    await waitFor(() => expect(putBody).toMatchObject({ memoryMode: 'none' }));
    // A non-Qoder executor does not carry Qoder-specific fields
    expect(putBody).not.toHaveProperty('model');
    expect(putBody).not.toHaveProperty('contextWindow');
  });

  it('keeps the dialog open and surfaces the conflict when Save configuration hits a version conflict', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.put('/api/executors/10000/launch-config', () => HttpResponse.json({
      success: false, code: '17005', message: 'The startup configuration has been changed. Refresh and try again.', data: null, traceId: null,
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('The configuration has changed. Refresh and try again.')).toBeInTheDocument();
    expect(screen.queryByText('Startup configuration saved')).not.toBeInTheDocument();
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
  });

  it('groups startup-modal footer actions by scope: exit/save left, command actions right with one primary', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    const footer = dialog.querySelector('.ant-modal-footer') as HTMLElement;
    expect(footer).not.toBeNull();
    const groups = footer.querySelectorAll('.executor-modal-foot-group');
    expect(groups).toHaveLength(2);

    const left = groups[0] as HTMLElement;
    const right = groups[1] as HTMLElement;
    // The cancel button's accessible name is "Cancel"; English labels have no inter-character spacing
    expect(within(left).getByRole('button', { name: /Cancel/ })).toBeInTheDocument();
    expect(within(left).getByRole('button', { name: 'Save configuration' })).toBeInTheDocument();
    expect(within(right).getByRole('button', { name: 'Copy startup command' })).toBeInTheDocument();
    expect(within(right).getByRole('button', { name: 'More copy options' })).toBeInTheDocument();
    // Save configuration is the blue primary button; Apply online (restart) also keeps primary
    const leftPrimary = within(left).getAllByRole('button').filter((btn) => btn.classList.contains('ant-btn-primary'));
    expect(leftPrimary).toHaveLength(1);
    expect(leftPrimary[0]).toHaveAccessibleName('Save configuration');
    const rightPrimary = within(right).getAllByRole('button').filter((btn) => btn.classList.contains('ant-btn-primary'));
    expect(rightPrimary).toHaveLength(1);
    expect(rightPrimary[0]).toHaveAccessibleName('Apply online (restart)');

    // "Edit full command" sits in the same row as the OS switch, right-aligned, and no longer occupies the Command preview title row
    const osRow = dialog.querySelector('.executor-os-row') as HTMLElement;
    expect(osRow).not.toBeNull();
    expect(within(osRow).getByText('Windows')).toBeInTheDocument();
    expect(within(osRow).getByRole('button', { name: 'Edit full command' })).toBeInTheDocument();
    expect(dialog.querySelector('.executor-preview-head')?.contains(within(osRow).getByRole('button', { name: 'Edit full command' }))).toBe(false);
  });

  it('labels the caret dropdown as the debug command menu so the shell options are not mistaken for the normal command', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(within(dialog).getByRole('button', { name: 'More copy options' }));

    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Copy debug command')).toBeInTheDocument();
    expect(within(menu).getByText('Mac / Linux (bash)')).toBeInTheDocument();
    expect(within(menu).getByText('Windows (PowerShell 7+)')).toBeInTheDocument();
  });

  it('aborts the copy and keeps the dialog open when the server reports a version conflict', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.put('/api/executors/10000/launch-config', () => HttpResponse.json({
      success: false, code: '17005', message: 'The startup configuration has been changed. Refresh and try again.', data: null, traceId: null,
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    expect(await screen.findByText('The configuration has changed. Refresh and try again.')).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
  });

  it('aborts the copy, keeps the dialog open and prompts to reselect when the server rejects the model as unavailable', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' });
    // The backend determines the selected model has been retired and returns 17006 (spec §5 / acceptance §8.4 / plan §2.4)
    server.use(http.put('/api/executors/10000/launch-config', () => HttpResponse.json({
      success: false, code: '17006', message: 'Model unavailable. Select another model.', data: null, traceId: null,
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    // A "select another model" notice appears (an Alert inside the modal); copying is aborted, the clipboard is not written, and the modal stays open
    expect(await within(dialog).findByText('This model is no longer available. Select another model.')).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');

    // Clicking copy again after the model is cleared: form validation fails and aborts directly, neither repeating the PUT nor generating a command
    let putCalls = 0;
    server.use(http.put('/api/executors/10000/launch-config', () => {
      putCalls += 1;
      return HttpResponse.json({
        success: false, code: '17006', message: 'Model unavailable. Select another model.', data: null, traceId: null,
      });
    }));
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).not.toHaveBeenCalled();
    expect(putCalls).toBe(0);
    expect(wrap.style.display).not.toBe('none');
  });

  it('prompts to reselect when the persisted server launch config has no usable model', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.get('/api/executors/10000/launch-config', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { model: null, reasoningEffort: 'medium', contextWindow: '260000', memoryMode: 'platform', version: 4 },
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(await within(dialog).findByText('This model is no longer available. Select another model.')).toBeInTheDocument();
  });

  // An executor never configured in the database: must not be filled with defaults or browser preferences; it must prompt "not configured" and disable copying
  it('blocks command generation until an unconfigured executor saves its launch config', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    let commandCalls = 0;
    let putBody: Record<string, unknown> | null = null;
    serveExecutor({ clientKind: 'QODER_CLI' }, null);
    server.use(
      http.post('/api/executors/10000/launch-command', async (input) => {
        commandCalls += 1;
        return resolveLaunchCommand(input);
      }),
      http.put('/api/executors/10000/launch-config', async ({ request }) => {
        putBody = await request.json() as Record<string, unknown>;
        const saved = putBody as {
          model?: string | null; reasoningEffort?: string | null;
          contextWindow?: string | null; memoryMode?: string | null; version?: number;
        };
        // The backend persists on save: the subsequently regenerated command must read the just-saved values
        setExecutorLaunchConfig(10000, {
          model: saved.model ?? null, reasoningEffort: saved.reasoningEffort ?? null,
          contextWindow: saved.contextWindow ?? null, memoryMode: saved.memoryMode ?? null,
          version: Number(saved.version ?? 1) + 1,
        });
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            model: saved.model ?? null, reasoningEffort: saved.reasoningEffort ?? null,
            contextWindow: saved.contextWindow ?? null, memoryMode: saved.memoryMode ?? null,
            version: Number(saved.version ?? 1) + 1,
          },
        });
      }),
    );
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(await within(dialog).findByText('This Executor has no startup settings. Select and save them first.')).toBeInTheDocument();
    expect(within(dialog).getByText('Not configured: select and save startup settings before generating a command.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'More copy options' })).toBeDisabled();
    // When not configured, do not request a command from the server, to avoid generating a misleading startup command
    expect(commandCalls).toBe(0);

    await selectInForm(user, dialog, 'Memory mode', 'Platform memory (recommended)');
    await selectInForm(user, dialog, 'Qoder model', 'Auto (default)');
    await selectInForm(user, dialog, 'Context window', '1M');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
    expect(putBody).toMatchObject({
      memoryMode: 'platform', model: 'auto', reasoningEffort: 'medium',
      contextWindow: '1000000', version: 1,
    });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeEnabled());
    await waitFor(() => expect(previewedCommand(dialog)).toContain('--context-window 1000000'));
    expect(commandCalls).toBeGreaterThan(0);
    expect(writeText).not.toHaveBeenCalled();
  });

  // The output format (os) only affects how the command is assembled; it is not part of the startup config and must not be persisted when switched
  it('regenerates the command server-side when the output OS switches to Windows', async () => {
    const user = userEvent.setup();
    const commandBodies: Record<string, unknown>[] = [];
    let putCalls = 0;
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(
      http.post('/api/executors/10000/launch-command', async (input) => {
        commandBodies.push(await input.request.clone().json() as Record<string, unknown>);
        return resolveLaunchCommand(input);
      }),
      http.put('/api/executors/10000/launch-config', () => {
        putCalls += 1;
        return HttpResponse.json({
          success: false, code: '17099', message: 'Switching output format must not persist', data: null, traceId: null,
        });
      }),
    );
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await waitFor(() => expect(previewedCommand(dialog)).toContain('--context-window 260000'));

    await user.click(within(dialog).getByText('Windows'));

    await waitFor(() => expect(commandBodies.some((body) => body.os === 'windows')).toBe(true));
    // The request body contains only the output format and no launch values, so the page's and MCP's startup parameters always stay consistent
    for (const body of commandBodies) {
      expect(Object.keys(body)).toEqual(['os']);
    }
    expect(putCalls).toBe(0);
    await waitFor(() => {
      expect(previewedCommand(dialog)).toContain('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8');
    });
  });

  // When the config is incomplete, the server refuses to generate a command; the page must truthfully show the reason and not degrade into a seemingly usable command
  it('reports the incomplete-config reason instead of generating a misleading command', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.post('/api/executors/10000/launch-command', () => HttpResponse.json({
      success: false, code: '17007',
      message: 'The startup configuration is incomplete (missing Qoder startup parameters). Save the startup configuration before generating a command.',
      data: null, traceId: null,
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(await within(dialog).findByText('The startup configuration is incomplete. Save it before generating a command.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    // Both the preview and the copy-failure notice give the same reason; the clipboard is not written and the modal stays open
    await waitFor(() => {
      expect(screen.getAllByText('The startup configuration is incomplete. Save it before generating a command.').length).toBeGreaterThanOrEqual(2);
    });
    expect(writeText).not.toHaveBeenCalled();
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
  });

  // When an old caller still tries to temporarily override launch values, point clearly to the update endpoint rather than silently replacing them
  it('maps the override rejection to the modify-config guidance', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.post('/api/executors/10000/launch-command', () => HttpResponse.json({
      success: false, code: '17008',
      message: 'Temporary override of the startup parameter model is not supported. Modify and save the startup configuration first.',
      data: null, traceId: null,
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(await within(dialog).findByText('Temporary startup overrides are not supported. Save the configuration first.')).toBeInTheDocument();
  });

  // A legacy executor missing a client type: the server refuses to generate a command rather than silently interpreting it as claude; the page truthfully shows the reason
  it('refuses to build a startup command for an executor without a client kind', async () => {
    const user = userEvent.setup();
    serveExecutor({ clientKind: null });
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    expect(await within(dialog).findByText('This Executor has no client type. A startup command cannot be generated.')).toBeInTheDocument();
    expect(previewedCommand(dialog)).not.toContain('--provider');
  });

  it('preserves edited options when saving after a model switch without copying a command', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    let putBody: Record<string, unknown> | null = null;
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.put('/api/executors/10000/launch-config', async ({ request }) => {
      putBody = await request.json() as Record<string, unknown>;
      // The backend persists on save: the preview regenerated after saving must read ultimate, not the original auto
      setExecutorLaunchConfig(10000, {
        model: 'ultimate', reasoningEffort: 'low', contextWindow: '1000000',
        memoryMode: 'platform', version: 2,
      });
      return HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          model: 'ultimate', reasoningEffort: 'low', contextWindow: '1000000',
          memoryMode: 'platform', version: 2,
        },
      });
    }));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await selectInForm(user, dialog, 'Reasoning effort', 'Low');
    await selectInForm(user, dialog, 'Context window', '1M');
    await selectInForm(user, dialog, 'Qoder model', 'Ultimate');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
    expect(putBody).toMatchObject({
      model: 'ultimate', reasoningEffort: 'low', contextWindow: '1000000',
      memoryMode: 'platform', version: 1,
    });
    expect(writeText).not.toHaveBeenCalled();
    // After saving, the preview is re-fetched from the server, showing exactly the values just persisted to the database
    await waitFor(() => {
      expect(previewedCommand(dialog)).toContain('--model ultimate');
      expect(previewedCommand(dialog)).toContain('--reasoning-effort low');
      expect(previewedCommand(dialog)).toContain('--context-window 1000000');
    });
  });

  it('treats a config as unconfigured only when every launch value is null', () => {
    expect(isLaunchConfigured(null)).toBe(false);
    expect(isLaunchConfigured({
      model: null, reasoningEffort: null, contextWindow: null, memoryMode: null, version: 1,
    })).toBe(false);
    // A non-Qoder executor persists only the memory mode, which also counts as configured
    expect(isLaunchConfigured({
      model: null, reasoningEffort: null, contextWindow: null, memoryMode: 'platform', version: 1,
    })).toBe(true);
    expect(isLaunchConfigured({
      model: 'auto', reasoningEffort: null, contextWindow: null, memoryMode: null, version: 1,
    })).toBe(true);
  });

  it.each([
    ['17001', 'This Executor no longer exists. A startup command cannot be generated.'],
    ['17005', 'The configuration has changed. Refresh and try again.'],
    ['17006', 'This model is no longer available. Select another model.'],
    ['17007', 'The startup configuration is incomplete. Save it before generating a command.'],
    ['17008', 'Temporary startup overrides are not supported. Save the configuration first.'],
    ['17011', 'This Executor has no client type. A startup command cannot be generated.'],
  ])('maps launch error code %s to an operator-readable reason', (code, expected) => {
    expect(launchErrorMessage(new ApiError(code, 'server text', null), 'Fallback text')).toBe(expected);
  });

  it('keeps the server message for unmapped business failures and hides technical system errors', () => {
    expect(launchErrorMessage(new ApiError('17099', 'System busy', null), 'Fallback text')).toBe('System busy');
    expect(launchErrorMessage(new ApiError('17099', '', null), 'Fallback text')).toBe('Fallback text');
    // Network interruptions are wrapped by the interceptor into 10000; the English technical text is meaningless to the operator and must be replaced with the business fallback text
    expect(launchErrorMessage(new ApiError('10000', 'Network Error', null), 'Fallback text')).toBe('Fallback text');
    expect(launchErrorMessage(new Error('Network error'), 'Fallback text')).toBe('Fallback text');
  });

  // QA-2 (tsx:559-561): for a non-Qoder executor with an existing server config, only memoryMode is filled back; the copy PUT payload contains only memoryMode+version
  it('backfills only memoryMode for a non-Qoder executor when the server already has a config', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    let putBody: Record<string, unknown> | null = null;
    // The server already has a config: write it directly into the mock store, so reading the config and generating the command read the same data
    serveExecutor({ clientKind: 'CLAUDE_CODE' }, { memoryMode: 'provider-local', version: 3 });
    server.use(
      http.put('/api/executors/10000/launch-config', async ({ request }) => {
        putBody = await request.json() as Record<string, unknown>;
        const saved = putBody as { memoryMode?: string | null; version?: number };
        const version = Number(saved.version ?? 3) + 1;
        // The backend persists on save: the command copied afterwards must carry the just-saved memory mode
        setExecutorLaunchConfig(10000, { memoryMode: saved.memoryMode ?? null, version });
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            model: null, reasoningEffort: null, contextWindow: null,
            memoryMode: saved.memoryMode ?? null, version,
          },
        });
      }),
    );
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    // memoryMode is filled back with the server value; non-Qoder does not render the model/reasoningEffort/Context Window trio
    await waitFor(() => expect(previewedCommand(dialog)).toContain('--memory-mode provider-local'));
    expect(within(dialog).queryByText('Qoder model')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Reasoning effort')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Context window')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const cmd = writeText.mock.calls[0][0];
    expect(cmd).toContain('--memory-mode provider-local');
    expect(cmd).not.toContain('--model');
    expect(cmd).not.toContain('--context-window');
    // The PUT payload contains only memoryMode + version, without model/reasoningEffort/contextWindow
    expect(putBody).toMatchObject({ memoryMode: 'provider-local', version: 3 });
    expect(putBody).not.toHaveProperty('model');
    expect(putBody).not.toHaveProperty('reasoningEffort');
    expect(putBody).not.toHaveProperty('contextWindow');
  });

  // When the database config cannot be read (e.g. the executor was deleted), no command may be generated, and it must not fall back to browser preferences or defaults
  it('blocks copying and explains why when the launch config cannot be read', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    let commandCalls = 0;
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(
      http.get('/api/executors/10000/launch-config', () => HttpResponse.json({
        success: false, code: '17001', message: 'executor not found', data: null, traceId: null,
      })),
      http.post('/api/executors/10000/launch-command', async (input) => {
        commandCalls += 1;
        return resolveLaunchCommand(input);
      }),
    );
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');

    // Both the Alert and the command preview give the same reason, so the operator never sees a misleading command
    const reason = 'This Executor no longer exists. A startup command cannot be generated.';
    expect((await within(dialog).findAllByText(reason)).length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByRole('button', { name: 'Copy startup command' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'More copy options' })).toBeDisabled();
    expect(commandCalls).toBe(0);
    expect(writeText).not.toHaveBeenCalled();
  });

  // Before saving, the config and version must be re-read; if the re-read also fails, truthfully report and abort — never guess the version when persisting
  it('aborts the save with a read-failure message when the config version cannot be re-read', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    let putCalls = 0;
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    // GET always fails: opening the modal enters the error state, and the re-read on save also fails
    server.use(
      http.get('/api/executors/10000/launch-config', () => HttpResponse.error()),
      http.put('/api/executors/10000/launch-config', () => {
        putCalls += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { model: null, reasoningEffort: null, contextWindow: null, memoryMode: 'provider-local', version: 2 },
        });
      }),
    );
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    // Both the Alert and the command preview slot give the same reason — two places, just like the 17001 case above
    expect((await within(dialog).findAllByText('Failed to read the startup configuration. A command cannot be generated.')).length)
      .toBeGreaterThanOrEqual(2);

    // A non-Qoder executor only requires the memory mode; saving after selecting it reaches the re-read branch
    await selectInForm(user, dialog, 'Memory mode', 'Local Agent memory');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('Failed to read the startup configuration. It cannot be saved.')).toBeInTheDocument();
    expect(putCalls).toBe(0);
    expect(writeText).not.toHaveBeenCalled();
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
  });

  it('re-reads the config version before saving when the initial read failed', async () => {
    const user = userEvent.setup();
    let getCalls = 0;
    let putBody: Record<string, unknown> | null = null;
    serveExecutor({ clientKind: 'CLAUDE_CODE' });
    server.use(
      http.get('/api/executors/10000/launch-config', () => {
        getCalls += 1;
        // The 1st call (opening the modal) fails; the 2nd (re-read before saving) succeeds and returns version 9
        if (getCalls === 1) return HttpResponse.error();
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            model: null, reasoningEffort: null, contextWindow: null,
            memoryMode: 'platform', version: 9,
          },
        });
      }),
      http.put('/api/executors/10000/launch-config', async ({ request }) => {
        putBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            model: null, reasoningEffort: null, contextWindow: null,
            memoryMode: 'provider-local', version: 10,
          },
        });
      }),
    );
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await waitFor(() => expect(getCalls).toBe(1));

    await selectInForm(user, dialog, 'Memory mode', 'Local Agent memory');
    await user.click(within(dialog).getByRole('button', { name: 'Save configuration' }));

    expect(await screen.findByText('Startup configuration saved. Restart the Executor with the new command to apply it.')).toBeInTheDocument();
    // The re-read version(9) is carried into the PUT; GET happens exactly twice (opening the modal + re-read before saving)
    expect(putBody).toMatchObject({ memoryMode: 'provider-local', version: 9 });
    expect(getCalls).toBe(2);
  });

  // When the save fails with a code other than 17005/17006, surface the server reason directly; copying is aborted and the modal stays open
  it('shows the server reason when the save fails with an unexpected code', async () => {
    const user = userEvent.setup();
    const writeText = mockClipboardWrite();
    serveExecutor({ clientKind: 'QODER_CLI' });
    server.use(http.put('/api/executors/10000/launch-config', () => HttpResponse.json({
      success: false, code: '17099', message: 'System busy', data: null, traceId: null,
    })));
    renderPage();

    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(await screen.findByRole('button', { name: /Startup command/ }));
    const dialog = await findModalByTitle('Startup command · dev-machine-01');
    await user.click(within(dialog).getByRole('button', { name: 'Copy startup command' }));

    expect(await screen.findByText('System busy')).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
    const wrap = dialog.closest('.ant-modal-wrap') as HTMLElement;
    expect(wrap.style.display).not.toBe('none');
  });

  function mockGroupedExecutor(overrides: Record<string, unknown> = {}) {
    return {
      id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-01', status: 'OFFLINE',
      clientKind: 'QODER_CLI', lastConnectIp: null, lastHeartbeat: null,
      gmtCreate: '2026-07-01T00:00:00Z', ...overrides,
    };
  }

  // By default /api/squads returns an empty array (truthy), so the group label carries the " (Unassigned)" suffix, consistent with the create-modal dropdown.
  function mockGroupedExecutorApis(
    executors: Record<string, unknown>[],
    agents: Record<string, unknown>[] = [],
  ) {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: agents,
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: executors,
      })),
    );
  }

  // There are multiple antd Selects at the top; locate the target dropdown by its placeholder text, then get the combobox inside it.
  function comboboxOfPlaceholder(placeholder: string): HTMLElement {
    const select = screen.getByText(placeholder).closest('.ant-select');
    if (!select) throw new Error(`Cannot find the dropdown with placeholder ${placeholder}`);
    return within(select as HTMLElement).getByRole('combobox');
  }

  // The squad filter dropdown only reads GET /api/squads; each Agent's owner label is provided by the caller via mockAgent's squadNames.
  function mockSquadFilterApis(
    executors: Record<string, unknown>[],
    agents: Record<string, unknown>[] = [],
    seenExecutorQueries: string[] = [],
  ) {
    const squad = (id: number, name: string, memberAgentIds: number[]) => ({
      id, name, description: '', ownerId: 1, version: 0, gmtCreate: '2026-07-01T00:00:00Z',
      memberAgentIds, memberCount: memberAgentIds.length,
    });
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: agents,
      })),
      http.get('/api/executors', ({ request }) => {
        seenExecutorQueries.push(new URL(request.url).search);
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null, data: executors,
        });
      }),
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [squad(7, 'Squad A', [1]), squad(8, 'Squad B', [2])],
      })),
    );
  }

  // The inline squad tag may share the group's name (e.g. "Ungrouped"), so match the group title only within the collapse header.
  function collapseItemOf(label: string | RegExp, root: HTMLElement = document.body): HTMLElement {
    const item = Array.from(root.querySelectorAll('.ant-collapse-item')).find((candidate) => {
      const text = candidate.querySelector('.ant-collapse-header')?.textContent ?? '';
      return typeof label === 'string' ? text.includes(label) : label.test(text);
    });
    if (!item) throw new Error(`Cannot find the collapse panel for group ${String(label)}`);
    return item as HTMLElement;
  }

  function expectExpanded(item: HTMLElement, expanded: boolean) {
    if (expanded) {
      expect(item).toHaveClass('ant-collapse-item-active');
    } else {
      expect(item).not.toHaveClass('ant-collapse-item-active');
    }
  }

  async function toggleGroup(
    user: ReturnType<typeof userEvent.setup>,
    label: string | RegExp,
    root: HTMLElement = document.body,
  ): Promise<HTMLElement> {
    const item = collapseItemOf(label, root);
    const header = item.querySelector('.ant-collapse-header');
    if (!header) throw new Error(`Cannot find the collapse header for group ${String(label)}`);
    await user.click(header as HTMLElement);
    return item;
  }

  // Groups are expanded by default; if the target group is not expanded, click to expand it, leave it alone if already expanded, then assert the expanded state.
  async function expandAgentGroup(
    user: ReturnType<typeof userEvent.setup>,
    label: string,
    root: HTMLElement = document.body,
  ): Promise<HTMLElement> {
    await within(root).findByText(label);
    const item = collapseItemOf(label, root);
    if (!item.classList.contains('ant-collapse-item-active')) {
      await toggleGroup(user, label, root);
    }
    expectExpanded(item, true);
    return item;
  }

  it('renders one panel per owning agent expanded by default with count and status summary', async () => {
    const user = userEvent.setup();
    mockGroupedExecutorApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Full-stack development agent', name: 'dev-machine-01', status: 'ONLINE' }),
      mockGroupedExecutor({ id: 11, agentId: 1, agentName: 'Full-stack development agent', name: 'dev-machine-02', status: 'OFFLINE' }),
      mockGroupedExecutor({ id: 12, agentId: 2, agentName: 'CR agent', name: 'cr-machine-01', status: 'BUSY', clientKind: 'QODER_CN_CLI' }),
    ]);
    renderPage();

    await screen.findByText('Full-stack development agent (Unassigned)');
    const devGroup = collapseItemOf('Full-stack development agent (Unassigned)');
    const crGroup = collapseItemOf('CR agent (Unassigned)');

    expectExpanded(devGroup, true);
    expectExpanded(crGroup, true);

    // In the expanded state the group header's count and status summary remain visible (zero-count badges are hidden per the prototype), and the executor rows inside the group are rendered
    expect(within(devGroup).getByText('2 Executors')).toBeInTheDocument();
    expect(within(devGroup).getByText('Online 1')).toBeInTheDocument();
    expect(within(devGroup).queryByText('Busy 0')).not.toBeInTheDocument();
    expect(within(devGroup).getByText('Offline 1')).toBeInTheDocument();
    expect(within(crGroup).getByText('1 Executors')).toBeInTheDocument();
    expect(within(crGroup).getByText('Busy 1')).toBeInTheDocument();
    expect(screen.getByText('dev-machine-01')).toBeInTheDocument();
    expect(screen.getByText('cr-machine-01')).toBeInTheDocument();

    await toggleGroup(user, 'Full-stack development agent (Unassigned)');

    const closedDev = collapseItemOf('Full-stack development agent (Unassigned)');
    expectExpanded(closedDev, false);
    expectExpanded(collapseItemOf('CR agent (Unassigned)'), true);
    expect(within(closedDev).queryByText('dev-machine-01')).not.toBeInTheDocument();
    expect(within(closedDev).queryByText('dev-machine-02')).not.toBeInTheDocument();
    expect(within(collapseItemOf('CR agent (Unassigned)')).getByText('cr-machine-01')).toBeInTheDocument();
  });

  it('collapses one agent group without touching the others and expands it again', async () => {
    const user = userEvent.setup();
    mockGroupedExecutorApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Full-stack development agent', name: 'dev-machine-01' }),
      mockGroupedExecutor({ id: 12, agentId: 2, agentName: 'CR agent', name: 'cr-machine-01' }),
    ]);
    renderPage();

    await screen.findByText('Full-stack development agent (Unassigned)');
    expectExpanded(collapseItemOf('Full-stack development agent (Unassigned)'), true);
    expectExpanded(collapseItemOf('CR agent (Unassigned)'), true);

    await toggleGroup(user, 'Full-stack development agent (Unassigned)');
    const closed = collapseItemOf('Full-stack development agent (Unassigned)');
    expectExpanded(closed, false);
    expectExpanded(collapseItemOf('CR agent (Unassigned)'), true);
    expect(within(closed).queryByText('dev-machine-01')).not.toBeInTheDocument();
    expect(screen.getByText('cr-machine-01')).toBeInTheDocument();

    await toggleGroup(user, 'Full-stack development agent (Unassigned)');
    const reopened = collapseItemOf('Full-stack development agent (Unassigned)');
    expectExpanded(reopened, true);
    expectExpanded(collapseItemOf('CR agent (Unassigned)'), true);
    expect(within(reopened).getByText('dev-machine-01')).toBeInTheDocument();
  });

  it('separates same-named agents into different groups using the squad suffix', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          mockAgent(40169, '全栈开发', ['独立开发者小队']),
          mockAgent(40170, '全栈开发', ['开发+评审双人组']),
        ],
      })),
      ...mockSquadApis(),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          mockGroupedExecutor({ id: 10, agentId: 40169, agentName: '全栈开发', name: 'solo-runner' }),
          mockGroupedExecutor({ id: 11, agentId: 40170, agentName: '全栈开发', name: 'duo-runner' }),
        ],
      })),
    );
    renderPage();

    await screen.findByText('全栈开发 (独立开发者小队)');
    expectExpanded(collapseItemOf('全栈开发 (独立开发者小队)'), true);
    expectExpanded(collapseItemOf('全栈开发 (开发+评审双人组)'), true);

    const soloGroup = await expandAgentGroup(user, '全栈开发 (独立开发者小队)');
    const duoGroup = await expandAgentGroup(user, '全栈开发 (开发+评审双人组)');

    expect(soloGroup).not.toBe(duoGroup);
    expect(within(soloGroup).getByText('solo-runner')).toBeInTheDocument();
    expect(within(soloGroup).queryByText('duo-runner')).not.toBeInTheDocument();
    expect(within(duoGroup).getByText('duo-runner')).toBeInTheDocument();
    expect(within(duoGroup).queryByText('solo-runner')).not.toBeInTheDocument();
  });

  it('puts executors without a resolvable agent name into Unknown Agent and sorts it last', async () => {
    const user = userEvent.setup();
    mockGroupedExecutorApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: null, name: 'orphan-runner' }),
      mockGroupedExecutor({ id: 11, agentId: 2, agentName: 'Beta agent', name: 'beta-runner' }),
    ]);
    renderPage();

    await screen.findByText('Unknown Agent');
    const unknownGroup = collapseItemOf('Unknown Agent');
    expectExpanded(unknownGroup, true);
    expectExpanded(collapseItemOf('Beta agent (Unassigned)'), true);
    const items = Array.from(document.querySelectorAll('.ant-collapse-item'));
    expect(items[items.length - 1]).toBe(unknownGroup);

    await expandAgentGroup(user, 'Unknown Agent');
    expect(within(collapseItemOf('Unknown Agent')).getByText('orphan-runner')).toBeInTheDocument();

    await expandAgentGroup(user, 'Beta agent (Unassigned)');
    expect(within(collapseItemOf('Beta agent (Unassigned)')).getByText('beta-runner')).toBeInTheDocument();
    expect(within(collapseItemOf('Unknown Agent')).queryByText('beta-runner')).not.toBeInTheDocument();
  });

  it('keeps a manually collapsed group collapsed and leaves newly appearing groups collapsed', async () => {
    const user = userEvent.setup();
    mockGroupedExecutorApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Full-stack development agent', name: 'dev-machine-01' }),
    ]);
    const { queryClient } = renderPage();
    await screen.findByText('Full-stack development agent (Unassigned)');

    await toggleGroup(user, 'Full-stack development agent (Unassigned)');
    expectExpanded(collapseItemOf('Full-stack development agent (Unassigned)'), false);

    await act(async () => {
      queryClient.setQueryData(['executors', undefined, []], [
        mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Full-stack development agent', name: 'dev-machine-01' }),
        mockGroupedExecutor({ id: 12, agentId: 2, agentName: 'CR agent', name: 'cr-machine-01' }),
      ]);
    });

    await screen.findByText('CR agent (Unassigned)');
    expectExpanded(collapseItemOf('CR agent (Unassigned)'), false);
    expectExpanded(collapseItemOf('Full-stack development agent (Unassigned)'), false);
    expect(screen.queryByText('cr-machine-01')).not.toBeInTheDocument();
  });

  it('narrows the groups to the selected agent through the top filter', async () => {
    const user = userEvent.setup();
    const alphaRunner = mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha agent', name: 'alpha-runner' });
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [mockAgent(1, 'Alpha agent'), mockAgent(2, 'Beta agent')],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [alphaRunner, mockGroupedExecutor({ id: 11, agentId: 2, agentName: 'Beta agent', name: 'beta-runner' })],
      })),
      http.get('/api/agents/1/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [alphaRunner],
      })),
    );
    renderPage();

    await screen.findByText('Beta agent (Unassigned)');
    expect(document.querySelectorAll('.ant-collapse-item')).toHaveLength(2);

    await user.click(comboboxOfPlaceholder('Select Agent'));
    await user.click(await screen.findByText('Alpha agent', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => {
      expect(document.querySelectorAll('.ant-collapse-item')).toHaveLength(1);
    });
    expectExpanded(collapseItemOf('Alpha agent (Unassigned)'), true);
    expect(screen.queryByText('Beta agent (Unassigned)')).not.toBeInTheDocument();

    const alphaGroup = await expandAgentGroup(user, 'Alpha agent (Unassigned)');
    expect(within(alphaGroup).getByText('alpha-runner')).toBeInTheDocument();
    expect(screen.queryByText('beta-runner')).not.toBeInTheDocument();
  });

  it('still opens the startup command modal for a row inside its agent group', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha agent', name: 'alpha-runner' }),
          mockGroupedExecutor({ id: 11, agentId: 2, agentName: 'Beta agent', name: 'beta-runner' }),
        ],
      })),
      http.get('/api/executors/11/token', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: 'exec_beta_token',
      })),
    );
    renderPage();

    const betaGroup = await expandAgentGroup(user, 'Beta agent (Unassigned)');
    expect(within(betaGroup).getByText('beta-runner')).toBeInTheDocument();
    await user.click(within(betaGroup).getByRole('button', { name: /Startup command/ }));

    expect(await screen.findByRole('dialog', { name: 'Startup command · beta-runner' })).toBeInTheDocument();
  });

  it('keeps the flat empty table when there is no executor at all', async () => {
    mockGroupedExecutorApis([]);
    renderPage();

    expect(await screen.findByText('Executor management')).toBeInTheDocument();
    expect(document.querySelector('.ant-collapse')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create executor/ })).toBeInTheDocument();
  });

  it('buckets executors by squad in the Group by Squad view and keeps unaffiliated ones visible', async () => {
    const user = userEvent.setup();
    mockSquadFilterApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
      mockGroupedExecutor({ id: 11, agentId: 2, agentName: 'Beta', name: 'b-runner', squadIds: [8], squadNames: ['Squad B'] }),
      mockGroupedExecutor({ id: 12, agentId: 3, agentName: 'Gamma', name: 'loose-runner', squadIds: null, squadNames: null }),
    ], [
      mockAgent(1, 'Alpha', ['Squad A']),
      mockAgent(2, 'Beta', ['Squad B']),
      mockAgent(3, 'Gamma'),
    ]);
    renderPage();

    await screen.findByText('Gamma (Unassigned)');
    expectExpanded(collapseItemOf('Alpha (Squad A)'), true);
    // The default is the Agent-grouping view: the inline "Ungrouped" tag still appears, but there must be no squad-grouping view link
    expect(screen.queryByRole('link', { name: /View squad/ })).not.toBeInTheDocument();

    await user.click(screen.getByText('Group by Squad'));

    // "Ungrouped" appears both in the group header and in the inline squad tag
    await screen.findAllByText('Ungrouped');
    expect(document.querySelectorAll('.ant-collapse-item')).toHaveLength(3);
    const items = Array.from(document.querySelectorAll('.ant-collapse-item'));
    const squadAGroup = collapseItemOf('Squad A');
    const looseGroup = collapseItemOf('Ungrouped');
    expectExpanded(squadAGroup, true);
    expectExpanded(collapseItemOf('Squad B'), true);
    expect(within(squadAGroup).getByText('1 Executors')).toBeInTheDocument();
    expect(within(looseGroup).getByText('1 Executors')).toBeInTheDocument();
    expect(screen.getByText('a-runner')).toBeInTheDocument();
    // The unaffiliated group always sorts last, and unassigned executors are not hidden
    expect(items[items.length - 1]).toBe(looseGroup);

    // The squad name itself is a view-squad link; clicking it only navigates, without collapsing/expanding the group
    const squadNameLink = within(squadAGroup).getByRole('link', { name: 'View squad: Squad A' });
    expect(squadNameLink).toHaveAttribute('href', '/squads?squadId=7');
    await user.click(squadNameLink);
    expectExpanded(squadAGroup, true);

    // Groups are expanded by default and clicking the group header collapses them; here we only verify that clicking the link does not change the expanded state
    const opened = squadAGroup;
    expectExpanded(opened, true);
    expect(within(opened).getByText('a-runner')).toBeInTheDocument();
    await user.click(within(opened).getByRole('link', { name: 'View squad: Squad A' }));
    expectExpanded(opened, true);
  });

  it('re-requests the executors with the selected squad ids comma joined', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    mockSquadFilterApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
    ], [mockAgent(1, 'Alpha')], seen);
    renderPage();

    // antd puts the aria-label on both the outer div and the inner combobox input; the placeholder span is pointer-events:none
    await user.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
    await user.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(seen.some((query) => query.includes('squadIds=7'))).toBe(true));
    // axios's default array form (squadIds[]=7) cannot be bound by Spring's @RequestParam List<Long>
    expect(seen.some((query) => query.includes('squadIds%5B%5D'))).toBe(false);
  });

  it('loads squad labels and filter options without requesting every squad detail', async () => {
    const user = userEvent.setup();
    const detailRequests: string[] = [];
    mockSquadFilterApis([
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
    ], [mockAgent(1, 'Alpha', ['Squad A'])]);
    server.use(http.get('/api/squads/:id', ({ request }) => {
      detailRequests.push(new URL(request.url).pathname);
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: {} });
    }));
    renderPage();

    // The owner label comes from squadNames in /api/agents; the filter dropdown comes from a single GET /api/squads.
    await screen.findByText('Alpha (Squad A)');
    await user.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
    await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' });

    expect(detailRequests).toEqual([]);
  });

  it('keeps the previous executor rows while the new squad filter is loading', async () => {
    const user = userEvent.setup();
    const squad = (id: number, name: string, memberAgentIds: number[]) => ({
      id, name, description: '', ownerId: 1, version: 0, gmtCreate: '2026-07-01T00:00:00Z',
      memberAgentIds, memberCount: memberAgentIds.length,
    });
    const seen: string[] = [];
    let releaseSecond!: () => void;
    const secondPending = new Promise<void>((resolve) => { releaseSecond = resolve; });
    pendingResponses.add(releaseSecond);
    const response = (data: Record<string, unknown>[]) => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data,
    });
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockAgent(1, 'Alpha', ['Squad A'])],
      })),
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [squad(7, 'Squad A', [1])],
      })),
      http.get('/api/executors', async ({ request }) => {
        seen.push(new URL(request.url).search);
        if (seen.length === 1) {
          return response([mockGroupedExecutor({
            id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'],
          })]);
        }
        await secondPending;
        return response([mockGroupedExecutor({
          id: 11, agentId: 1, agentName: 'Alpha', name: 'b-runner', squadIds: [7], squadNames: ['Squad A'],
        })]);
      }),
    );
    const { queryClient, container } = renderPage();
    const page = within(container);

    try {
      const group = await expandAgentGroup(user, 'Alpha (Squad A)', container);
      expect(within(group).getByText('a-runner')).toBeInTheDocument();

      await user.click(page.getByRole('combobox', { name: 'Filter by squad' }));
      await user.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));

      await waitFor(() => expect(seen.some((query) => query.includes('squadIds=7'))).toBe(true));
      // keepPreviousData: while the filter request has not returned, the previous list stays on the page instead of flashing back to an empty table
      expect(page.getByText('Alpha (Squad A)')).toBeInTheDocument();
      expect(within(collapseItemOf('Alpha (Squad A)', container)).getByText('a-runner')).toBeInTheDocument();
      expect(page.queryByText('b-runner')).not.toBeInTheDocument();
    } finally {
      await act(async () => { releaseSecond(); });
    }
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(await page.findByText('b-runner')).toBeInTheDocument();
    expect(page.queryByText('a-runner')).not.toBeInTheDocument();
  });

  it('narrows the per-agent executor endpoint client side because it takes no squad parameter', async () => {
    const user = userEvent.setup();
    const seenAgentScope: string[] = [];
    const squad = (id: number, name: string, memberAgentIds: number[]) => ({
      id, name, description: '', ownerId: 1, version: 0, gmtCreate: '2026-07-01T00:00:00Z',
      memberAgentIds, memberCount: memberAgentIds.length,
    });
    const runners = [
      mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
      mockGroupedExecutor({ id: 11, agentId: 1, agentName: 'Alpha', name: 'b-runner', squadIds: [8], squadNames: ['Squad B'] }),
      mockGroupedExecutor({ id: 12, agentId: 1, agentName: 'Alpha', name: 'loose-runner', squadIds: null, squadNames: null }),
    ];
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockAgent(1, 'Alpha', ['Squad A'])],
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: runners,
      })),
      http.get('/api/agents/1/executors', ({ request }) => {
        seenAgentScope.push(new URL(request.url).search);
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null, data: runners,
        });
      }),
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [squad(7, 'Squad A', [1]), squad(8, 'Squad B', [])],
      })),
    );
    renderPage();

    await user.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
    await user.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));
    await user.click(comboboxOfPlaceholder('Select Agent'));
    await user.click(await screen.findByText('Alpha', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(seenAgentScope.length).toBeGreaterThan(0));
    // The per-agent endpoint does not accept squadIds, so the filter result can only be narrowed on the frontend
    expect(seenAgentScope.every((query) => !query.includes('squadIds'))).toBe(true);

    await screen.findByText('Alpha (Squad A)');
    await user.click(screen.getByText('Group by Squad'));
    await waitFor(() => expect(screen.queryByText('Alpha (Squad A)')).not.toBeInTheDocument());

    const panels = Array.from(document.querySelectorAll('.ant-collapse-item'));
    expect(panels).toHaveLength(1);
    // Squad groups are expanded by default; assert the row content directly, then clicking the group header collapses it
    const panel = panels[0] as HTMLElement;
    expect(within(panel).getByText('a-runner')).toBeInTheDocument();
    expect(within(panel).queryByText('b-runner')).not.toBeInTheDocument();
    expect(within(panel).queryByText('loose-runner')).not.toBeInTheDocument();
    expect(screen.queryByText('Ungrouped')).not.toBeInTheDocument();
  });

  describe('view preference persistence', () => {
    it('opens in the squad-grouped view by default and persists every toggle', async () => {
      const user = userEvent.setup();
      localStorage.removeItem('autowonder.executors.view');
      mockSquadFilterApis([
        mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
      ], [mockAgent(1, 'Alpha', ['Squad A'])]);
      renderPage();

      // The inline squad tag is also written as Squad A; the Group by Squad view link is the unique identifier of the group header
      await screen.findByRole('link', { name: 'View squad: Squad A' });
      expect(screen.queryByText('Alpha (Squad A)')).not.toBeInTheDocument();

      await user.click(screen.getByText('Group by Agent'));

      await screen.findByText('Alpha (Squad A)');
      expect(localStorage.getItem('autowonder.executors.view')).toBe('agent');

      await user.click(screen.getByText('Group by Squad'));

      await screen.findByRole('link', { name: 'View squad: Squad A' });
      expect(localStorage.getItem('autowonder.executors.view')).toBe('squad');
    });

    it('restores the stored agent-grouped view', async () => {
      // beforeEach already wrote 'agent'; restate it explicitly here to simulate restoring the user's last view after a refresh
      localStorage.setItem('autowonder.executors.view', 'agent');
      mockSquadFilterApis([
        mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
      ], [mockAgent(1, 'Alpha', ['Squad A'])]);
      renderPage();

      await screen.findByText('Alpha (Squad A)');
      expect(screen.queryByText('Ungrouped')).not.toBeInTheDocument();
    });

    it('falls back to the squad-grouped view when the stored view value is invalid', async () => {
      localStorage.setItem('autowonder.executors.view', 'bogus');
      mockSquadFilterApis([
        mockGroupedExecutor({ id: 10, agentId: 1, agentName: 'Alpha', name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
      ], [mockAgent(1, 'Alpha', ['Squad A'])]);
      renderPage();

      await screen.findByRole('link', { name: 'View squad: Squad A' });
      expect(screen.queryByText('Alpha (Squad A)')).not.toBeInTheDocument();
    });

    it('shows the empty table instead of a blank panel in the squad view when there is no executor', async () => {
      localStorage.removeItem('autowonder.executors.view');
      mockGroupedExecutorApis([]);
      renderPage();

      expect(await screen.findByText('Executor management')).toBeInTheDocument();
      expect(document.querySelector('.ant-collapse')).not.toBeInTheDocument();
      expect(document.querySelector('.ant-table')).toBeInTheDocument();
    });
  });
  it('shows process startup separately and sends an update restart from details', async () => {
    const user = userEvent.setup();
    serveExecutor({ status: 'ONLINE', restartSupported: true, updateRestartSupported: true, lastStartedAt: '2026-09-11T07:00:00Z' });
    let body: unknown;
    server.use(http.post('/api/executors/10000/restart', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ success: true, code: '0', data: { requestId: 'r1', status: 'REQUESTED', message: 'waiting' } });
    }));
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    expect(screen.getAllByText('Last started').length).toBeGreaterThan(0);
    expect(screen.queryByText('Created at')).not.toBeInTheDocument();
    expect(screen.queryByText('Token')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Details' }));
    const drawer = await screen.findByRole('dialog', { name: 'dev-machine-01 · Executor details' });
    expect(within(drawer).getByText('Created at')).toBeInTheDocument();
    expect(within(drawer).getByText('Last started')).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Update and restart' }));
    await waitFor(() => expect(body).toEqual({ update: true }));
    expect(await screen.findByText('Request sent. Waiting for the client restart result.')).toBeInTheDocument();
    expect(screen.queryByText('Restart succeeded')).not.toBeInTheDocument();
  });

  it('does not offer remote restart for a legacy client', async () => {
    const user = userEvent.setup();
    serveExecutor({ status: 'ONLINE', restartSupported: false });
    renderPage();
    await expandAgentGroup(user, 'A (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Details' }));
    const drawer = await screen.findByRole('dialog', { name: 'dev-machine-01 · Executor details' });
    expect(within(drawer).getByRole('button', { name: 'Restart client' })).toBeDisabled();
    expect(within(drawer).getByRole('button', { name: 'Update and restart' })).toBeDisabled();
  });

  describe('Upgrade decision', () => {
    function upgradable(overrides: Partial<ExecutorVO> = {}): ExecutorVO {
      return {
        id: 10, agentId: 1, agentName: 'Alpha', name: 'runner-01', status: 'ONLINE',
        clientKind: 'QODER_CLI', lastConnectIp: null, lastConnectHostname: null, lastHeartbeat: null,
        gmtCreate: '2026-07-01T00:00:00Z', version: '0.2.155', targetVersion: '0.2.160',
        upgradeSupported: true, upgradeAvailable: true, versionComparable: true, ...overrides,
      };
    }

    function updateTask(overrides: Partial<ExecutorUpdateVO> = {}): ExecutorUpdateVO {
      return {
        taskId: 91, requestId: 'req-1', status: 'PENDING', currentVersion: '0.2.155',
        targetVersion: '0.2.160', attemptCount: 1, maxAttempts: 3, lastError: null,
        source: 'MANUAL', requestedAt: '2026-09-11T08:00:00Z', nextAttemptAt: null,
        completedAt: null, ...overrides,
      };
    }

    function batchResult(
      overrides: Partial<ExecutorUpdateAllResultVO> = {},
    ): ExecutorUpdateAllResultVO {
      return { targetVersion: '0.2.160', total: 2, scheduled: 2, alreadyUpToDate: 0, skipped: [], ...overrides };
    }

    it('counts only the running statuses as in progress', () => {
      expect(isUpdateInProgress(null)).toBe(false);
      expect(isUpdateInProgress(undefined)).toBe(false);
      expect(isUpdateInProgress(updateTask({ status: 'PENDING' }))).toBe(true);
      expect(isUpdateInProgress(updateTask({ status: 'DRAINING' }))).toBe(true);
      expect(isUpdateInProgress(updateTask({ status: 'UPDATING' }))).toBe(true);
      // Terminal states must be allowed through, otherwise an executor with Update failed could never click "Update" again
      expect(isUpdateInProgress(updateTask({ status: 'SUCCESS' }))).toBe(false);
      expect(isUpdateInProgress(updateTask({ status: 'FAILED' }))).toBe(false);
    });

    it('maps the task status onto a label and a tag color', () => {
      expect(updateStatusLabel('PENDING')).toBe('Pending update');
      expect(updateStatusLabel('DRAINING')).toBe('Draining');
      expect(updateStatusLabel('UPDATING')).toBe('Updating');
      expect(updateStatusLabel('SUCCESS')).toBe('Update succeeded');
      expect(updateStatusLabel('FAILED')).toBe('Update failed');
      // When the server adds new statuses in the future, pass them through as-is rather than rendering a blank tag
      expect(updateStatusLabel('ROLLED_BACK')).toBe('ROLLED_BACK');
      expect(updateStatusLabel(null)).toBe('');
      expect(updateStatusColor('FAILED')).toBe('error');
      expect(updateStatusColor('SUCCESS')).toBe('success');
      expect(updateStatusColor('UPDATING')).toBe('processing');
      expect(updateStatusColor('ROLLED_BACK')).toBe('default');
      expect(updateStatusColor(null)).toBe('default');
    });

    describe('upgradeBlockReason', () => {
      it('allows an online executor that reports an older version', () => {
        expect(upgradeBlockReason(upgradable())).toBeNull();
      });

      it('allows an offline executor so the task ships when it reconnects', () => {
        // The server never refuses an upgrade because of being offline; when offline, protocolFeatures has expired and the capability field only means "unknown"
        expect(upgradeBlockReason(upgradable({ status: 'OFFLINE', upgradeSupported: false }))).toBeNull();
      });

      it('refuses an online client that never advertised the upgrade feature', () => {
        expect(upgradeBlockReason(upgradable({ upgradeSupported: false })))
          .toBe('This client does not support remote updates. Upgrade it locally first.');
      });

      it('refuses an executor that already runs the target version', () => {
        expect(upgradeBlockReason(upgradable({ upgradeAvailable: false })))
          .toBe('Already at target version 0.2.160. No update is needed.');
      });

      it('falls back to the reported version when the platform target is missing', () => {
        expect(upgradeBlockReason(upgradable({ upgradeAvailable: false, targetVersion: null })))
          .toBe('Already at target version 0.2.155. No update is needed.');
      });

      it('does not claim an executor is current just because it never reported a version', () => {
        // upgradeAvailable being false may just mean the version is unknown; the server still accepts an upgrade for such executors
        expect(upgradeBlockReason(upgradable({
          version: null, upgradeAvailable: false, versionComparable: false,
        }))).toBeNull();
      });

      it('does not claim an executor is current when its version cannot be parsed', () => {
        // Pre-releases and local builds cannot be parsed into a stable version, so calling them "already at target version" is false; the server's updateOne still accepts them
        for (const version of ['0.2.155-beta.1', 'dev', 'nightly']) {
          expect(upgradeBlockReason(upgradable({
            version, upgradeAvailable: false, versionComparable: false,
          })), version).toBeNull();
        }
      });

      it('refuses while a task runs but allows a retry once it failed', () => {
        expect(upgradeBlockReason(upgradable({ update: updateTask({ status: 'UPDATING' }) })))
          .toBe('An update is already in progress. Wait for the result.');
        expect(upgradeBlockReason(upgradable({
          update: updateTask({ status: 'FAILED', lastError: 'npm registry returned 502' }),
        }))).toBeNull();
      });

      it('checks the version before the client capability, like the server does', () => {
        expect(upgradeBlockReason(upgradable({ upgradeSupported: false, upgradeAvailable: false })))
          .toBe('Already at target version 0.2.160. No update is needed.');
      });
    });

    describe('describeUpdateAllResult', () => {
      it('summarises a batch where every executor was scheduled', () => {
        expect(describeUpdateAllResult(batchResult())).toBe('Target version 0.2.160; Commands sent to 2 Executors');
      });

      it('mentions the executors that were already current', () => {
        expect(describeUpdateAllResult(batchResult({ total: 3, scheduled: 2, alreadyUpToDate: 1 })))
          .toBe('Target version 0.2.160; Commands sent to 2 Executors; 1 Executors already up to date');
      });

      it('mentions the skipped executors so they cannot be overlooked', () => {
        expect(describeUpdateAllResult(batchResult({
          total: 3, scheduled: 1, alreadyUpToDate: 1,
          skipped: [{ executorId: 12, executorName: 'busy-runner', reason: 'An update is already in progress.' }],
        }))).toBe('Target version 0.2.160; Commands sent to 1 Executors; 1 Executors already up to date; 1 Executors skipped');
      });
    });
  });

  describe('One-click update', () => {
    // Upgrade tasks have no global fallback in msw; every case that clicks the button must stub it itself
    function updateTaskPayload(overrides: Record<string, unknown> = {}) {
      return {
        taskId: 91, requestId: 'req-1', status: 'PENDING', currentVersion: '0.2.155',
        targetVersion: '0.2.160', attemptCount: 0, maxAttempts: 3, lastError: null,
        source: 'MANUAL', requestedAt: '2026-09-11T08:00:00Z', nextAttemptAt: null,
        completedAt: null, ...overrides,
      };
    }

    function behindTarget(overrides: Record<string, unknown> = {}) {
      return mockGroupedExecutor({
        status: 'ONLINE', upgradeSupported: true, upgradeAvailable: true, versionComparable: true,
        version: '0.2.155', targetVersion: '0.2.160', ...overrides,
      });
    }

    function serveUpdateOne(capture: (pathname: string) => void, payload = updateTaskPayload()) {
      server.use(http.post('/api/executors/:id/update', ({ request }) => {
        capture(new URL(request.url).pathname);
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: payload });
      }));
    }

    // "Update all" is at the top-right of the card and renders before /api/executors returns, when the list is empty and the button is necessarily disabled.
    // The group title only appears after data arrives; use it to confirm loading is complete, otherwise the assertion catches the loading intermediate state rather than the real state.
    async function waitExecutorsLoaded(label = 'Alpha (Unassigned)') {
      await screen.findByText(label);
    }

    it('sends a per-executor upgrade and reports the target version', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget()]);
      let pathname = '';
      serveUpdateOne((value) => { pathname = value; });
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      const upgrade = await screen.findByRole('button', { name: /^Update$/ });
      expect(upgrade).toBeEnabled();
      await user.click(upgrade);

      expect(await screen.findByText('Update command sent. Target version: 0.2.160.')).toBeInTheDocument();
      expect(pathname).toBe('/api/executors/10/update');
    });

    it('explains why a legacy client cannot be upgraded remotely', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget({ upgradeSupported: false, version: '0.2.150' })]);
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      const upgrade = await screen.findByRole('button', { name: /^Update$/ });
      expect(upgrade).toBeDisabled();
      // A disabled button swallows mouse events, so we can only hover the outer span
      await user.hover(upgrade.parentElement!);
      expect(await screen.findByText('This client does not support remote updates. Upgrade it locally first.')).toBeInTheDocument();
    });

    it('keeps the row button usable for an offline executor', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget({ status: 'OFFLINE', upgradeSupported: false })]);
      let posted = false;
      serveUpdateOne(() => { posted = true; });
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      // Offline does not mean it cannot be upgraded: the task is persisted first and dispatched when the client reconnects
      await user.click(await screen.findByRole('button', { name: /^Update$/ }));
      expect(await screen.findByText('Update command sent. Target version: 0.2.160.')).toBeInTheDocument();
      expect(posted).toBe(true);
    });

    it('keeps the row button usable when the reported version cannot be parsed', async () => {
      const user = userEvent.setup();
      // 0.2.155-beta.1 cannot be parsed into a stable version: upgradeAvailable is false, but versionComparable is also false,
      // so this is not "already at target version", and the server's updateOne still accepts it.
      mockGroupedExecutorApis([behindTarget({
        version: '0.2.155-beta.1', upgradeAvailable: false, versionComparable: false,
      })]);
      let posted = false;
      serveUpdateOne(() => { posted = true; });
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      const upgrade = await screen.findByRole('button', { name: /^Update$/ });
      expect(upgrade).toBeEnabled();
      await user.hover(upgrade.parentElement!);
      expect(screen.queryByText(/No update is needed/)).not.toBeInTheDocument();

      await user.click(upgrade);
      expect(await screen.findByText('Update command sent. Target version: 0.2.160.')).toBeInTheDocument();
      expect(posted).toBe(true);
    });

    it('flags a new version and the running task in the list', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget({
        update: updateTaskPayload({ status: 'DRAINING', source: 'BATCH' }),
      })]);
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      expect(await screen.findByText('New version available')).toBeInTheDocument();
      expect(screen.getByText('Draining')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Update$/ })).toBeDisabled();
    });

    it('surfaces the reason of a failed attempt and lets the operator retry', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget({
        update: updateTaskPayload({
          status: 'FAILED', attemptCount: 3, lastError: 'npm registry returned 502',
        }),
      })]);
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      const tag = await screen.findByText('Update failed');
      await user.hover(tag);
      expect(await screen.findByText('npm registry returned 502')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Update$/ })).toBeEnabled();
    });

    it('shows the backend refusal instead of a generic failure', async () => {
      const user = userEvent.setup();
      const errors = vi.spyOn(message, 'error');
      pendingNotifications.add(async () => {
        for (const result of errors.mock.results) {
          if (result.type === 'return') {
            result.value();
            await result.value;
          }
        }
      });
      mockGroupedExecutorApis([behindTarget()]);
      server.use(http.post('/api/executors/:id/update', () => HttpResponse.json({
        success: false, code: '10001', message: 'An update is already in progress. Wait for the result.', data: null, traceId: null,
      })));
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      await user.click(await screen.findByRole('button', { name: /^Update$/ }));
      expect(await screen.findByText('An update is already in progress. Wait for the result.')).toBeInTheDocument();
    });

    it('blocks the upgrade for an operator whose role marks executors read-only', async () => {
      const user = userEvent.setup();
      useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
      useAuthStore.getState().setReadOnlyDomains(['EXECUTOR']);
      mockGroupedExecutorApis([behindTarget()]);
      let posted = false;
      serveUpdateOne(() => { posted = true; });
      renderPage();
      await expandAgentGroup(user, 'Alpha (Unassigned)');

      await user.click(await screen.findByRole('button', { name: /^Update$/ }));
      expect(await screen.findByText('“Executors” is read-only for your role; cannot Update Executor.')).toBeInTheDocument();
      expect(posted).toBe(false);
    });

    it('disables the batch upgrade when nothing in scope is behind the target', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget({ upgradeAvailable: false, version: '0.2.160' })]);
      renderPage();
      // Without waiting for loading to complete, the empty list itself disables the button, so a passing assertion would prove nothing
      await waitExecutorsLoaded();

      const batch = await screen.findByRole('button', { name: /Update all/ });
      expect(batch).toBeDisabled();
      await user.hover(batch.parentElement!);
      expect(await screen.findByText('No Executors in the current selection can be updated.')).toBeInTheDocument();
    });

    it('states the blast radius before the batch upgrade is sent', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([
        behindTarget({ id: 10, name: 'runner-01' }),
        behindTarget({ id: 11, name: 'runner-02', upgradeAvailable: false, version: '0.2.160' }),
      ]);
      server.use(http.get('/api/platform/runtime-auto-update', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { executorAutoUpdateEnabled: true, targetVersion: '0.2.160' },
      })));
      renderPage();
      await waitExecutorsLoaded();

      const batch = await screen.findByRole('button', { name: /Update all/ });
      expect(batch).toBeEnabled();
      await user.click(batch);

      const dialog = await findModalByTitle('Update all');
      expect(within(dialog).getByText('Target version 0.2.160. 1 Executors in the current selection can be updated.')).toBeInTheDocument();
      // Automatic updates are enabled, so skipped machines retry on their own; no extra reminder is needed
      expect(within(dialog).queryByText(/Automatic updates are disabled/)).not.toBeInTheDocument();
    });

    it('warns that skipped executors will not retry while auto update is off', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget()]);
      renderPage();
      await waitExecutorsLoaded();

      await user.click(await screen.findByRole('button', { name: /Update all/ }));
      const dialog = await findModalByTitle('Update all');
      // The global fallback returns executorAutoUpdateEnabled:false
      expect(within(dialog).getByText(/Automatic updates are disabled/)).toBeInTheDocument();
    });

    it('lists every skipped executor after the batch upgrade is sent', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([behindTarget({ id: 10 }), behindTarget({ id: 11, name: 'runner-02' })]);
      let search = 'unset';
      server.use(http.post('/api/executors/update-all', ({ request }) => {
        search = new URL(request.url).search;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            targetVersion: '0.2.160', total: 3, scheduled: 1, alreadyUpToDate: 1,
            skipped: [{ executorId: 12, executorName: 'busy-runner', reason: 'An update is already in progress.' }],
          },
        });
      }));
      renderPage();
      await waitExecutorsLoaded();

      await user.click(await screen.findByRole('button', { name: /Update all/ }));
      const confirm = await findModalByTitle('Update all');
      await user.click(within(confirm).getByRole('button', { name: 'Send update commands' }));

      const result = await findModalByTitle('Bulk update commands sent');
      expect(within(result).getByText('Target version 0.2.160; Commands sent to 1 Executors; 1 Executors already up to date; 1 Executors skipped')).toBeInTheDocument();
      expect(within(result).getByText('busy-runner')).toBeInTheDocument();
      expect(within(result).getByText('· An update is already in progress.')).toBeInTheDocument();
      // With no squad filter, an empty squadIds parameter must not be sent
      expect(search).toBe('');
    });

    it('scopes the batch upgrade to the selected squads', async () => {
      const user = userEvent.setup();
      const seen: string[] = [];
      mockSquadFilterApis([
        behindTarget({ id: 10, name: 'a-runner', squadIds: [7], squadNames: ['Squad A'] }),
        behindTarget({ id: 11, name: 'b-runner', squadIds: [8], squadNames: ['Squad B'] }),
      ], [mockAgent(1, 'Alpha')], seen);
      let search = 'unset';
      server.use(http.post('/api/executors/update-all', ({ request }) => {
        search = new URL(request.url).search;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { targetVersion: '0.2.160', total: 1, scheduled: 1, alreadyUpToDate: 0, skipped: [] },
        });
      }));
      renderPage();

      await user.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
      await user.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));
      await waitFor(() => expect(seen.some((query) => query.includes('squadIds=7'))).toBe(true));

      await user.click(await screen.findByRole('button', { name: /Update all/ }));
      const confirm = await findModalByTitle('Update all');
      // The confirm modal counts the filtered visible scope, not the entire tenant
      expect(within(confirm).getByText('Target version 0.2.160. 1 Executors in the current selection can be updated.')).toBeInTheDocument();
      await user.click(within(confirm).getByRole('button', { name: 'Send update commands' }));

      // Also comma-joined, otherwise @RequestParam List<Long> receives no value
      await waitFor(() => expect(search).toBe('?squadIds=7'));
      expect(await findModalByTitle('Bulk update commands sent')).toBeInTheDocument();
    });

    it('reports a batch failure without opening the result modal', async () => {
      const user = userEvent.setup();
      const errors = vi.spyOn(message, 'error');
      pendingNotifications.add(async () => {
        for (const result of errors.mock.results) {
          if (result.type === 'return') {
            result.value();
            await result.value;
          }
        }
      });
      mockGroupedExecutorApis([behindTarget()]);
      server.use(http.post('/api/executors/update-all', () => HttpResponse.json({
        success: false, code: '10001', message: 'Target version not configured', data: null, traceId: null,
      })));
      renderPage();
      await waitExecutorsLoaded();

      await user.click(await screen.findByRole('button', { name: /Update all/ }));
      const confirm = await findModalByTitle('Update all');
      await user.click(within(confirm).getByRole('button', { name: 'Send update commands' }));

      expect(await screen.findByText('Target version not configured')).toBeInTheDocument();
      expect(screen.queryByText('Bulk update commands sent', { selector: '.ant-modal-title' })).not.toBeInTheDocument();
    });

    it('shows the platform auto update switch as read-only state', async () => {
      const user = userEvent.setup();
      mockGroupedExecutorApis([]);
      server.use(http.get('/api/platform/runtime-auto-update', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { executorAutoUpdateEnabled: true, targetVersion: '0.2.160' },
      })));
      renderPage();

      // The switch is a deployment config in the server's application.yml; the panel only shows the state, and no switch control should appear on the page
      expect(await screen.findByText('Enabled')).toBeInTheDocument();
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();
      await user.hover(screen.getByText('Automatic updates'));
      expect(await screen.findByText(/Configure this setting in the server application.yml/)).toBeInTheDocument();
    });

    it('shows the platform auto update switch as off when the deployment switch is off', async () => {
      mockGroupedExecutorApis([]);
      server.use(http.get('/api/platform/runtime-auto-update', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { executorAutoUpdateEnabled: false, targetVersion: '0.2.160' },
      })));
      renderPage();

      expect(await screen.findByText('Disabled')).toBeInTheDocument();
    });

    it('falls back to the server default Enabled when the switch cannot be read', async () => {
      mockGroupedExecutorApis([]);
      server.use(http.get('/api/platform/runtime-auto-update', () => HttpResponse.json({
        success: false, code: '500', message: 'boom', data: null, traceId: null,
      }, { status: 500 })));
      renderPage();

      // Showing "Disabled" when the read fails would make the operator think someone turned off automatic updates, while the server is still dispatching them
      expect(await screen.findByText('Enabled')).toBeInTheDocument();
      expect(screen.queryByText('Disabled')).not.toBeInTheDocument();
    });
  });

});


describe('routed squad grouping localization', () => {
  afterEach(cleanupExecutorListPage);

  it('refreshes group fallbacks and preserves authored labels without rebuilding group identity', async () => {
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    localStorage.removeItem('autowonder.executors.view');
    server.use(
      http.get('/api/squads', () => HttpResponse.json({ success: true, data: [{ id: 7, name: '<b>Custom squad</b>', memberAgentIds: [] }] })),
      http.get('/api/executors', () => HttpResponse.json({ success: true, data: [{ id: 1, agentId: 1, agentName: '<b>Custom resource</b>', name: '<b>Custom resource</b>', status: 'ONLINE', squadIds: [], squadNames: [] }, { id: 2, agentId: 1, name: 'Known', status: 'ONLINE', squadIds: [7], squadNames: ['<b>Custom squad</b>'] }, { id: 3, agentId: 1, name: 'Missing', status: 'ONLINE', squadIds: [42] }] })),
    );
    const router = createMemoryRouter([{ path: '/', element: <ExecutorListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    ownedQueryClients.add(client);
    const { container } = render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    const page = within(container);
    await page.findByRole('combobox', { name: 'Filter by squad' });
    await userEvent.click(page.getByText('Group by Squad'));
    await page.findAllByText('Ungrouped');
    // Groups are expanded by default; the inline "Ungrouped" tag also matches the text, so take only the group header text here and do not click it again (that would collapse the group)
    const groupHeader = page.getAllByText('Ungrouped')[0];
    const rawExecutor = await page.findByRole('button', { name: '<b>Custom resource</b>' });
    await act(async () => { await i18n.changeLanguage('en-US'); });
    await page.findAllByText('Ungrouped');
    expect(page.getAllByText('Ungrouped')[0]).toBe(groupHeader);
    expect(page.getByRole('button', { name: '<b>Custom resource</b>' })).toBe(rawExecutor);
    expect(page.getAllByText('Squad #42').length).toBeGreaterThan(0);
    expect(page.getAllByText('<b>Custom squad</b>').length).toBeGreaterThan(0);

    expect(page.getByRole('combobox', { name: 'Filter by squad' })).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });
});


function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
}

describe('executor agent direct link', () => {
  afterEach(cleanupExecutorListPage);

  const okJson = (data: unknown) => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
  const agentRow = (id: number, name: string) => ({
    id, name, avatarUrl: null, status: 'ONLINE', onlineVersionId: null,
    editingVersionId: null, latestVersionNo: 1, version: 1, gmtCreate: '2026-07-01', squadNames: null,
  });
  const executorRow = (id: number, agentIdValue: number, agentName: string | null, status = 'ONLINE') => ({
    id, agentId: agentIdValue, agentName, name: `runner-${id}`, clientKind: 'QODER_CLI', status,
    restartPolicySupported: true, lastConnectIp: null, lastHeartbeat: null, gmtCreate: '2026-08-24T10:00:00Z',
  });

  beforeEach(() => {
    localStorage.setItem('aw-auth', JSON.stringify({
      state: {
        accessToken: null, refreshToken: null, user: null,
        currentWorkspace: { id: 1, name: 'O', description: '' }, accessLevel: 'ADMIN',
      },
      version: 2,
    }));
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    localStorage.setItem('autowonder.executors.view', 'agent');
    resetExecutorLaunchConfigStore();
  });

  function renderAt(entry: string) {
    const router = createMemoryRouter(
      [{ path: '/executors', element: <><LocationProbe /><ExecutorListPage /></> }],
      { initialEntries: [entry] },
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    ownedQueryClients.add(queryClient);
    return {
      router,
      queryClient,
      ...render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>),
    };
  }

  it('scopes the request to the linked agent and expands its group on entry', async () => {
    const scopedPaths: string[] = [];
    server.use(
      http.get('/api/agents', () => okJson([agentRow(1, 'Alpha')])),
      http.get('/api/agents/:id/executors', ({ params, request }) => {
        scopedPaths.push(new URL(request.url).pathname);
        expect(params.id).toBe('1');
        return okJson([executorRow(100, 1, 'Alpha'), executorRow(101, 1, 'Alpha', 'OFFLINE')]);
      }),
    );

    renderAt('/executors?agentId=1&view=agent');

    const header = await screen.findByRole('button', { name: /Alpha \(Unassigned\)/ });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'runner-100' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'runner-101' })).toBeInTheDocument();
    expect(scopedPaths).toEqual(['/api/agents/1/executors']);
    expect(screen.getByTestId('location')).toHaveTextContent('/executors?agentId=1&view=agent');
  });

  it('clears the agent filter back to the full list and drops the URL params', async () => {
    const requestedPaths: string[] = [];
    server.use(
      http.get('/api/agents', () => okJson([agentRow(1, 'Alpha')])),
      http.get('/api/agents/:id/executors', ({ request }) => {
        requestedPaths.push(new URL(request.url).pathname);
        return okJson([executorRow(100, 1, 'Alpha')]);
      }),
      http.get('/api/executors', ({ request }) => {
        requestedPaths.push(new URL(request.url).pathname);
        return okJson([executorRow(200, 2, 'Beta')]);
      }),
    );

    renderAt('/executors?agentId=1&view=agent');
    expect(await screen.findByRole('button', { name: 'runner-100' })).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/executors?agentId=1&view=agent');

    const agentSelect = screen.getByTitle('Alpha').closest('.ant-select') as HTMLElement;
    const clear = agentSelect.querySelector('.ant-select-clear');
    expect(clear).not.toBeNull();
    fireEvent.mouseDown(clear as Element);
    fireEvent.click(clear as Element);

    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('agentId'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('view=agent');
    // After clearing, it must return to the full list (Group by Agent is collapsed by default; assert via the group header); the old direct-navigation parameter must not take effect again.
    expect(await screen.findByText(/Beta \(Unassigned\)/)).toBeInTheDocument();
    await waitFor(() => expect(requestedPaths).toContain('/api/executors'));
  });

  it('clears invalid direct-link params and falls back to the full executor list', async () => {
    const user = userEvent.setup();
    const requestedPaths: string[] = [];
    let scoped = 0;
    server.use(
      http.get('/api/agents', () => okJson([])),
      http.get('/api/agents/:id/executors', () => { scoped += 1; return okJson([]); }),
      http.get('/api/executors', ({ request }) => {
        requestedPaths.push(new URL(request.url).pathname);
        return okJson([executorRow(200, 2, 'Beta')]);
      }),
    );

    renderAt('/executors?agentId=abc&view=agent');
    expect(await screen.findByText('The agent parameter in this link is invalid. All executors are shown instead.')).toBeInTheDocument();
    expect(await screen.findByText(/Beta \(Unassigned\)/)).toBeInTheDocument();
    expect(scoped).toBe(0);

    await user.click(screen.getByRole('button', { name: 'Clear invalid parameter' }));

    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('agentId'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('view=agent');
    await waitFor(() => expect(screen.queryByText('The agent parameter in this link is invalid. All executors are shown instead.')).not.toBeInTheDocument());
    expect(scoped).toBe(0);
    expect(requestedPaths).toContain('/api/executors');
    expect(screen.getByText(/Beta \(Unassigned\)/)).toBeInTheDocument();
  });

  it('does not request an invalid agent id and offers a recoverable fallback', async () => {
    let scoped = 0;
    server.use(
      http.get('/api/agents', () => okJson([])),
      http.get('/api/agents/:id/executors', () => { scoped += 1; return okJson([]); }),
      http.get('/api/executors', () => okJson([])),
    );

    renderAt('/executors?agentId=abc&view=agent');

    expect(await screen.findByText('The agent parameter in this link is invalid. All executors are shown instead.')).toBeInTheDocument();
    expect(scoped).toBe(0);
  });

  it('shows a scoped empty state instead of silently listing every agent', async () => {
    server.use(
      http.get('/api/agents', () => okJson([agentRow(1, 'Alpha')])),
      http.get('/api/agents/:id/executors', () => okJson([])),
    );

    renderAt('/executors?agentId=1&view=agent');

    expect(await screen.findByText('This agent has no executors')).toBeInTheDocument();
  });

  it('syncs a manually selected agent into the URL', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => okJson([agentRow(1, 'Alpha')])),
      http.get('/api/agents/:id/executors', () => okJson([])),
      http.get('/api/executors', () => okJson([])),
    );

    renderAt('/executors');
    const agentSelect = (await screen.findByText('Select Agent')).closest('.ant-select') as HTMLElement;
    await user.click(within(agentSelect).getByRole('combobox'));
    await user.click(await screen.findByText('Alpha', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('agentId=1'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('view=agent');
  });

  it('keeps a manually collapsed group collapsed across refetches', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/agents', () => okJson([agentRow(1, 'Alpha')])),
      http.get('/api/agents/:id/executors', () => okJson([executorRow(100, 1, 'Alpha')])),
    );

    const { queryClient } = renderAt('/executors?agentId=1&view=agent');
    const header = await screen.findByRole('button', { name: /Alpha \(Unassigned\)/ });
    expect(header).toHaveAttribute('aria-expanded', 'true');
    await user.click(header);
    expect(screen.getByRole('button', { name: /Alpha \(Unassigned\)/ })).toHaveAttribute('aria-expanded', 'false');

    await act(async () => { await queryClient.refetchQueries({ queryKey: ['executors'] }); });

    expect(screen.getByRole('button', { name: /Alpha \(Unassigned\)/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('resolves a target beyond the first 100 agents by id', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => agentRow(index + 1, `Agent ${index + 1}`));
    server.use(
      http.get('/api/agents', () => okJson(firstPage)),
      http.get('/api/agents/777', () => okJson(agentRow(777, 'Edge agent'))),
      http.get('/api/agents/777/executors', () => okJson([executorRow(900, 777, null)])),
    );

    renderAt('/executors?agentId=777&view=agent');

    expect(await screen.findByRole('button', { name: /Edge agent \(Unassigned\)/ })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'runner-900' })).toBeInTheDocument();
    expect(screen.getAllByText('Edge agent').length).toBeGreaterThan(0);
  });
  it('offers a retry when the scoped executor list fails to load', async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get('/api/agents', () => okJson([agentRow(1, 'Alpha')])),
      http.get('/api/agents/:id/executors', () => (fail
        ? HttpResponse.json({ success: false, code: '500', message: 'boom' }, { status: 500 })
        : okJson([executorRow(100, 1, 'Alpha')]))),
    );

    renderAt('/executors?agentId=1&view=agent');
    expect(await screen.findByText('Could not load executors')).toBeInTheDocument();

    fail = false;
    await user.click(screen.getByRole('button', { name: /Retry/ }));

    expect(await screen.findByRole('button', { name: 'runner-100' })).toBeInTheDocument();
  });

  it('warns when the linked agent cannot be resolved', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => agentRow(index + 1, `Agent ${index + 1}`));
    server.use(
      http.get('/api/agents', () => okJson(firstPage)),
      http.get('/api/agents/888', () =>
        HttpResponse.json({ success: false, code: '14001', message: 'not found' }, { status: 404 })),
      http.get('/api/agents/888/executors', () => okJson([])),
    );

    renderAt('/executors?agentId=888&view=agent');

    expect(await screen.findByText('The target agent does not exist or you cannot access it; other agents are not shown.')).toBeInTheDocument();
  });
});
