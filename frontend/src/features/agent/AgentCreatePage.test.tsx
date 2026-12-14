import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { AgentCreatePage } from './AgentCreatePage';
import { useAuthStore } from '@/shared/auth/store';

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

function sdlcOption(id: number, name: string, status = 'ENABLED') {
  return { id, name, description: '', workType: null, status, isDefault: 0, entryStepId: null, version: 1, gmtCreate: '2026-07-01', steps: [] };
}

function createdAgent(id: number) {
  return ok({ id, name: 'Beta', avatarUrl: null, status: 'DRAFT', onlineVersionId: null, editingVersionId: 20, latestVersionNo: 1, version: 0, gmtCreate: '2026-07-01' });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/agents/new']}>
        <Routes>
          <Route path="/agents/new" element={<AgentCreatePage />} />
          <Route path="/agents/:id" element={<div>Agent Detail</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AgentCreatePage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
    // No bindable workflows by default; tests override the same handler when they need options.
    server.use(http.get('/api/sdlcs', () => ok([])));
  });

  it('creates an agent and navigates to detail page', async () => {
    const user = userEvent.setup();

    server.use(
      http.post('/api/agents', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        expect(body.name).toBe('Beta');
        expect(body.roleName).toBe('测试工程师');
        expect(body.roleCode).toBe('QA');
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          traceId: null,
          data: {
            id: 2,
            name: 'Beta',
            avatarUrl: null,
            status: 'DRAFT',
            onlineVersionId: null,
            editingVersionId: 20,
            latestVersionNo: 1,
            version: 0,
            gmtCreate: '2026-07-01',
          },
        });
      }),
    );

    renderPage();
    await user.type(screen.getByLabelText('Name'), 'Beta');
    await user.type(screen.getByLabelText('Role name'), '测试工程师');
    await user.clear(screen.getByLabelText('Role code'));
    await user.type(screen.getByLabelText('Role code'), 'QA');
    await user.click(screen.getByRole('button', { name: /Create/ }));

    expect(await screen.findByText('Agent Detail')).toBeInTheDocument();
  });

  it('labels identity fields as SOUL.md and AGENT.md', () => {
    renderPage();

    expect(screen.getByText('SOUL.md')).toBeInTheDocument();
    expect(screen.getByText('AGENT.md')).toBeInTheDocument();
    expect(screen.queryByText('Business background')).not.toBeInTheDocument();
    expect(screen.queryByText('Responsibilities')).not.toBeInTheDocument();
  });

  it('does not create from the direct route for a read-only member', async () => {
    const user = userEvent.setup();
    let createCalls = 0;
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.post('/api/agents', () => {
        createCalls += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: {} });
      }),
    );

    renderPage();
    await user.type(screen.getByLabelText('Name'), 'Beta');
    await user.type(screen.getByLabelText('Role name'), '测试工程师');
    await user.type(screen.getByLabelText('Role code'), 'QA');
    await user.click(screen.getByRole('button', { name: /Create/ }));

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Create an agent requires Read and write access.');
    expect(createCalls).toBe(0);
    expect(screen.getByText('Create agent')).toBeInTheDocument();
  });

  async function fillRequiredFields(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText('Name'), 'Beta');
    await user.type(screen.getByLabelText('Role name'), '测试工程师');
    await user.clear(screen.getByLabelText('Role code'));
    await user.type(screen.getByLabelText('Role code'), 'QA');
  }

  it('binds the selected sdlc workflow to the create request', async () => {
    const user = userEvent.setup();
    let payload: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/sdlcs', () => ok([sdlcOption(7, 'Standard requirement development workflow')])),
      http.post('/api/agents', async ({ request }) => {
        payload = await request.json() as Record<string, unknown>;
        return createdAgent(2);
      }),
    );

    renderPage();
    await fillRequiredFields(user);
    await user.click(screen.getAllByLabelText('SDLC workflow')[0]);
    await user.click(await screen.findByText('Standard requirement development workflow (Enabled)'));
    await user.click(screen.getByRole('button', { name: /Create/ }));

    expect(await screen.findByText('Agent Detail')).toBeInTheDocument();
    expect(payload?.sdlcId).toBe(7);
  });

  it('creates without a binding when no workflow is selected', async () => {
    const user = userEvent.setup();
    let payload: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/sdlcs', () => ok([sdlcOption(7, 'Standard requirement development workflow')])),
      http.post('/api/agents', async ({ request }) => {
        payload = await request.json() as Record<string, unknown>;
        return createdAgent(2);
      }),
    );

    renderPage();
    await fillRequiredFields(user);
    await user.click(screen.getByRole('button', { name: /Create/ }));

    expect(await screen.findByText('Agent Detail')).toBeInTheDocument();
    expect(payload?.sdlcId).toBeNull();
  });

  it('sends an explicit null after clearing the selected workflow', async () => {
    const user = userEvent.setup();
    let payload: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/sdlcs', () => ok([sdlcOption(7, 'Standard requirement development workflow')])),
      http.post('/api/agents', async ({ request }) => {
        payload = await request.json() as Record<string, unknown>;
        return createdAgent(2);
      }),
    );

    renderPage();
    await fillRequiredFields(user);
    const sdlcItem = screen.getAllByLabelText('SDLC workflow')[0].closest('.ant-form-item') as HTMLElement;
    await user.click(screen.getAllByLabelText('SDLC workflow')[0]);
    await user.click(await screen.findByText('Standard requirement development workflow (Enabled)'));

    const clear = sdlcItem.querySelector('.ant-select-clear');
    expect(clear).not.toBeNull();
    fireEvent.mouseDown(clear as Element);
    fireEvent.click(clear as Element);
    await waitFor(() => expect(sdlcItem.querySelector('.ant-select-selection-item')).toBeNull());
    await user.click(screen.getByRole('button', { name: /Create/ }));

    expect(await screen.findByText('Agent Detail')).toBeInTheDocument();
    expect(payload?.sdlcId).toBeNull();
  });

  it('keeps creating possible when the workflow list fails and retries the load', async () => {
    const user = userEvent.setup();
    let calls = 0;
    let payload: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/sdlcs', () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json({ success: false, code: '500', message: 'boom' }, { status: 500 })
          : ok([sdlcOption(9, 'Workflow after retry')]);
      }),
      http.post('/api/agents', async ({ request }) => {
        payload = await request.json() as Record<string, unknown>;
        return createdAgent(2);
      }),
    );

    renderPage();
    expect(await screen.findByText('Could not load SDLC workflows. Retry, or create the agent without one.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Retry/ }));
    await user.click(screen.getAllByLabelText('SDLC workflow')[0]);
    expect(await screen.findByText('Workflow after retry (Enabled)')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await fillRequiredFields(user);
    await user.click(screen.getByRole('button', { name: /Create/ }));

    expect(await screen.findByText('Agent Detail')).toBeInTheDocument();
    expect(payload?.sdlcId).toBeNull();
  });

  it('submits once while the create request is pending', async () => {
    const user = userEvent.setup();
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    server.use(
      http.post('/api/agents', async () => {
        calls += 1;
        await pending;
        return createdAgent(2);
      }),
    );

    renderPage();
    await fillRequiredFields(user);
    const createButton = screen.getByRole('button', { name: /Create/ });
    await user.click(createButton);
    await waitFor(() => expect(calls).toBe(1));
    await user.click(createButton);
    expect(calls).toBe(1);

    release();
    expect(await screen.findByText('Agent Detail')).toBeInTheDocument();
  });

  it('offers workflows past the first page of the list endpoint', async () => {
    const user = userEvent.setup();
    const firstPage = Array.from({ length: 100 }, (_, index) => sdlcOption(index + 1, `Workflow ${index + 1}`));
    server.use(
      http.get('/api/sdlcs', ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1');
        return ok(page === 1 ? firstPage : [sdlcOption(101, 'Second-page workflow')]);
      }),
    );

    renderPage();
    await user.click(screen.getAllByLabelText('SDLC workflow')[0]);
    await user.type(screen.getAllByLabelText('SDLC workflow')[0], 'Second-page workflow');
    expect(await screen.findByText('Second-page workflow (Enabled)')).toBeInTheDocument();
  });

  it('reloads workflow options when the workspace changes', async () => {
    let workspaceRequests = 0;
    server.use(
      http.get('/api/sdlcs', () => {
        workspaceRequests += 1;
        return ok([sdlcOption(workspaceRequests, `Workflow-${workspaceRequests}`)]);
      }),
    );

    renderPage();
    await userEvent.click(screen.getAllByLabelText('SDLC workflow')[0]);
    expect(await screen.findByText('Workflow-1 (Enabled)')).toBeInTheDocument();

    await act(async () => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'W2', description: '' }, 'READ_WRITE');
    });

    expect(await screen.findByText('Workflow-2 (Enabled)')).toBeInTheDocument();
    expect(screen.queryByText('Workflow-1 (Enabled)')).not.toBeInTheDocument();
  });
});
