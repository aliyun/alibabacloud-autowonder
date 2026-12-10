import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { AgentDetailPage } from './AgentDetailPage';
import { useAuthStore } from '@/shared/auth/store';
import { message } from 'antd';

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

const WORKITEM_FIXTURES = [
  { id: 100, workType: 'REQ', title: 'Login page redesign', contentMd: '', templateId: null, statusNodeId: 1, statusName: 'In Development', statusCategory: 'IN_PROGRESS', sdlcId: 1, sdlcName: 'Frontend standard flow', assigneeType: 'AGENT', assigneeRef: 1, assigneeName: 'Alpha', priority: 2, version: 0, gmtCreate: '2026-07-10', gmtModified: '2026-07-10' },
  { id: 101, workType: 'BUG', title: 'Dropdown misalignment', contentMd: '', templateId: null, statusNodeId: 2, statusName: 'Pending decision', statusCategory: 'PENDING_DECISION', sdlcId: 2, sdlcName: 'Bug fix flow', assigneeType: 'AGENT', assigneeRef: 1, assigneeName: 'Alpha', priority: 1, version: 0, gmtCreate: '2026-07-11', gmtModified: '2026-07-11' },
  { id: 102, workType: 'TASK', title: 'Analytics tracking integration', contentMd: '', templateId: null, statusNodeId: 3, statusName: 'Released', statusCategory: 'DONE', sdlcId: 1, sdlcName: 'Frontend standard flow', assigneeType: 'AGENT', assigneeRef: 1, assigneeName: 'Alpha', priority: 3, version: 0, gmtCreate: '2026-07-08', gmtModified: '2026-07-08' },
];

/** The work items tab uses server-side pagination (page/size/statusCategory pushed down); return the matching subset per query params. */
function mockWorkitemsEndpoint(list = WORKITEM_FIXTURES) {
  server.use(
    http.get('/api/workitems', ({ request }) => {
      const url = new URL(request.url);
      const category = url.searchParams.get('statusCategory');
      const page = Number(url.searchParams.get('page') ?? '1');
      const size = Number(url.searchParams.get('size') ?? '20');
      const filtered = category ? list.filter(w => w.statusCategory === category) : list;
      return ok({
        list: filtered.slice((page - 1) * size, page * size),
        total: filtered.length,
        pageNum: page,
        pageSize: size,
      });
    }),
  );
}

