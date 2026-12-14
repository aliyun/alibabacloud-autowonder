import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { createAppRoutes } from '@/app/router';
import { EnvironmentVariablesPage } from './EnvironmentVariablesPage';

const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', message: '', data });
const variables = [
  { id: 11, name: 'API_TOKEN', value: '**', description: 'Deployment token', gmtCreate: '2026-09-16T10:00:00Z', gmtModified: '2026-09-17T10:00:00Z', version: 0, onlineMountCount: 0, draftMountCount: 0 },
  { id: 12, name: 'EMPTY_SECRET', value: '**', description: null, gmtCreate: '2026-09-16T10:00:00Z', gmtModified: '2026-09-17T11:00:00Z', version: 1, onlineMountCount: 0, draftMountCount: 0 },
];

function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })) {
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/settings/environment-variables']}>
          <Routes>
            <Route path="/settings/environment-variables" element={<EnvironmentVariablesPage />} />
            <Route path="/agents" element={<div>agents-route</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

function expectNoSecretCache(client: QueryClient, secret: string) {
  expect(client.getMutationCache().getAll()).toHaveLength(0);
  const queryData = client.getQueryCache().findAll().map((query) => query.state.data);
  expect(JSON.stringify(queryData)).not.toContain(secret);
}

describe('EnvironmentVariablesPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'project', description: '' }, 'ADMIN');
    server.use(http.get('/api/environment-variables', () => ok(variables)));
  });

  afterEach(() => {
    message.destroy();
  });

  it('registers the settings route', () => {
    const paths = createAppRoutes().flatMap((route) => [route.path, ...(route.children ?? []).map((child) => child.path)]);
    expect(paths).toContain('/settings/environment-variables');
  });

  it('shows a loading state and a friendly empty state', async () => {
    let release: (() => void) | undefined;
    server.use(http.get('/api/environment-variables', async () => {
      await new Promise<void>((resolve) => { release = resolve; });
      return ok([]);
    }));

    const view = renderPage();
    expect(view.container.querySelector('.ant-spin-spinning')).toBeInTheDocument();
    await waitFor(() => expect(release).toBeTypeOf('function'));
    act(() => release?.());
    expect(await screen.findByText('No environment variables')).toBeInTheDocument();
  });

  it('masks every value and never requests plaintext', async () => {
    const valueEndpoint = vi.fn(() => ok({ value: 'must-not-fetch' }));
    server.use(http.get('/api/environment-variables/:id/value', valueEndpoint));

    renderPage();
    const tokenRow = await screen.findByRole('row', { name: /API_TOKEN/ });
    const emptyRow = screen.getByRole('row', { name: /EMPTY_SECRET/ });
    expect(within(tokenRow).getByText('**')).toBeInTheDocument();
    expect(within(emptyRow).getByText('**')).toBeInTheDocument();
    expect(within(tokenRow).queryByRole('button', { name: /API_TOKEN value/ })).not.toBeInTheDocument();
    expect(within(emptyRow).queryByRole('button', { name: /EMPTY_SECRET value/ })).not.toBeInTheDocument();
    expect(valueEndpoint).not.toHaveBeenCalled();
  });

  it('allows an admin to create a variable with an explicitly present empty value', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(http.post('/api/environment-variables', async ({ request }) => {
      body = await request.json() as Record<string, unknown>;
      return ok({ ...variables[0], id: 13, name: body.name, description: body.description });
    }));
    const { client } = renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.type(screen.getByLabelText('Name'), 'NEW_KEY');
    expect(screen.getByLabelText('Value')).toHaveValue('');
    await userEvent.type(screen.getByLabelText('Description'), 'New secret');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(body).toEqual({ name: 'NEW_KEY', value: '', description: 'New secret' }));
    expect(await screen.findByText('Environment variable created')).toBeInTheDocument();
    expect(screen.queryByText('Go to Agents to mount')).not.toBeInTheDocument();
    expectNoSecretCache(client, 'new-secret');
  });

  it('edits metadata without fetching plaintext and sends updateValue false', async () => {
    const valueEndpoint = vi.fn(() => ok({ value: 'must-not-fetch' }));
    let body: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/environment-variables/:id/value', valueEndpoint),
      http.put('/api/environment-variables/11', async ({ request }) => {
        body = await request.json() as Record<string, unknown>;
        return ok(variables[0]);
      }),
    );
    renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
    expect(screen.getByLabelText('Name')).toHaveValue('API_TOKEN');
    expect(screen.getByLabelText('Description')).toHaveValue('Deployment token');
    expect(screen.queryByLabelText('New value')).not.toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Description'));
    await userEvent.type(screen.getByLabelText('Description'), 'Description only');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ name: 'API_TOKEN', description: 'Description only', updateValue: false }));
    expect(valueEndpoint).not.toHaveBeenCalled();
  });

  it('sends updateValue true with the replacement only after explicit selection', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(http.put('/api/environment-variables/11', async ({ request }) => {
      body = await request.json() as Record<string, unknown>;
      return ok(variables[0]);
    }));
    const { client } = renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Replace current value' }));
    expect(await screen.findByLabelText('New value')).toHaveValue('');
    await userEvent.type(screen.getByLabelText('New value'), 'replacement');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(body).toEqual({ name: 'API_TOKEN', description: 'Deployment token', updateValue: true, value: 'replacement' }));
    expectNoSecretCache(client, 'replacement');
  });

  it('keeps create errors inside the dialog without caching the submitted value', async () => {
    server.use(http.post('/api/environment-variables', () => HttpResponse.json({
      success: false,
      code: '33003',
      message: 'This name is reserved by the platform',
      data: null,
    })));
    const { client } = renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.type(await screen.findByLabelText('Name'), 'AUTOWONDER_TOKEN');
    await userEvent.type(await screen.findByLabelText('Value'), 'create-sensitive-input');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    const dialog = await screen.findByRole('dialog', { name: 'Add environment variable' });
    expect(await within(dialog).findByText('This name is reserved by the platform')).toBeInTheDocument();
    expect(screen.getByLabelText('Value')).toHaveValue('create-sensitive-input');
    expectNoSecretCache(client, 'create-sensitive-input');
  }, 15_000);

  it('keeps update errors inside the dialog without caching the replacement value', async () => {
    server.use(http.put('/api/environment-variables/11', () => HttpResponse.json({
      success: false,
      code: '33006',
      message: 'Environment variable has changed. Try again',
      data: null,
    })));
    const { client } = renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Replace current value' }));
    await userEvent.type(screen.getByLabelText('New value'), 'replacement-sensitive-input');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit environment variable' });
    expect(await within(dialog).findByText('Environment variable has changed. Try again')).toBeInTheDocument();
    expect(screen.getByLabelText('New value')).toHaveValue('replacement-sensitive-input');
    expectNoSecretCache(client, 'replacement-sensitive-input');
  });

  it.each(['READ_WRITE', 'READ_ONLY'] as const)('keeps %s members read-only without exposing values', async (level) => {
    useAuthStore.getState().setAccessLevel(level);
    const valueEndpoint = vi.fn(() => ok({ value: 'must-not-load' }));
    server.use(http.get('/api/environment-variables/11/value', valueEndpoint));
    renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    expect(screen.queryByRole('button', { name: 'Add environment variable' })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Edit API_TOKEN' })).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Delete API_TOKEN' })).not.toBeInTheDocument();
    expect(within(row).getByText('**')).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /API_TOKEN value/ })).not.toBeInTheDocument();
    expect(valueEndpoint).not.toHaveBeenCalled();
  });

  it('confirms deletion and surfaces the backend reference detail', async () => {
    server.use(http.delete('/api/environment-variables/11', () => HttpResponse.json({
      success: false,
      code: '33005',
      message: 'The environment variable is still referenced by Agents and cannot be deleted: Release assistant (#9) online version v3. Unmount it first.',
      data: null,
    })));
    renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' }));
    expect(screen.getByText('Delete environment variable API_TOKEN?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    expect(await screen.findByText(/Release assistant \(#9\) online version v3/)).toBeInTheDocument();
  });

  it.each(['create', 'edit'] as const)('closes and clears an open %s form when the workspace changes', async (mode) => {
    const create = vi.fn(() => ok(variables[0]));
    const update = vi.fn(() => ok(variables[0]));
    server.use(
      http.post('/api/environment-variables', create),
      http.put('/api/environment-variables/11', update),
    );
    renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    if (mode === 'create') {
      await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
      await userEvent.type(screen.getByLabelText('Name'), 'WORKSPACE_A_KEY');
      await userEvent.type(screen.getByLabelText('Value'), 'workspace-a-secret');
    } else {
      await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Replace current value' }));
      await userEvent.type(screen.getByLabelText('New value'), 'workspace-a-secret');
    }
    const staleSubmit = screen.getByRole('button', { name: mode === 'create' ? 'Create' : 'Save' });

    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'other', description: '' }, 'ADMIN'));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByDisplayValue('workspace-a-secret')).not.toBeInTheDocument();
    staleSubmit.click();
    await waitFor(() => {
      expect(create).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    expect(screen.getByLabelText('Value')).toHaveValue('');
  });

  it.each(['READ_WRITE', 'READ_ONLY'] as const)('closes a sensitive form and blocks stale submission after access changes to %s', async (level) => {
    const update = vi.fn(() => ok(variables[0]));
    server.use(http.put('/api/environment-variables/11', update));
    renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Replace current value' }));
    await userEvent.type(screen.getByLabelText('New value'), 'admin-only-secret');
    const staleSave = screen.getByRole('button', { name: 'Save' });

    act(() => useAuthStore.getState().setAccessLevel(level));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByDisplayValue('admin-only-secret')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add environment variable' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit API_TOKEN/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete API_TOKEN/ })).not.toBeInTheDocument();
    staleSave.click();
    await waitFor(() => expect(update).not.toHaveBeenCalled());
  });

  it('does not let late create success close or reset a form opened in the new workspace', async () => {
    let finish: ((response: Response) => void) | undefined;
    server.use(http.post('/api/environment-variables', async () =>
      new Promise<Response>((resolve) => { finish = resolve; })));
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.type(screen.getByLabelText('Name'), 'WORKSPACE_A_KEY');
    await userEvent.type(screen.getByLabelText('Value'), 'workspace-a-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));

    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'other', description: '' }, 'ADMIN'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.type(screen.getByLabelText('Name'), 'WORKSPACE_B_KEY');
    await userEvent.type(screen.getByLabelText('Value'), 'workspace-b-secret');
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    finish?.(ok(variables[0]));

    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add environment variable' })).toBeInTheDocument());
    expect(screen.getByLabelText('Name')).toHaveValue('WORKSPACE_B_KEY');
    expect(screen.getByLabelText('Value')).toHaveValue('workspace-b-secret');
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    expect(screen.queryByText('Environment variable created')).not.toBeInTheDocument();
  });

  it('does not let a late edit failure affect a form opened after an access boundary', async () => {
    let finish: ((response: Response) => void) | undefined;
    server.use(http.put('/api/environment-variables/11', async () =>
      new Promise<Response>((resolve) => { finish = resolve; })));
    renderPage();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Replace current value' }));
    await userEvent.type(screen.getByLabelText('New value'), 'old-admin-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));

    act(() => useAuthStore.getState().setAccessLevel('READ_WRITE'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    act(() => useAuthStore.getState().setAccessLevel('ADMIN'));
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    // The closing edit modal stays in the DOM during its animation; type and assert only inside the new modal.
    const createDialog = await screen.findByRole('dialog', { name: 'Add environment variable' });
    await userEvent.type(within(createDialog).getByLabelText('Name'), 'NEW_ADMIN_KEY');
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    finish?.(HttpResponse.json({ success: false, code: '33006', message: 'Stale request version conflict', data: null }));

    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add environment variable' })).toBeInTheDocument());
    expect(within(createDialog).getByLabelText('Name')).toHaveValue('NEW_ADMIN_KEY');
    expect(screen.queryByText('Stale request version conflict')).not.toBeInTheDocument();
  }, 15_000);

  it('isolates late delete success from the new workspace state', async () => {
    let finish: ((response: Response) => void) | undefined;
    server.use(http.delete('/api/environment-variables/11', async () =>
      new Promise<Response>((resolve) => { finish = resolve; })));
    renderPage();
    let row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));

    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'other', description: '' }, 'ADMIN'));
    row = await screen.findByRole('row', { name: /API_TOKEN/ });
    expect(within(row).getByText('**')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' }));
    expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeEnabled();
    await act(async () => { finish?.(ok(null)); });

    await waitFor(() => expect(within(row).getByText('**')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeEnabled();
    expect(screen.queryByText('Environment variable deleted')).not.toBeInTheDocument();
  }, 15_000);

  it('isolates late delete failure after an access downgrade', async () => {
    let finish: ((response: Response) => void) | undefined;
    server.use(http.delete('/api/environment-variables/11', async () =>
      new Promise<Response>((resolve) => { finish = resolve; })));
    renderPage();
    let row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    await waitFor(() => expect(finish).toBeTypeOf('function'));

    act(() => useAuthStore.getState().setAccessLevel('READ_ONLY'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete API_TOKEN' })).not.toBeInTheDocument());
    act(() => useAuthStore.getState().setAccessLevel('ADMIN'));
    row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' }));
    expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeEnabled();
    finish?.(HttpResponse.json({ success: false, code: '33005', message: 'The old workspace still has references', data: null }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeEnabled());
    expect(screen.queryByText('The old workspace still has references')).not.toBeInTheDocument();
  }, 15_000);

  it('applies the global Qoder PAT preset with a locked name and guide', async () => {
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));

    expect(screen.getByLabelText('Name')).toHaveValue('QODER_PERSONAL_ACCESS_TOKEN');
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByText('The preset name is fixed and cannot be changed')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue('Qoder API key (PAT) used by executors to authenticate at startup without a browser login on the machine');
    const link = screen.getByRole('link', { name: 'Get a PAT from the Qoder platform' });
    expect(link).toHaveAttribute('href', 'https://qoder.com/account/integrations');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Create or copy a Personal Access Token on the matching Qoder platform;')).toBeInTheDocument();
    expect(screen.getByText('Restart the executor so the new key takes effect.')).toBeInTheDocument();
    expect(screen.getByText('An invalid or expired key makes the executor fail to start and it will not fall back to browser login. Confirm the key works before saving.')).toBeInTheDocument();
  });

  it('applies the Qoder CN preset with its own name and guide link', async () => {
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder CN API key (PAT)' }));

    expect(screen.getByLabelText('Name')).toHaveValue('QODERCN_PERSONAL_ACCESS_TOKEN');
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Get a PAT from the Qoder platform' }))
      .toHaveAttribute('href', 'https://qoder.cn/account/integrations');
  });

  it('switches back to a custom editable name while keeping the typed value', async () => {
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.type(screen.getByLabelText('Value'), 'typed-pat');
    await userEvent.click(screen.getByRole('button', { name: 'Switch back to custom' }));

    expect(screen.getByLabelText('Name')).toBeEnabled();
    expect(screen.getByLabelText('Name')).toHaveValue('QODER_PERSONAL_ACCESS_TOKEN');
    expect(screen.getByLabelText('Value')).toHaveValue('typed-pat');
    expect(screen.queryByText('The preset name is fixed and cannot be changed')).not.toBeInTheDocument();
  });

  it('rejects an empty PAT without sending a request', async () => {
    const create = vi.fn(() => ok(variables[0]));
    server.use(http.post('/api/environment-variables', create));
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Enter the PAT')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects a PAT containing inner whitespace without sending a request', async () => {
    const create = vi.fn(() => ok(variables[0]));
    server.use(http.post('/api/environment-variables', create));
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.type(screen.getByLabelText('Value'), 'abc def');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('The PAT must not contain spaces, line breaks, or tabs')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it('trims surrounding whitespace before creating a PAT variable', async () => {
    let body: Record<string, unknown> | undefined;
    server.use(http.post('/api/environment-variables', async ({ request }) => {
      body = await request.json() as Record<string, unknown>;
      return ok({ ...variables[0], id: 13, name: body.name });
    }));
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.type(screen.getByLabelText('Value'), '  pat-value  ');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(body).toMatchObject({ name: 'QODER_PERSONAL_ACCESS_TOKEN', value: 'pat-value' }));
  });

  it('warns when a case-insensitive duplicate of the preset name already exists', async () => {
    server.use(http.get('/api/environment-variables', () => ok([
      ...variables,
      { id: 13, name: 'qoder_personal_access_token', value: '**', description: 'existing', gmtCreate: '2026-09-16T10:00:00Z', gmtModified: '2026-09-17T10:00:00Z', version: 0, onlineMountCount: 0, draftMountCount: 0 },
    ])));
    renderPage();
    await screen.findByText('qoder_personal_access_token');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));

    expect(await screen.findByText('A variable named QODER_PERSONAL_ACCESS_TOKEN already exists. Edit that variable and replace its value instead')).toBeInTheDocument();
  });

  it('guides PAT creators to mount the variable and navigates to agents', async () => {
    server.use(http.post('/api/environment-variables', () => ok({ ...variables[0], id: 13, name: 'QODER_PERSONAL_ACCESS_TOKEN' })));
    renderPage();
    await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.type(screen.getByLabelText('Value'), 'pat-value');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Environment variable created. Next, mount it on an Agent.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Go to Agents to mount' }));
    expect(await screen.findByText('agents-route')).toBeInTheDocument();
  });

  it('renders the mount status column for every state and shows the standing hint', async () => {
    server.use(http.get('/api/environment-variables', () => ok([
      { ...variables[0], id: 21, name: 'LIVE', onlineMountCount: 2, draftMountCount: 0 },
      { ...variables[0], id: 22, name: 'DRAFT_ONLY', onlineMountCount: 0, draftMountCount: 1 },
      { ...variables[0], id: 23, name: 'NEVER', onlineMountCount: 0, draftMountCount: 0 },
      { ...variables[0], id: 24, name: 'LEGACY', onlineMountCount: undefined, draftMountCount: undefined },
    ])));
    renderPage();

    const live = await screen.findByRole('row', { name: /LIVE/ });
    expect(within(live).getByText('Active · 2 Agents')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /DRAFT_ONLY/ })).getByText('Draft only · inactive')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /NEVER/ })).getByText('Not mounted')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /LEGACY/ })).getByText('—')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Mount status' })).toBeInTheDocument();
    expect(screen.getByText(/Executor startup authentication only reads environment variables mounted on an Agent/)).toBeInTheDocument();
  });
});
