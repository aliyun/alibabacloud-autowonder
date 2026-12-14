import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import { AgentEditPage } from './AgentEditPage';
import { useAuthStore } from '@/shared/auth/store';

function renderPage(id = '1') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/agents/${id}/edit`]}>
        <Routes>
          <Route path="/agents/:id/edit" element={<AgentEditPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const agentData = {
  id: 1, name: 'Alpha', avatarUrl: null, status: 'DRAFT',
  onlineVersionId: null, editingVersionId: 10, latestVersionNo: 1,
  version: 1, gmtCreate: '2026-07-01',
};

const versionData = {
  id: 10, agentId: 1, versionNo: 1, status: 'DRAFT',
  roleName: '前端开发', roleCode: 'FE_DEV',
  businessBackground: 'Responsible for frontend business', responsibilities: 'Write React code',
  sdlcId: null, identityJson: null, reviewerId: null,
  reviewComment: null, reviewedAt: null, version: 1, gmtCreate: '2026-07-01',
};

const ok = (data: unknown) =>
  HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });

const okPage = (list: unknown[]) =>
  HttpResponse.json({
    success: true, code: '0', message: '', traceId: null,
    data: { list, total: list.length, pageNum: 1, pageSize: 100 },
  });

function mockMemoryApis() {
  server.use(
    http.get('/api/agents/1', () => ok(agentData)),
    http.get('/api/agents/1/versions/1', () => ok(versionData)),
    http.get('/api/repos', () => okPage([])),
    http.get('/api/skills', () => okPage([])),
    http.get('/api/sdlcs', () => okPage([])),
  );
}

describe('AgentEditPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    mockMemoryApis();
    server.use(
      http.get('/api/environment-variables', () => ok([])),
    );
  });

  it('renders config form with version data', async () => {
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
    );

    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();
    expect(await screen.findByDisplayValue('前端开发')).toBeInTheDocument();
    expect(screen.getByDisplayValue('FE_DEV')).toBeInTheDocument();
  });

  it('renders save and submit buttons', async () => {
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
    );

    renderPage();
    expect(await screen.findByRole('button', { name: /Save draft/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeInTheDocument();
  });

  it('renders relation sections', async () => {
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
    );

    renderPage();
    expect(await screen.findByText('Repository permissions')).toBeInTheDocument();
    expect(screen.getByText('Capability configuration')).toBeInTheDocument();
    expect(screen.getByText('Platform MCP is built in')).toBeInTheDocument();
    expect(screen.queryByText('Memory import')).not.toBeInTheDocument();
  });

  it('prefills repo and skill relations without version-bound memory relations', async () => {
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          ...versionData,
          repoPerms: [{ repoId: 11, permLevel: 'WRITE' }, { repoId: 11, permLevel: 'WRITE' }],
          skills: [{ skillId: 22 }, { skillId: 22 }],
          memoryRefs: [{ memoryId: 33, source: 'ORG' }, { memoryId: 33, source: 'ORG' }],
        },
      })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: 11, name: 'web-repo' }], total: 1, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: 22, name: 'Code Review', code: 'CR' }], total: 1, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: 33, contentMd: 'React rules' }], total: 1, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
    );

    renderPage();
    expect(await screen.findByText('web-repo')).toBeInTheDocument();
    expect(screen.getAllByText('web-repo')).toHaveLength(1);
    expect(screen.getByText('Read and write')).toBeInTheDocument();
    expect(screen.getByText('Code Review')).toBeInTheDocument();
    expect(screen.getAllByText('Code Review')).toHaveLength(1);
    expect(screen.queryByText('React rules')).not.toBeInTheDocument();
  });

  it('prefers the server-resolved capability name over the locally listed skills', async () => {
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { ...versionData, skills: [{ skillId: 77, skillName: 'Server-resolved capability name' }] },
      })),
      http.get('/api/repos', () => okPage([])),
      // The local capability list only fetches the first page; bound capabilities beyond that range will not appear here
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();

    expect(await screen.findByText('Server-resolved capability name')).toBeInTheDocument();
    expect(screen.queryByText('#77')).not.toBeInTheDocument();
  });

  it('falls back to the capability id when neither the server nor the local list has a name', async () => {
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { ...versionData, skills: [{ skillId: 77 }] },
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();

    expect(await screen.findByText('#77')).toBeInTheDocument();
  });

  it('uses multi-select controls for repositories and capabilities only', async () => {
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: '11', name: 'web-repo' }], total: 1 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: 22, name: 'Code Review', type: 'SKILL' }], total: 1 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: 33, contentMd: 'React rules' }], total: 1 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0 } })),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Add repository/ }));
    const repoPlaceholder = await screen.findByText('Select repositories');
    expect(repoPlaceholder.closest('.ant-select')).toHaveClass('ant-select-multiple');
    await userEvent.click(within(repoPlaceholder.closest('.ant-modal') as HTMLElement).getByRole('button', { name: /Cancel/ }));

    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const skillPlaceholder = await screen.findByText('Select skills, MCP servers or plugins');
    expect(skillPlaceholder.closest('.ant-select')).toHaveClass('ant-select-multiple');
    await userEvent.click(within(skillPlaceholder.closest('.ant-modal') as HTMLElement).getByRole('button', { name: /Cancel/ }));

    expect(screen.queryByRole('button', { name: /Import memory/ })).not.toBeInTheDocument();
  });

  it('shows persistent draft feedback after saving config', async () => {
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.put('/api/agents/1/config', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);

    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));

    expect(await screen.findByText(/Draft saved/)).toBeInTheDocument();
    expect(screen.getByText(/Continue editing or submit them for review/)).toBeInTheDocument();
  });

  it('lets users choose manual evolution mode when saving config', async () => {
    let savedBody: unknown = null;
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: agentData })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { ...versionData, identityJson: '{"evolutionMode":"ASSISTED"}' },
      })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.put('/api/agents/1/config', async ({ request }) => {
        savedBody = await request.json();
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData });
      }),
    );

    renderPage();
    expect(await screen.findByText(/Evolution mode/)).toBeInTheDocument();

    await userEvent.click(screen.getAllByLabelText('Evolution mode')[0]);
    await userEvent.click(await screen.findByText('Manual'));
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));

    expect(savedBody).toMatchObject({ evolutionMode: 'MANUAL' });
  });

  it('lists sdlc workflows past the first page and saves the selected binding', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({ id: index + 1, name: `Workflow ${index + 1}`, status: 'ENABLED' }));
    let savedBody: unknown = null;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok(versionData)),
      http.get('/api/sdlcs', ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1');
        return ok(page === 1 ? firstPage : [{ id: 101, name: 'Second-page workflow', status: 'DRAFT' }]);
      }),
      http.put('/api/agents/1/config', async ({ request }) => {
        savedBody = await request.json();
        return ok(versionData);
      }),
    );

    renderPage();
    await screen.findByDisplayValue('前端开发');

    await userEvent.click(screen.getAllByLabelText('SDLC workflow')[0]);
    await userEvent.type(screen.getAllByLabelText('SDLC workflow')[0], 'Second-page workflow');
    await userEvent.click(await screen.findByText('Second-page workflow (Draft)'));
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));

    expect(savedBody).toMatchObject({ sdlcId: 101 });
  });

  it('warns when the workflow list cannot load', async () => {
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok(versionData)),
      http.get('/api/sdlcs', () =>
        HttpResponse.json({ success: false, code: '500', message: 'boom' }, { status: 500 })),
    );

    renderPage();

    expect(await screen.findByText('Could not load SDLC workflows. Retry; the existing binding is kept.')).toBeInTheDocument();
  });

  it('shows backend error when adding repo permission fails', async () => {
    const onlineAgent = {
      ...agentData,
      status: 'ONLINE',
      onlineVersionId: 10,
      editingVersionId: null,
    };
    server.use(
      http.get('/api/agents/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: onlineAgent })),
      http.get('/api/agents/1/versions/1', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionData })),
      http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [{ id: '11', name: 'web-repo' }], total: 1, pageNum: 1, pageSize: 100 } })),
      http.get('/api/skills', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/memories', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 100 } })),
      http.post('/api/agents/1/repos', () => HttpResponse.json({
        success: false,
        code: '14004',
        message: 'The current version is not a draft and cannot be edited',
        data: null,
        traceId: 'trace-agent-repo',
      })),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Add repository/ }));
    const dialog = await screen.findByRole('dialog', { name: /Add repository permission/ });
    await userEvent.click(within(dialog).getAllByRole('combobox')[0]);
    await userEvent.click(await screen.findByText('web-repo'));
    await userEvent.click(within(dialog).getByRole('button', { name: /OK/ }));

    expect(await screen.findByText('The current version is not a draft and cannot be edited')).toBeInTheDocument();
  });

  it('prefills the agent name and avatar inputs from the agent row', async () => {
    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();

    expect(screen.getByDisplayValue('Alpha')).toBeInTheDocument();
    const avatarInput = screen.getAllByLabelText('Avatar URL')[0] as HTMLInputElement;
    expect(avatarInput.value).toBe('');
  });

  it('patches only the agent row when the display name changes', async () => {
    let patched: unknown = null;
    let configBody: Record<string, unknown> | null = null;
    server.use(
      http.patch('/api/agents/1', async ({ request }) => {
        patched = await request.json();
        return ok({ ...agentData, name: 'Beta' });
      }),
      http.put('/api/agents/1/config', async ({ request }) => {
        configBody = await request.json() as Record<string, unknown>;
        return ok(versionData);
      }),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    const nameInput = screen.getAllByLabelText('Agent name')[0];
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Beta');
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() => expect(patched).toEqual({ name: 'Beta' }));
    // name/avatarUrl are agent-row fields and must never leak into the versioned config payload.
    expect(configBody).not.toHaveProperty('name');
    expect(configBody).not.toHaveProperty('avatarUrl');
    expect(configBody).toMatchObject({ roleName: '前端开发', roleCode: 'FE_DEV' });
    expect(await screen.findByText(/The name and avatar are effective immediately/)).toBeInTheDocument();
  });

  it('does not patch the agent row when name and avatar are unchanged', async () => {
    const patched: unknown[] = [];
    server.use(
      http.patch('/api/agents/1', async ({ request }) => {
        patched.push(await request.json());
        return ok(agentData);
      }),
      http.put('/api/agents/1/config', () => ok(versionData)),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));

    expect(await screen.findByText(/Changes are saved as a draft/)).toBeInTheDocument();
    expect(patched).toHaveLength(0);
  });

  it('sends null when the avatar url is cleared', async () => {
    const withAvatar = { ...agentData, avatarUrl: 'https://cdn/a.png' };
    let patched: unknown = null;
    server.use(
      http.get('/api/agents/1', () => ok(withAvatar)),
      http.get('/api/agents/1/versions/1', () => ok(versionData)),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.patch('/api/agents/1', async ({ request }) => {
        patched = await request.json();
        return ok({ ...withAvatar, avatarUrl: null });
      }),
      http.put('/api/agents/1/config', () => ok(versionData)),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    const avatarInput = screen.getByDisplayValue('https://cdn/a.png');
    await userEvent.clear(avatarInput);
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));

    await waitFor(() => expect(patched).toEqual({ avatarUrl: null }));
  });

  it('persists a rename before submitting for review', async () => {
    const patched: unknown[] = [];
    let submitted = false;
    server.use(
      http.patch('/api/agents/1', async ({ request }) => {
        patched.push(await request.json());
        return ok({ ...agentData, name: 'Beta' });
      }),
      http.put('/api/agents/1/config', () => ok(versionData)),
      http.post('/api/agents/1/submit', () => {
        submitted = true;
        return ok({ ...agentData, name: 'Beta', status: 'PENDING_REVIEW' });
      }),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    const nameInput = screen.getAllByLabelText('Agent name')[0];
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Beta');
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(submitted).toBe(true));
    expect(patched).toEqual([{ name: 'Beta' }]);
  });

  it('sends the submit note with the review request', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.put('/api/agents/1/config', () => ok(versionData)),
      http.post('/api/agents/1/submit', async ({ request }) => {
        bodies.push(await request.json().catch(() => null));
        return ok({ ...agentData, status: 'PENDING_REVIEW' });
      }),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
    const noteInput = await screen.findByLabelText('Submit note');
    await userEvent.type(noteInput, 'Refactor SOUL and narrow repository permissions');
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(bodies).toEqual([{ note: 'Refactor SOUL and narrow repository permissions' }]));
  });

  it('omits the request body when the submit note is left empty', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.put('/api/agents/1/config', () => ok(versionData)),
      http.post('/api/agents/1/submit', async ({ request }) => {
        const text = await request.text();
        bodies.push(text ? JSON.parse(text) : null);
        return ok({ ...agentData, status: 'PENDING_REVIEW' });
      }),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
    await userEvent.type(await screen.findByLabelText('Submit note'), '   ');
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(bodies).toEqual([null]));
  });

  it('does not submit when the note dialog is cancelled', async () => {
    let submitted = 0;
    server.use(
      http.put('/api/agents/1/config', () => ok(versionData)),
      http.post('/api/agents/1/submit', () => {
        submitted += 1;
        return ok({ ...agentData, status: 'PENDING_REVIEW' });
      }),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Cancel/ }));

    await waitFor(() => expect(screen.queryByLabelText('Submit note')).not.toBeInTheDocument());
    expect(submitted).toBe(0);
  });

  it('keeps the note dialog open and surfaces the backend error when submission fails', async () => {
    const settled = Promise.resolve(true);
    const handle = Object.assign(() => {}, { then: settled.then.bind(settled) });
    const errorSpy = vi.spyOn(message, 'error').mockReturnValue(handle);
    server.use(
      http.put('/api/agents/1/config', () => ok(versionData)),
      http.post('/api/agents/1/submit', () => HttpResponse.json(
        { success: false, code: '14003', message: 'Version has changed. Try again', traceId: 'trace-1', data: null },
        { status: 500 },
      )),
    );

    renderPage();
    await screen.findByText(/Edit configuration/);
    await userEvent.click(screen.getByRole('button', { name: /Submit for review/ }));
    await userEvent.type(await screen.findByLabelText('Submit note'), 'Additional notes');
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalled());
    const errors = errorSpy.mock.calls.map(([content]) => String(content));
    expect(errors.some((text) => text.includes('Version has changed'))).toBe(true);
    expect(screen.getByLabelText('Submit note')).toBeInTheDocument();
    errorSpy.mockRestore();
  });

  it('shows current official identity read-only instead of the legacy draft', async () => {
    server.use(http.get('/api/agents/1', () => ok({ ...agentData, kind: 'PLATFORM',
      officialConfiguration: { responsibilities: 'official agent', businessBackground: 'official soul', fingerprint: 'release', capabilities: [] } })),
      http.get('/api/agents/1/versions/1', () => ok(versionData)));
    renderPage();
    expect(await screen.findByDisplayValue('official agent')).toHaveAttribute('readonly');
    expect(screen.getByDisplayValue('official soul')).toHaveAttribute('readonly');
  });

  it('hides the sdlc template picker for platform agents', async () => {
    server.use(
      http.get('/api/agents/1', () => ok({ ...agentData, kind: 'PLATFORM' })),
      http.get('/api/agents/1/versions/1', () => ok(versionData)),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();
    expect(screen.queryByText('SDLC workflow')).not.toBeInTheDocument();
    expect(screen.getByText('SOUL.md')).toBeInTheDocument();
    expect(screen.getByText('AGENT.md')).toBeInTheDocument();
  });

  it('keeps the sdlc template picker for standard agents', async () => {
    server.use(
      http.get('/api/agents/1', () => ok({ ...agentData, kind: 'STANDARD' })),
      http.get('/api/agents/1/versions/1', () => ok(versionData)),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();
    expect(screen.getByText('SDLC workflow')).toBeInTheDocument();
  });

  it('locks the name and avatar inputs for platform agents', async () => {
    server.use(
      http.get('/api/agents/1', () => ok({ ...agentData, kind: 'PLATFORM', name: 'Chief of Staff' })),
      http.get('/api/agents/1/versions/1', () => ok(versionData)),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();
    expect(screen.getByDisplayValue('Chief of Staff')).toBeDisabled();
    expect(screen.getAllByLabelText('Avatar URL')[0]).toBeDisabled();
  });

  it('locks repo configuration for platform agents and explains the built-in read access', async () => {
    server.use(
      http.get('/api/agents/1', () => ok({ ...agentData, kind: 'PLATFORM', name: 'Chief of Staff' })),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        repoPerms: [{ repoId: 5, permLevel: 'READ' }],
      })),
      http.get('/api/repos', () => okPage([
        { id: 5, name: 'auto-wonder', url: 'git@example/auto-wonder.git' },
      ])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();
    const repoCard = screen.getAllByText('Repository permissions')[0].closest('.aw-agent-sec') as HTMLElement;
    expect(within(repoCard).getByText('Platform agents need no repository configuration')).toBeInTheDocument();
    expect(within(repoCard).getByText('They have read access to all platform repositories by default to manage platform intelligence.')).toBeInTheDocument();
    expect(within(repoCard).queryByRole('button', { name: /Add repository/ })).not.toBeInTheDocument();
    expect(within(repoCard).queryByText('Actions')).not.toBeInTheDocument();
    expect(await within(repoCard).findByText('auto-wonder')).toBeInTheDocument();
  });

  it('keeps repo configuration actions for standard agents', async () => {
    server.use(
      http.get('/api/agents/1', () => ok({ ...agentData, kind: 'STANDARD' })),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        repoPerms: [{ repoId: 5, permLevel: 'WRITE' }],
      })),
      http.get('/api/repos', () => okPage([
        { id: 5, name: 'auto-wonder', url: 'git@example/auto-wonder.git' },
      ])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
    );

    renderPage();
    expect(await screen.findByText(/Edit configuration/)).toBeInTheDocument();
    const repoCard = screen.getAllByText('Repository permissions')[0].closest('.aw-agent-sec') as HTMLElement;
    expect(within(repoCard).getByRole('button', { name: /Add repository/ })).toBeInTheDocument();
    expect(within(repoCard).getByText('Actions')).toBeInTheDocument();
    expect(within(repoCard).queryByText('Platform agents need no repository configuration')).not.toBeInTheDocument();
  });

  it('shows mounted environment metadata from the editing version and never loads plaintext values', async () => {
    let valueRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok({
        ...agentData,
        environmentVariables: [{ id: 91, name: 'ONLINE_ONLY', description: 'must not be mixed in', value: '**' }],
      })),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: [
          { id: 81, name: 'API_TOKEN', description: 'Service call credentials', value: '**' },
          { id: 82, name: 'NO_DESC', description: null, value: '**' },
        ],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 81, name: 'API_TOKEN', description: 'Service call credentials', value: '**' },
      ])),
      http.get('/api/environment-variables/:id/value', () => {
        valueRequests += 1;
        return ok({ value: 'plaintext-must-not-load' });
      }),
    );

    renderPage();
    const card = (await screen.findByText('Environment variables')).closest('.aw-agent-sec') as HTMLElement;

    expect(within(card).getByText('API_TOKEN')).toBeInTheDocument();
    expect(within(card).getByText('Service call credentials')).toBeInTheDocument();
    expect(within(card).getByText('No description')).toBeInTheDocument();
    expect(within(card).queryByText('ONLINE_ONLY')).not.toBeInTheDocument();
    expect(screen.getByText(/Mounting or unbinding updates the agent’s draft and follows the review and publishing process/)).toBeInTheDocument();
    expect(screen.getByText(/Value changes in the variable library need no agent review and take effect on the next task dispatch or conversation turn/)).toBeInTheDocument();
    expect(screen.queryByText('plaintext-must-not-load')).not.toBeInTheDocument();
    expect(valueRequests).toBe(0);
  });

  it('searches unmounted library variables by name or description', async () => {
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: [{ id: 81, name: 'API_TOKEN', description: 'Service call credentials', value: '**' }],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 81, name: 'API_TOKEN', description: 'Service call credentials', value: '**' },
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
        { id: 83, name: 'DATABASE_URL', description: 'Primary database connection', value: '**' },
        { id: 84, name: 'NO_DESC', description: null, value: '**' },
      ])),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    const selector = within(dialog).getByRole('combobox', { name: 'Select environment variable' });
    await userEvent.click(selector);
    await userEvent.type(selector, 'Redis');

    expect(await screen.findByText(/CACHE_HOST/)).toBeInTheDocument();
    expect(screen.queryByText(/DATABASE_URL/)).not.toBeInTheDocument();
    expect(screen.queryByText(/API_TOKEN.*Service call credentials/)).not.toBeInTheDocument();
  });

  it('mounts an environment variable once and refetches the editing version', async () => {
    let mounted = false;
    let mountRequests = 0;
    let libraryRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: mounted
          ? [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]
          : [],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([
          { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
        ]);
      }),
      http.post('/api/agents/1/environment-variables/82', () => {
        mountRequests += 1;
        mounted = true;
        return ok(null);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    const mountButton = within(dialog).getByRole('button', { name: /Mount/ });
    await userEvent.dblClick(mountButton);

    expect(await screen.findByText('CACHE_HOST')).toBeInTheDocument();
    expect(mountRequests).toBe(1);
    expect(libraryRequests).toBe(2);
  });

  it('unmounts a variable and refetches the editing version', async () => {
    let mounted = true;
    let unmountRequests = 0;
    let libraryRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: mounted
          ? [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]
          : [],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]);
      }),
      http.delete('/api/agents/1/environment-variables/82', () => {
        unmountRequests += 1;
        mounted = false;
        return ok(null);
      }),
    );

    renderPage();
    const variableName = await screen.findByText('CACHE_HOST');
    const row = variableName.closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));

    await waitFor(() => expect(screen.queryByText('CACHE_HOST')).not.toBeInTheDocument());
    expect(unmountRequests).toBe(1);
    expect(libraryRequests).toBe(2);
    expect(screen.getByText('No environment variables mounted')).toBeInTheDocument();
  });

  it('renders environment bindings without selector or remove controls for read-only access', async () => {
    let libraryRequests = 0;
    useAuthStore.getState().setAccessLevel('READ_ONLY');
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: [{ id: 81, name: 'API_TOKEN', description: 'Service call credentials', value: '**' }],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([]);
      }),
    );

    renderPage();
    const card = (await screen.findByText('Environment variables')).closest('.aw-agent-sec') as HTMLElement;

    expect(within(card).getByText('API_TOKEN')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Mount environment variable' })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Unbind API_TOKEN' })).not.toBeInTheDocument();
    expect(within(card).queryByText('Actions')).not.toBeInTheDocument();
    expect(libraryRequests).toBe(0);
  });

  it('shows the backend error when mounting fails', async () => {
    let mountRequests = 0;
    let finishRetry!: () => void;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({ ...versionData, environmentVariables: [] })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', async () => {
        mountRequests += 1;
        if (mountRequests === 1) {
          return HttpResponse.json({
            success: false,
            code: '14004',
            message: 'The current version is not a draft and cannot be edited',
            data: null,
            traceId: 'trace-env-mount',
          });
        }
        await new Promise<void>(resolve => { finishRetry = resolve; });
        return ok(null);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(dialog).getByRole('button', { name: /Mount/ }));

    expect(await within(dialog).findByText('The current version is not a draft and cannot be edited')).toBeInTheDocument();
    const card = screen.getByText('Environment variables').closest('.aw-agent-sec') as HTMLElement;
    expect(within(card).queryByText('The current version is not a draft and cannot be edited')).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: /Cancel/ }));
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const retryDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    expect(within(retryDialog).queryByText('The current version is not a draft and cannot be edited')).not.toBeInTheDocument();
    await userEvent.click(within(retryDialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(retryDialog).getByRole('button', { name: /Mount/ }));
    await waitFor(() => expect(mountRequests).toBe(2));
    expect(within(retryDialog).queryByText('The current version is not a draft and cannot be edited')).not.toBeInTheDocument();
    act(() => finishRetry());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument());
  });

  it('lets admins mount and unmount environment variables', async () => {
    let mounted = false;
    let mountRequests = 0;
    let unmountRequests = 0;
    useAuthStore.getState().setAccessLevel('ADMIN');
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: mounted
          ? [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]
          : [],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', () => {
        mountRequests += 1;
        mounted = true;
        return ok(null);
      }),
      http.delete('/api/agents/1/environment-variables/82', () => {
        unmountRequests += 1;
        mounted = false;
        return ok(null);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(dialog).getByRole('button', { name: /Mount/ }));
    const row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));

    await waitFor(() => expect(screen.queryByText('CACHE_HOST')).not.toBeInTheDocument());
    expect(mountRequests).toBe(1);
    expect(unmountRequests).toBe(1);
  });

  it('does not let a late mount success from an old workspace disable or refetch the new context', async () => {
    let resolveMount!: () => void;
    let mountRequests = 0;
    let agentRequests = 0;
    let versionRequests = 0;
    let libraryRequests = 0;
    server.use(
      http.get('/api/agents/1', () => {
        agentRequests += 1;
        return ok(agentData);
      }),
      http.get('/api/agents/1/versions/1', () => {
        versionRequests += 1;
        return ok({ ...versionData, environmentVariables: [] });
      }),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]);
      }),
      http.post('/api/agents/1/environment-variables/82', async () => {
        mountRequests += 1;
        await new Promise<void>(resolve => { resolveMount = resolve; });
        return ok(null);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const firstDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(firstDialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(firstDialog).getByRole('button', { name: /Mount/ }));
    await waitFor(() => expect(mountRequests).toBe(1));

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN');
    });
    await screen.findByText('Environment variables');
    const newContextButton = screen.getByRole('button', { name: /Mount environment variable/ });
    await waitFor(() => expect(newContextButton).toBeEnabled());
    await userEvent.click(newContextButton);
    expect(await screen.findByRole('dialog', { name: 'Mount environment variable' })).toBeInTheDocument();
    const countsBeforeLateSuccess = { agentRequests, versionRequests, libraryRequests };

    act(() => resolveMount());
    await waitFor(() => expect(mountRequests).toBe(1));
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(screen.getByRole('dialog', { name: 'Mount environment variable' })).toBeInTheDocument();
    expect({ agentRequests, versionRequests, libraryRequests }).toEqual(countsBeforeLateSuccess);
  });

  it('does not surface a late mount failure from an old access context in the new modal', async () => {
    let rejectMount!: () => void;
    let mountRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({ ...versionData, environmentVariables: [] })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', async () => {
        mountRequests += 1;
        await new Promise<void>(resolve => { rejectMount = resolve; });
        return HttpResponse.json({
          success: false,
          code: '14004',
          message: 'Old-context mount failed',
          data: null,
          traceId: 'trace-old-context',
        });
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const firstDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(firstDialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(firstDialog).getByRole('button', { name: /Mount/ }));
    await waitFor(() => expect(mountRequests).toBe(1));

    act(() => useAuthStore.getState().setAccessLevel('ADMIN'));
    const newContextButton = screen.getByRole('button', { name: /Mount environment variable/ });
    expect(newContextButton).toBeEnabled();
    await userEvent.click(newContextButton);
    const newDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    expect(screen.getByRole('button', { name: /Save draft/ })).toBeDisabled();

    act(() => rejectMount());
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeEnabled());

    expect(newDialog).toBeInTheDocument();
    expect(within(newDialog).queryByText('Old-context mount failed')).not.toBeInTheDocument();
  });

  it('does not let a late unmount failure from an old workspace affect new-context controls', async () => {
    let finishUnmount!: () => void;
    let unmountRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: useAuthStore.getState().currentWorkspace?.id === 1
          ? [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]
          : [],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.delete('/api/agents/1/environment-variables/82', async () => {
        unmountRequests += 1;
        await new Promise<void>(resolve => { finishUnmount = resolve; });
        return HttpResponse.json({
          success: false,
          code: '14004',
          message: 'Old-context unbind failed',
          data: null,
          traceId: 'trace-old-unmount',
        });
      }),
    );

    renderPage();
    const row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));
    await waitFor(() => expect(unmountRequests).toBe(1));

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN');
    });
    await screen.findByText('No environment variables mounted');
    expect(screen.getByRole('button', { name: /Mount environment variable/ })).toBeEnabled();

    act(() => finishUnmount());
    await new Promise(resolve => setTimeout(resolve, 50));

    const card = screen.getByText('Environment variables').closest('.aw-agent-sec') as HTMLElement;
    expect(within(card).queryByText('Old-context unbind failed')).not.toBeInTheDocument();
  });

  it('ignores an old mount success after an ABA transition while a new A mount remains pending', async () => {
    const mountResolvers: Array<() => void> = [];
    let mountRequests = 0;
    let agentRequests = 0;
    let versionRequests = 0;
    let libraryRequests = 0;
    server.use(
      http.get('/api/agents/1', () => {
        agentRequests += 1;
        return ok(agentData);
      }),
      http.get('/api/agents/1/versions/1', () => {
        versionRequests += 1;
        return ok({ ...versionData, environmentVariables: [] });
      }),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]);
      }),
      http.post('/api/agents/1/environment-variables/82', async () => {
        mountRequests += 1;
        await new Promise<void>(resolve => { mountResolvers.push(resolve); });
        return ok(null);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const oldDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(oldDialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(oldDialog).getByRole('button', { name: /Mount/ }));
    await waitFor(() => expect(mountRequests).toBe(1));

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN');
      useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument());
    const newContextButton = screen.getByRole('button', { name: /Mount environment variable/ });
    expect(newContextButton).toBeEnabled();
    await userEvent.click(newContextButton);
    const newDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(newDialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(newDialog).getByRole('button', { name: /Mount/ }));
    await waitFor(() => expect(mountRequests).toBe(2));
    const countsBeforeOldSuccess = { agentRequests, versionRequests, libraryRequests };

    act(() => mountResolvers[0]());
    await waitFor(() => expect({ agentRequests, versionRequests, libraryRequests }).toEqual({
      agentRequests: countsBeforeOldSuccess.agentRequests + 1,
      versionRequests: countsBeforeOldSuccess.versionRequests + 1,
      libraryRequests: countsBeforeOldSuccess.libraryRequests + 1,
    }));

    expect(screen.getByRole('dialog', { name: 'Mount environment variable' })).toBeInTheDocument();
    expect(within(newDialog).getByRole('button', { name: /Mount/ })).toBeDisabled();

    act(() => mountResolvers[1]());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument());
  }, 15_000);

  it('ignores an old mount failure after an ABA transition', async () => {
    let finishOldMount!: () => void;
    let mountRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({ ...versionData, environmentVariables: [] })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', async () => {
        mountRequests += 1;
        await new Promise<void>(resolve => { finishOldMount = resolve; });
        return HttpResponse.json({
          success: false,
          code: '14004',
          message: 'ABA old mount failed',
          data: null,
          traceId: 'trace-aba-mount',
        });
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const oldDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(oldDialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(oldDialog).getByRole('button', { name: /Mount/ }));
    await waitFor(() => expect(mountRequests).toBe(1));

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN');
      useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const newDialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    expect(screen.getByRole('button', { name: /Save draft/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeDisabled();

    act(() => finishOldMount());
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeEnabled());

    expect(newDialog).toBeInTheDocument();
    expect(within(newDialog).queryByText('ABA old mount failed')).not.toBeInTheDocument();
    expect(within(newDialog).getByRole('button', { name: /Mount/ })).toBeDisabled();
  }, 15_000);

  it('ignores an old unmount success after an ABA transition while a new A unmount remains pending', async () => {
    const unmountResolvers: Array<() => void> = [];
    let unmountRequests = 0;
    let agentRequests = 0;
    let versionRequests = 0;
    let libraryRequests = 0;
    server.use(
      http.get('/api/agents/1', () => {
        agentRequests += 1;
        return ok(agentData);
      }),
      http.get('/api/agents/1/versions/1', () => {
        versionRequests += 1;
        return ok({
          ...versionData,
          environmentVariables: [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }],
        });
      }),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]);
      }),
      http.delete('/api/agents/1/environment-variables/82', async () => {
        unmountRequests += 1;
        await new Promise<void>(resolve => { unmountResolvers.push(resolve); });
        return ok(null);
      }),
    );

    renderPage();
    let row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));
    await waitFor(() => expect(unmountRequests).toBe(1));

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN');
      useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    });
    row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    const newRemoveButton = within(row).getByRole('button', { name: 'Unbind CACHE_HOST' });
    await waitFor(() => expect(newRemoveButton).toBeEnabled());
    await userEvent.click(newRemoveButton);
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));
    await waitFor(() => expect(unmountRequests).toBe(2));
    const countsBeforeOldSuccess = { agentRequests, versionRequests, libraryRequests };

    act(() => unmountResolvers[0]());
    await waitFor(() => expect({ agentRequests, versionRequests, libraryRequests }).toEqual({
      agentRequests: countsBeforeOldSuccess.agentRequests + 1,
      versionRequests: countsBeforeOldSuccess.versionRequests + 1,
      libraryRequests: countsBeforeOldSuccess.libraryRequests + 1,
    }));

    expect(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' })).toBeDisabled();

    act(() => unmountResolvers[1]());
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' })).toBeEnabled());
  }, 15_000);

  it('ignores an old unmount failure after an ABA transition', async () => {
    let finishOldUnmount!: () => void;
    let unmountRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.delete('/api/agents/1/environment-variables/82', async () => {
        unmountRequests += 1;
        await new Promise<void>(resolve => { finishOldUnmount = resolve; });
        return HttpResponse.json({
          success: false,
          code: '14004',
          message: 'ABA old unbind failed',
          data: null,
          traceId: 'trace-aba-unmount',
        });
      }),
    );

    renderPage();
    const row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));
    await waitFor(() => expect(unmountRequests).toBe(1));

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN');
      useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    });
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' })).toBeEnabled());
    expect(screen.getByRole('button', { name: /Save draft/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeDisabled();

    act(() => finishOldUnmount());
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeEnabled());

    const card = screen.getByText('Environment variables').closest('.aw-agent-sec') as HTMLElement;
    expect(within(card).queryByText('ABA old unbind failed')).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' })).toBeEnabled();
  });

  it('reconciles a successful mount after READ_WRITE changes to ADMIN without stale modal effects', async () => {
    let finishMount!: () => void;
    let mounted = false;
    let libraryRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: mounted
          ? [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]
          : [],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => {
        libraryRequests += 1;
        return ok([{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]);
      }),
      http.post('/api/agents/1/environment-variables/82', async () => {
        await new Promise<void>(resolve => { finishMount = resolve; });
        mounted = true;
        return ok(null);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Select environment variable' }));
    await userEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    await userEvent.click(within(dialog).getByRole('button', { name: /Mount/ }));

    act(() => useAuthStore.getState().setAccessLevel('ADMIN'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument());
    act(() => finishMount());

    expect(await screen.findByText('CACHE_HOST')).toBeInTheDocument();
    expect(libraryRequests).toBe(2);
    expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument();
  });

  it('reconciles a successful unmount after ADMIN is downgraded to READ_ONLY', async () => {
    let finishUnmount!: () => void;
    let mounted = true;
    useAuthStore.getState().setAccessLevel('ADMIN');
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: mounted
          ? [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }]
          : [],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.delete('/api/agents/1/environment-variables/82', async () => {
        await new Promise<void>(resolve => { finishUnmount = resolve; });
        mounted = false;
        return ok(null);
      }),
    );

    renderPage();
    const row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));

    act(() => useAuthStore.getState().setAccessLevel('READ_ONLY'));
    act(() => finishUnmount());

    await waitFor(() => expect(screen.queryByText('CACHE_HOST')).not.toBeInTheDocument());
    expect(screen.getByText('No environment variables mounted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mount environment variable/ })).not.toBeInTheDocument();
  });

  it('blocks save and submit for pending mount scope across A to B to A, but not in workspace B', async () => {
    let finishMount!: () => void;
    let configRequests = 0;
    let submitRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({ ...versionData, environmentVariables: [] })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', async () => {
        await new Promise<void>(resolve => { finishMount = resolve; });
        return ok(null);
      }),
      http.put('/api/agents/1/config', () => {
        configRequests += 1;
        return ok(versionData);
      }),
      http.post('/api/agents/1/submit', () => {
        submitRequests += 1;
        return ok(agentData);
      }),
    );

    renderPage();
    await screen.findByText('Environment variables');
    fireEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Mount environment variable' });
    fireEvent.mouseDown(within(dialog).getByRole('combobox', { name: 'Select environment variable' }));
    fireEvent.click(await screen.findByText(/CACHE_HOST.*Redis cluster address/));
    fireEvent.click(within(dialog).getByRole('button', { name: /Mount/ }));

    const save = screen.getByRole('button', { name: /Save draft/ });
    const submit = screen.getByRole('button', { name: /Submit for review/ });
    await waitFor(() => expect(save).toBeDisabled());
    expect(submit).toBeDisabled();
    save.removeAttribute('disabled');
    submit.removeAttribute('disabled');
    fireEvent.click(save);
    fireEvent.click(submit);
    expect(configRequests).toBe(0);
    expect(submitRequests).toBe(0);

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'READ_WRITE');
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeEnabled();

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeDisabled());
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeDisabled();

    await act(async () => finishMount());
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeEnabled();
  }, 15_000);

  it('blocks save and submit while an unmount request is pending', async () => {
    let finishUnmount!: () => void;
    let configRequests = 0;
    let submitRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({
        ...versionData,
        environmentVariables: [{ id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' }],
      })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.delete('/api/agents/1/environment-variables/82', async () => {
        await new Promise<void>(resolve => { finishUnmount = resolve; });
        return ok(null);
      }),
      http.put('/api/agents/1/config', () => {
        configRequests += 1;
        return ok(versionData);
      }),
      http.post('/api/agents/1/submit', () => {
        submitRequests += 1;
        return ok(agentData);
      }),
    );

    renderPage();
    const row = (await screen.findByText('CACHE_HOST')).closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Unbind CACHE_HOST' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Unbind' }));

    const save = screen.getByRole('button', { name: /Save draft/ });
    const submit = screen.getByRole('button', { name: /Submit for review/ });
    await waitFor(() => expect(save).toBeDisabled());
    expect(submit).toBeDisabled();
    save.removeAttribute('disabled');
    submit.removeAttribute('disabled');
    await userEvent.click(save);
    await userEvent.click(submit);
    expect(configRequests).toBe(0);
    expect(submitRequests).toBe(0);

    act(() => finishUnmount());
    await waitFor(() => expect(screen.getByRole('button', { name: /Save draft/ })).toBeEnabled());
    expect(screen.getByRole('button', { name: /Submit for review/ })).toBeEnabled();
  });

  it('shows environment binding loading state until the editing version is known', async () => {
    let finishVersion!: () => void;
    let mountRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', async () => {
        await new Promise<void>(resolve => { finishVersion = resolve; });
        return ok({ ...versionData, environmentVariables: [] });
      }),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', () => {
        mountRequests += 1;
        return ok(null);
      }),
    );

    renderPage();
    const card = (await screen.findByText('Environment variables')).closest('.aw-agent-sec') as HTMLElement;
    expect(within(card).getByText('Loading environment variable bindings...')).toBeInTheDocument();
    expect(within(card).queryByText('No environment variables mounted')).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Mount environment variable/ })).toBeDisabled();
    expect(mountRequests).toBe(0);

    act(() => finishVersion());
    expect(await within(card).findByText('No environment variables mounted')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Mount environment variable/ })).toBeEnabled();
  });

  it('shows version loading failure with retry and never exposes a false empty selector', async () => {
    let versionRequests = 0;
    let mountRequests = 0;
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => {
        versionRequests += 1;
        if (versionRequests === 1) {
          return HttpResponse.json({
            success: false,
            code: '15000',
            message: 'Version details are temporarily unavailable',
            data: null,
            traceId: 'trace-version-load',
          });
        }
        return ok({ ...versionData, environmentVariables: [] });
      }),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
      http.post('/api/agents/1/environment-variables/82', () => {
        mountRequests += 1;
        return ok(null);
      }),
    );

    renderPage();
    const card = (await screen.findByText('Environment variables')).closest('.aw-agent-sec') as HTMLElement;
    expect(await within(card).findByText('Could not load environment variable bindings')).toBeInTheDocument();
    expect(within(card).getByText('Version details are temporarily unavailable')).toBeInTheDocument();
    expect(within(card).queryByText('No environment variables mounted')).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Mount environment variable/ })).toBeDisabled();
    expect(mountRequests).toBe(0);

    await userEvent.click(within(card).getByRole('button', { name: /Retry/ }));
    expect(await within(card).findByText('No environment variables mounted')).toBeInTheDocument();
    expect(within(card).queryByText('Could not load environment variable bindings')).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Mount environment variable/ })).toBeEnabled();
  });

  it('clears the environment selector when workspace or access changes', async () => {
    server.use(
      http.get('/api/agents/1', () => ok(agentData)),
      http.get('/api/agents/1/versions/1', () => ok({ ...versionData, environmentVariables: [] })),
      http.get('/api/repos', () => okPage([])),
      http.get('/api/skills', () => okPage([])),
      http.get('/api/memories', () => okPage([])),
      http.get('/api/sdlcs', () => okPage([])),
      http.get('/api/environment-variables', () => ok([
        { id: 82, name: 'CACHE_HOST', description: 'Redis cluster address', value: '**' },
      ])),
    );

    renderPage();
    await screen.findByText('Environment variables');
    await userEvent.click(screen.getByRole('button', { name: /Mount environment variable/ }));
    expect(await screen.findByRole('dialog', { name: 'Mount environment variable' })).toBeInTheDocument();

    act(() => {
      useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'READ_ONLY');
    });

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mount environment variable' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Mount environment variable' })).not.toBeInTheDocument();
  });
});