function mockAgent(overrides: Record<string, unknown> = {}) {
  server.use(
    http.get('/api/agents/1', () =>
      ok({ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: 5, editingVersionId: null, latestVersionNo: 2, version: 1, gmtCreate: '2026-07-01', ...overrides }),
    ),
    http.get('/api/agents/1/versions', () =>
      ok([{ id: 10, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', gmtCreate: '2026-07-01' }]),
    ),
    http.get('/api/agents/1/versions/2', () =>
      ok({
        id: 10, agentId: 1, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
        businessBackground: '', responsibilities: '', sdlcId: null, identityJson: null, evolutionMode: null,
        reviewerId: null, reviewComment: null, reviewedAt: null, version: 1, gmtCreate: '2026-07-01',
        repoPerms: [], skills: [], memoryRefs: [], environmentVariables: [],
      }),
    ),
    http.get('/api/agents/1/memories', () =>
      ok([{ memoryId: 900, source: 'DIRECT' }, { memoryId: 901, source: 'DIRECT' }]),
    ),
  );
  mockWorkitemsEndpoint();
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/agents/1']}>
        <Routes><Route path="/agents/:id" element={<AgentDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AgentDetailPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('renders header name, status and version', async () => {
    mockAgent();
    renderPage();
    expect(await screen.findByText('Alpha')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit configuration/ })).toBeInTheDocument();
    expect(screen.getAllByText(/v2/).length).toBeGreaterThanOrEqual(1);
  });

  it('shows current release identity and stable official capability names', async () => {
    mockAgent({ kind: 'PLATFORM', businessBackground: 'legacy soul', responsibilities: 'legacy agent',
      officialConfiguration: { responsibilities: 'current official agent', businessBackground: 'current official soul',
        fingerprint: 'release', capabilities: [{ id: 'official:workitem', name: 'workitem-operator', type: 'SKILL' }] } });
    renderPage();
    expect(await screen.findByText('current official agent')).toBeInTheDocument();
    expect(screen.getByText('current official soul')).toBeInTheDocument();
    expect(screen.getByText('workitem-operator')).toBeInTheDocument();
    expect(screen.queryByText('legacy agent')).not.toBeInTheDocument();
  });

  it('renders business background and responsibilities from agent detail', async () => {
    mockAgent({
      roleName: 'Project administrator',
      roleCode: 'PROJECT_MANAGER',
      businessBackground: 'Responsible for participating in communication as the project contact in DingTalk groups.',
      responsibilities: 'Drive work item transitions, task assignment and progress reporting; does not develop code directly.',
    });

    renderPage();

    expect(await screen.findByText('SOUL.md')).toBeInTheDocument();
    expect(screen.getByText('Responsible for participating in communication as the project contact in DingTalk groups.')).toBeInTheDocument();
    expect(screen.getByText('AGENT.md')).toBeInTheDocument();
    expect(screen.getByText('Drive work item transitions, task assignment and progress reporting; does not develop code directly.')).toBeInTheDocument();
  });

  it('stacks full-width identity documents in SOUL/AGENT order and preserves rich Markdown', async () => {
    mockAgent({
      businessBackground: '# Soul heading\n\n- Context item\n\n[Reference](https://example.com/guide)\n\n```text\nsoul code\n```',
      responsibilities: '## Agent heading\n\n| Task | Owner |\n| --- | --- |\n| Review | Agent |\n\n**Complete responsibility**',
    });
    renderPage();
    const soul = (await screen.findByText('SOUL.md')).parentElement as HTMLElement;
    const agentDoc = screen.getByText('AGENT.md').parentElement as HTMLElement;
    expect(soul.parentElement).toBe(agentDoc.parentElement);
    expect(soul.parentElement?.classList.contains('aw-agent-sec')).toBe(true);
    expect(soul).toHaveStyle({ width: '100%', minWidth: 0 });
    expect(agentDoc).toHaveStyle({ width: '100%', minWidth: 0 });
    expect(soul.nextElementSibling).toBe(agentDoc);
    expect(within(soul).getByRole('heading', { name: 'Soul heading', level: 1 })).toBeInTheDocument();
    expect(within(soul).getByRole('listitem')).toHaveTextContent('Context item');
    expect(within(soul).getByRole('link', { name: 'Reference' })).toHaveAttribute('href', 'https://example.com/guide');
    expect(within(soul).getByText('soul code').closest('pre')).not.toBeNull();
    expect(within(agentDoc).getByRole('table')).toHaveTextContent('Review');
    expect(within(agentDoc).getByText('Complete responsibility').tagName).toBe('STRONG');
  });

  it('does not replace empty official documents with legacy content', async () => {
    mockAgent({
      kind: 'PLATFORM', businessBackground: 'Legacy soul', responsibilities: 'Legacy agent',
      officialConfiguration: { businessBackground: '', responsibilities: '', fingerprint: 'release', capabilities: [] },
    });
    renderPage();
    const soul = (await screen.findByText('SOUL.md')).parentElement as HTMLElement;
    const agentDoc = screen.getByText('AGENT.md').parentElement as HTMLElement;
    expect(within(soul).getByText('Not configured')).toBeInTheDocument();
    expect(within(agentDoc).getByText('Not configured')).toBeInTheDocument();
    expect(screen.queryByText('Legacy soul')).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy agent')).not.toBeInTheDocument();
  });

  it('keeps draft-agent document content from agent detail rather than version bindings', async () => {
    mockAgent({ status: 'DRAFT', onlineVersionId: null, businessBackground: '# Draft soul', responsibilities: '- Draft duty' });
    renderPage();
    const soul = (await screen.findByText('SOUL.md')).parentElement as HTMLElement;
    const agentDoc = screen.getByText('AGENT.md').parentElement as HTMLElement;
    expect(within(soul).getByRole('heading', { name: 'Draft soul' })).toBeInTheDocument();
    expect(within(agentDoc).getByRole('listitem')).toHaveTextContent('Draft duty');
    expect(screen.getByText('This agent has not been submitted for review')).toBeInTheDocument();
  });

  it('guides draft agents to edit configuration and submit for review', async () => {
    mockAgent({ status: 'DRAFT' });
    renderPage();

    expect(await screen.findByText('This agent has not been submitted for review')).toBeInTheDocument();
    expect(screen.getByText('Edit the configuration and complete SOUL.md and AGENT.md before submitting for review.')).toBeInTheDocument();
  });

  it('does not show draft guidance for a non-draft agent', async () => {
    mockAgent({ status: 'ONLINE' });
    renderPage();

    await screen.findByText('Alpha');
    expect(screen.queryByText('This agent has not been submitted for review')).not.toBeInTheDocument();
  });

  it('computes four business stats in the borderless strip with labels above values and keeps the warning tone', async () => {
    mockAgent();
    const { container } = renderPage();
    await screen.findByText('Memories');
    const stats = [...container.querySelectorAll('.aw-agent-stats .aw-agent-stat')];
    expect(stats).toHaveLength(4);
    expect(stats.map(stat => stat.querySelector('.aw-agent-stat-k')?.textContent))
      .toEqual(['In progress', 'Pending decision', 'Done', 'Memories']);
    await waitFor(() => expect(stats.map(stat => stat.querySelector('.aw-agent-stat-v')?.textContent))
      .toEqual(['1', '1', '1', '2']));
    for (const stat of stats) {
      expect(stat.firstElementChild).toHaveClass('aw-agent-stat-k');
      expect(stat.children[1]).toHaveClass('aw-agent-stat-v');
    }
    expect(stats[1].querySelector('.aw-agent-stat-v')).toHaveClass('aw-agent-stat-v--warn');
    expect(container.querySelector('.aw-stat-card')).toBeNull();
  });

  it('renders task list rows and filters by status', async () => {
    mockAgent();
    renderPage();
    expect(await screen.findByText('Login page redesign')).toBeInTheDocument();
    expect(screen.getByText('Dropdown misalignment')).toBeInTheDocument();
    // Filtering is pushed down to the server: wait for the new query to return after switching
    fireEvent.click(await screen.findByText(/Pending decision 1/));
    expect(await screen.findByText('Dropdown misalignment')).toBeInTheDocument();
    expect(screen.queryByText('Login page redesign')).not.toBeInTheDocument();
  });

  it('switches to the Version history tab', async () => {
    mockAgent();
    renderPage();
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByRole('tab', { name: /Version history/ }));
    expect(await screen.findByText('Frontend Dev')).toBeInTheDocument();
  });

  it('shows empty state when no workitems', async () => {
    server.use(
      http.get('/api/agents/1', () => ok({ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: 5, editingVersionId: null, latestVersionNo: 2, version: 1, gmtCreate: '2026-07-01' })),
      http.get('/api/agents/1/versions', () => ok([])),
      http.get('/api/agents/1/versions/2', () =>
        ok({ id: 10, agentId: 1, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', businessBackground: '', responsibilities: '', sdlcId: null, identityJson: null, evolutionMode: null, reviewerId: null, reviewComment: null, reviewedAt: null, version: 1, gmtCreate: '2026-07-01', repoPerms: [], skills: [], memoryRefs: [], environmentVariables: [] })),
      http.get('/api/agents/1/memories', () => ok([])),
      http.get('/api/workitems', () => ok({ list: [], total: 0, pageNum: 1, pageSize: 100 })),
    );
    renderPage();
    expect(await screen.findByText('This agent has no linked work items.')).toBeInTheDocument();
  });

  it('shows persistent rollback feedback after confirming rollback', async () => {
    mockAgent();
    server.use(
      http.post('/api/agents/1/rollback', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        expect(body.versionNo).toBe(2);
        return ok({ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: 5, editingVersionId: 12, latestVersionNo: 2, version: 2, gmtCreate: '2026-07-01' });
      }),
    );

    renderPage();
    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('tab', { name: /Version history/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Roll back/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Confirm rollback/ }));

    expect(await screen.findByText(/Rolled back to v2/)).toBeInTheDocument();
    expect(screen.getByText(/Continue editing the current draft or submit it for review again/)).toBeInTheDocument();
  });

  it('shows 404 for invalid id', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/agents/abc']}>
          <Routes><Route path="/agents/:id" element={<AgentDetailPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Invalid ID')).toBeInTheDocument();
  });

  it('hides delete button for online agent and shows offline instead', async () => {
    mockAgent();
    renderPage();
    await screen.findByText('Alpha');
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Take offline/ })).toBeInTheDocument();
  });

  it('shows online button for an offline agent and re-activates it', async () => {
    mockAgent({ status: 'OFFLINE', onlineVersionId: null });
    server.use(
      http.post('/api/agents/1/online', () =>
        ok({ id: 1, name: 'Alpha', avatarUrl: null, status: 'ONLINE', onlineVersionId: 5, editingVersionId: null, latestVersionNo: 2, version: 2, gmtCreate: '2026-07-01' }),
      ),
    );
    renderPage();
    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: /Bring online/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Confirm online/ }));
    expect(await screen.findByText('Agent brought online')).toBeInTheDocument();
  });

  it('still shows delete button for an offline agent alongside online', async () => {
    mockAgent({ status: 'OFFLINE', onlineVersionId: null });
    renderPage();
    await screen.findByText('Alpha');
    expect(screen.getByRole('button', { name: /Bring online/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete/ })).toBeInTheDocument();
  });

  it('deletes a non-online agent and navigates to the list', async () => {
    mockAgent({ status: 'DRAFT', onlineVersionId: null });
    const deleteCalls: number[] = [];
    server.use(
      http.delete('/api/agents/1', () => { deleteCalls.push(1); return ok(null); }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/agents/1']}>
          <Routes>
            <Route path="/agents" element={<div>Agent list</div>} />
            <Route path="/agents/:id" element={<AgentDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('Alpha');
    await userEvent.click(screen.getByRole('button', { name: /Delete/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Confirm deletion/ }));
    expect(await screen.findByText('Agent list')).toBeInTheDocument();
    expect(deleteCalls).toHaveLength(1);
  });

  it('keeps delete visible but does not open confirmation for a read-only member', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    mockAgent({ status: 'DRAFT', onlineVersionId: null });

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Delete/ }));

    await waitFor(() => {
      expect(error).toHaveBeenCalledWith('Current access: Read-only access. Delete an agent requires Read and write access.');
    });
    expect(screen.queryByText('Delete this agent? This cannot be undone.')).not.toBeInTheDocument();
  });

  it('hides delete and offline actions for platform agents and shows the platform badge', async () => {
    mockAgent({ kind: 'PLATFORM', name: 'Chief of Staff', status: 'ONLINE' });

    renderPage();

    expect(await screen.findByText('Chief of Staff')).toBeInTheDocument();
    expect(screen.getByText('Platform')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Take offline/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit configuration/ })).toBeInTheDocument();
    expect(screen.getByText(/It needs no repository configuration/)).toBeInTheDocument();
    expect(screen.getByText(/has read access to all platform repositories to manage platform intelligence./)).toBeInTheDocument();
  });

  it('shows named identity attributes with the sdlc workflow link and evolution mode', async () => {
    mockAgent({ roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', sdlcId: 7, evolutionMode: 'AUTO_PROPOSAL' });
    server.use(
      http.get('/api/sdlcs/7', () =>
        ok({ id: 7, name: 'Standard requirement development workflow', description: '', workType: null, status: 'ENABLED', isDefault: 0, entryStepId: null, version: 1 })),
    );

    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    expect(within(attributes).getByText('Role name')).toBeInTheDocument();
    expect(within(attributes).getByText('Frontend developer')).toBeInTheDocument();
    expect(within(attributes).getByText('Role code')).toBeInTheDocument();
    expect(within(attributes).getByText('FRONTEND_DEV')).toBeInTheDocument();
    expect(within(attributes).getByText('Evolution mode')).toBeInTheDocument();
    expect(within(attributes).getByText('Automatic proposals')).toBeInTheDocument();
    expect(within(attributes).getByText('SDLC workflow')).toBeInTheDocument();
    const sdlcLink = await within(attributes).findByRole('link', { name: 'Standard requirement development workflow' });
    expect(sdlcLink).toHaveAttribute('href', '/sdlcs/7');
    expect(within(attributes).getByText('Executor')).toBeInTheDocument();
  });

  it('places the named attributes above SOUL.md and AGENT.md with sdlc and executor adjacent', async () => {
    mockAgent({ roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', sdlcId: 7, executorOnlineCount: 1, executorTotalCount: 3 });
    server.use(
      http.get('/api/sdlcs/7', () =>
        ok({ id: 7, name: 'Standard requirement development workflow', description: '', workType: null, status: 'ENABLED', isDefault: 0, entryStepId: null, version: 1 })),
    );

    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    const soulHeading = screen.getByText('SOUL.md');
    // The attributes section precedes the document body: compareDocumentPosition returns DOCUMENT_POSITION_FOLLOWING.
    expect(attributes.compareDocumentPosition(soulHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const labels = within(attributes).getAllByText(/^(Role name|Role code|Evolution mode|SDLC workflow|Executor)$/).map(node => node.textContent);
    expect(labels).toEqual(['Role name', 'Role code', 'Evolution mode', 'SDLC workflow', 'Executor']);
  });

  it('links the executor attribute to the scoped executor list only when executors exist', async () => {
    mockAgent({ executorOnlineCount: 1, executorTotalCount: 3 });
    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    const link = await within(attributes).findByRole('link', { name: '1/3 online' });
    expect(link).toHaveAttribute('href', '/executors?agentId=1&view=agent');
  });

  it('shows zero online within a non-zero executor total when the online count is missing', async () => {
    mockAgent({ executorOnlineCount: null, executorTotalCount: 2 });
    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    const link = await within(attributes).findByRole('link', { name: '0/2 online' });
    expect(link).toHaveAttribute('href', '/executors?agentId=1&view=agent');
  });

  it('renders a zero executor count without a link', async () => {
    mockAgent({ executorOnlineCount: 0, executorTotalCount: 0 });
    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    expect(await within(attributes).findByText('0 executors')).toBeInTheDocument();
    expect(within(attributes).queryByRole('link')).not.toBeInTheDocument();
  });

  it('keeps an unknown executor count unknown instead of faking zero', async () => {
    mockAgent({ executorOnlineCount: undefined, executorTotalCount: undefined });
    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    expect(await within(attributes).findByText('Not available')).toBeInTheDocument();
    expect(within(attributes).queryByText('0 executors')).not.toBeInTheDocument();
    expect(within(attributes).queryByRole('link')).not.toBeInTheDocument();
  });

  it('falls back to the sdlc id while keeping the link when the name is unavailable', async () => {
    mockAgent({ roleName: 'Frontend Dev', sdlcId: 7 });
    // When the name endpoint fails, fall back to #id instead of leaving it blank
    server.use(
      http.get('/api/sdlcs/7', () => HttpResponse.json({ success: false, code: '500', message: 'boom' }, { status: 500 })),
    );

    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    expect(await within(attributes).findByRole('link', { name: '#7' })).toHaveAttribute('href', '/sdlcs/7');
  });

  it('falls back to unbound when the sdlc binding is missing', async () => {
    mockAgent();

    renderPage();

    const attributes = await screen.findByTestId('agent-attributes');
    expect(await within(attributes).findByText('Not bound')).toBeInTheDocument();
    expect(within(attributes).queryByRole('link')).not.toBeInTheDocument();
    expect(within(attributes).getByText('Not set')).toBeInTheDocument();
  });

  it('shows repo permissions, skills and environment variables from the online version', async () => {
    mockAgent({
      environmentVariables: [{ id: 1, name: 'API_KEY', description: 'API credentials', value: '**' }],
      squadNames: ['Delivery squad'],
      executorOnlineCount: 2,
      executorTotalCount: 3,
    });
    server.use(
      http.get('/api/agents/1/versions/2', () =>
        ok({
          id: 10, agentId: 1, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: '', responsibilities: '', sdlcId: null, identityJson: null, evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 1, gmtCreate: '2026-07-01',
          repoPerms: [
            { repoId: 30, repoName: 'frontend-app', permLevel: 'WRITE', allowedBranchPatterns: ['feature/*'] },
            { repoId: 31, repoName: 'shared-lib', permLevel: 'READ', allowedBranchPatterns: [] },
          ],
          skills: [{ skillId: 40, skillName: 'Code review' }],
          memoryRefs: [], environmentVariables: [],
        })),
    );

    renderPage();

    expect(await screen.findByText('Delivery squad')).toBeInTheDocument();
    expect(screen.getByText(/2\/3 online/)).toBeInTheDocument();
    // Repositories/capabilities/environment variables are flattened into three sections inside the Configuration tab; section titles carry counts
    fireEvent.click(await screen.findByRole('tab', { name: 'Configuration' }));
    expect(await screen.findByText('frontend-app')).toBeInTheDocument();
    expect(screen.getByText('feature/*')).toBeInTheDocument();
    expect(screen.getByText('Unrestricted')).toBeInTheDocument();
    expect(screen.getByText('Code review')).toBeInTheDocument();
    expect(screen.getByText('API_KEY')).toBeInTheDocument();
    expect(screen.getByText('API credentials')).toBeInTheDocument();
    const sectionCount = (sec: string) => document.querySelector(`[data-sec="${sec}"] .aw-agent-sec-count`)?.textContent;
    expect(sectionCount('repo')).toBe('2');
    expect(sectionCount('capability')).toBe('1');
    expect(sectionCount('env')).toBe('1');
  });

  it('falls back to the repo id when the version detail has no repository name', async () => {
    mockAgent();
    server.use(
      http.get('/api/agents/1/versions/2', () =>
        ok({
          id: 10, agentId: 1, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: '', responsibilities: '', sdlcId: null, identityJson: null, evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 1, gmtCreate: '2026-07-01',
          repoPerms: [
            { repoId: 31, permLevel: 'READ', allowedBranchPatterns: [] },
          ],
          skills: [], memoryRefs: [], environmentVariables: [],
        })),
    );

    renderPage();

    // When a repository is deleted or cross-tenant the backend returns no name; the list falls back to #id
    fireEvent.click(await screen.findByRole('tab', { name: 'Configuration' }));
    expect(await screen.findByText('#31')).toBeInTheDocument();
  });

  it('warns about an unpublished draft and compares it with the effective config', async () => {
    mockAgent({ roleName: 'Frontend Dev', evolutionMode: 'ASSISTED', hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions/3', () =>
        ok({
          id: 13, agentId: 1, versionNo: 3, status: 'DRAFT',
          roleName: '后端开发', roleCode: 'BE_DEV',
          businessBackground: 'Draft business background', responsibilities: 'Draft responsibilities',
          sdlcId: 9, identityJson: '{"evolutionMode":"MANUAL"}', evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null,
          version: 0, gmtCreate: '2026-07-02',
        }),
      ),
    );

    renderPage();

    expect(await screen.findByText('Unpublished draft v3 exists')).toBeInTheDocument();
    expect(screen.getByText('The effective configuration is shown below. Draft changes take effect only after submission and approval.')).toBeInTheDocument();
    // Published values stay authoritative on the detail page.
    expect(screen.getByText('Frontend Dev')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));

    expect(await screen.findByText('Effective configuration vs draft v3')).toBeInTheDocument();
    expect(await screen.findByText(/后端开发/)).toBeInTheDocument();
    expect(screen.getByText('Draft business background')).toBeInTheDocument();
    expect(screen.getByText(/Manual/)).toBeInTheDocument();
    expect(screen.getByText(/#9/)).toBeInTheDocument();
  });

  it('does not fetch the draft version until the comparison is opened', async () => {
    const draftRequests: string[] = [];
    mockAgent({ hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions/3', () => {
        draftRequests.push('v3');
        return ok({ id: 13, agentId: 1, versionNo: 3, status: 'DRAFT', roleName: '后端开发', roleCode: 'BE_DEV', businessBackground: '', responsibilities: '', sdlcId: null, identityJson: null, reviewerId: null, reviewComment: null, reviewedAt: null, version: 0, gmtCreate: '2026-07-02' });
      }),
    );

    renderPage();
    expect(await screen.findByText('Unpublished draft v3 exists')).toBeInTheDocument();
    expect(draftRequests).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));
    await waitFor(() => expect(draftRequests).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: /Hide differences/ }));
    expect(screen.queryByText('Effective configuration vs draft v3')).not.toBeInTheDocument();
  });

  it('does not warn about a draft when none exists', async () => {
    mockAgent();

    renderPage();

    await screen.findByText('Alpha');
    expect(screen.queryByText(/Unpublished draft/)).not.toBeInTheDocument();
  });

  it('compares the draft with the resolved online baseline', async () => {
    mockAgent({ hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions', () =>
        ok([{ id: 5, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', gmtCreate: '2026-07-01' }])),
      http.get('/api/agents/1/versions/3', () =>
        ok({
          id: 13, agentId: 1, versionNo: 3, status: 'DRAFT', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: 'draft soul', responsibilities: 'agent line',
          sdlcId: null, identityJson: '{"evolutionMode":"ASSISTED"}', evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 0, gmtCreate: '2026-07-02',
        })),
    );

    renderPage();
    await screen.findByText('Unpublished draft v3 exists');
    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));

    expect((await screen.findAllByText('Online version v2')).length).toBeGreaterThan(0);
    expect(await screen.findByText('draft soul')).toBeInTheDocument();
    expect(screen.queryByText(/This agent has no online version yet/)).not.toBeInTheDocument();
  });

  it('uses the no-baseline view for a draft when the agent was never online', async () => {
    mockAgent({ status: 'ONLINE', onlineVersionId: null, hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions', () => ok([])),
      http.get('/api/agents/1/versions/3', () =>
        ok({
          id: 13, agentId: 1, versionNo: 3, status: 'DRAFT', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: 'first soul', responsibilities: '',
          sdlcId: null, identityJson: null, evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 0, gmtCreate: '2026-07-02',
        })),
    );

    renderPage();
    await screen.findByText('Unpublished draft v3 exists');
    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));

    expect(await screen.findByText(/This agent has no online version yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous change' })).not.toBeInTheDocument();
  });

  it('shows the submit note in the version history', async () => {
    mockAgent();
    server.use(
      http.get('/api/agents/1/versions', () =>
        ok([{ id: 10, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', submitNote: 'Add performance budget', gmtCreate: '2026-07-01' }])),
    );

    renderPage();
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByRole('tab', { name: /Version history/ }));

    expect(await screen.findByText('Add performance budget')).toBeInTheDocument();
  });

  it('keeps the review guidance instead of the draft warning for a draft agent', async () => {
    mockAgent({ status: 'DRAFT', onlineVersionId: null, hasDraft: true, draftVersionNo: 1 });

    renderPage();

    expect(await screen.findByText('This agent has not been submitted for review')).toBeInTheDocument();
    expect(screen.queryByText(/Unpublished draft/)).not.toBeInTheDocument();
  });

  it('does not report a missing baseline while the version list is still loading', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    mockAgent({ hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions', async () => {
        await gate;
        return ok([{ id: 5, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }]);
      }),
      http.get('/api/agents/1/versions/3', () =>
        ok({
          id: 13, agentId: 1, versionNo: 3, status: 'DRAFT', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: 'draft soul', responsibilities: 'agent line',
          sdlcId: null, identityJson: '{"evolutionMode":"ASSISTED"}', evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 0, gmtCreate: '2026-07-02',
        })),
    );

    renderPage();
    await screen.findByText('Unpublished draft v3 exists');
    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));

    expect(await screen.findByText('draft soul')).toBeInTheDocument();
    expect(screen.queryByText(/The baseline version is no longer available/)).not.toBeInTheDocument();

    await act(async () => { release(); });
    expect((await screen.findAllByText('Online version v2')).length).toBeGreaterThan(0);
  });

  it('treats a failed version list as an unavailable baseline', async () => {
    mockAgent({ hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions', () => HttpResponse.json(
        { success: false, code: '14001', message: 'Failed to load the version list', traceId: null, data: null },
        { status: 500 },
      )),
      http.get('/api/agents/1/versions/3', () =>
        ok({
          id: 13, agentId: 1, versionNo: 3, status: 'DRAFT', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: 'draft soul', responsibilities: 'agent line',
          sdlcId: null, identityJson: null, evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 0, gmtCreate: '2026-07-02',
        })),
    );

    renderPage();
    await screen.findByText('Unpublished draft v3 exists');
    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));

    expect(await screen.findByText(/The baseline version is no longer available/)).toBeInTheDocument();
  });

  it('treats a failed baseline snapshot as unavailable', async () => {
    mockAgent({ hasDraft: true, draftVersionNo: 3 });
    server.use(
      http.get('/api/agents/1/versions', () =>
        ok([{ id: 5, versionNo: 2, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }])),
      http.get('/api/agents/1/versions/2', () => HttpResponse.json(
        { success: false, code: '14001', message: 'Failed to load the version', traceId: null, data: null },
        { status: 500 },
      )),
      http.get('/api/agents/1/versions/3', () =>
        ok({
          id: 13, agentId: 1, versionNo: 3, status: 'DRAFT', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
          businessBackground: 'draft soul', responsibilities: 'agent line',
          sdlcId: null, identityJson: null, evolutionMode: null,
          reviewerId: null, reviewComment: null, reviewedAt: null, version: 0, gmtCreate: '2026-07-02',
        })),
    );

    renderPage();
    await screen.findByText('Unpublished draft v3 exists');
    await userEvent.click(screen.getByRole('button', { name: /View draft differences/ }));

    expect(await screen.findByText(/The baseline version is no longer available/)).toBeInTheDocument();
  });
});

describe('AgentDetailPage tags', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('mirrors the agent tags read-only under the identity grid', async () => {
    mockAgent({ systemTags: ['REQ_CLARIFY', 'PROTOTYPE_DESIGN'], customTags: ['Reports'] });
    renderPage();

    const row = await screen.findByTestId('agent-detail-tags');
    expect(within(row).getByText('Requirement Clarification')).toBeInTheDocument();
    expect(within(row).getByText('Prototype Design')).toBeInTheDocument();
    expect(within(row).getByText('Reports')).toBeInTheDocument();
    expect(screen.getByTestId('agent-detail-tags-row')).toHaveTextContent('Tags');
    // The detail page never offers a tag edit entry; editing stays inline in the list.
    expect(screen.queryByRole('button', { name: /Edit tags for .*/ })).not.toBeInTheDocument();
  });

  it('shows the empty hint for an untagged agent', async () => {
    mockAgent({ systemTags: [], customTags: [] });
    renderPage();

    const row = await screen.findByTestId('agent-detail-tags');
    expect(row).toHaveTextContent('No tags');
  });
});
