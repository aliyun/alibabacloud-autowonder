import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { Badge, message } from 'antd';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { AgentsHubPage } from './AgentsHubPage';
import { PENDING_REVIEW_COUNT_QUERY_KEY, useAgentPendingReviewCount } from './hooks';

// This file uses the real review panel to verify the badge-to-list linkage; only adjacent panels unrelated to the review flow are stubbed,
// so their request noise does not interfere with the call-count assertions.
vi.mock('./AgentListPage', () => ({ AgentListPage: () => <div data-testid="agent-list-pane" /> }));
vi.mock('@/features/squad/SquadListPage', () => ({ SquadListPage: () => <div data-testid="squad-list-pane" /> }));

function pendingAgent(id: number, name: string) {
  return {
    id, name, avatarUrl: null, status: 'PENDING_REVIEW', onlineVersionId: null,
    editingVersionId: 5, latestVersionNo: 2, version: 1, gmtCreate: '2026-07-01',
  };
}

function jsonOk(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

// The App global defaults are staleTime 30s and refetchOnWindowFocus false: the sync behavior must hold purely via the hook's own overrides,
// so this deliberately uses a QueryClient with the same defaults as the App instead of the usual zero-cache test setup.
function makeAppLikeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } },
  });
}

// The sidebar entry badge is always mounted in AppLayout; a probe reproduces the same premise here:
// the badge observer exists before the review panel and receives the invalidation refetch after the panel pulls the list.
function SidebarBadgeProbe() {
  const { data: count = 0 } = useAgentPendingReviewCount();
  return (
    <span data-testid="sidebar-badge">
      <Badge count={count} overflowCount={99} />
    </span>
  );
}

function renderApp(initialUrl = '/agents') {
  const client = makeAppLikeClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <SidebarBadgeProbe />
        <AgentsHubPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

// antd Badge renders no count node when count is 0, so "badge disappears" is equivalent to reading back 0 here.
function sidebarBadgeCount(): number {
  const node = screen.getByTestId('sidebar-badge').querySelector('.ant-badge-count');
  return node ? Number(node.textContent) : 0;
}

function reviewsTab() {
  return screen.getByRole('tab', { name: /Version reviews/ });
}

describe('Review badge and pending review list linkage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    // The review row's "Submitted at" comes from the version list, requesting /versions per row; the tests only care about the badge-list linkage
    server.use(
      http.get('/api/agents/:id/versions', () => jsonOk([])),
    );
  });

  afterEach(() => {
    message.destroy();
  });

  it('Scenario A: with the badge cached at 0, a background-submitted version appears in both list and badge after opening the reviews tab', async () => {
    let listCalls = 0;
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(0); }),
    );

    const user = userEvent.setup();
    const client = renderApp();
    await waitFor(() => expect(client.getQueryData(PENDING_REVIEW_COUNT_QUERY_KEY)).toBe(0));
    expect(listCalls).toBe(0);
    expect(sidebarBadgeCount()).toBe(0);

    // A background actor (e.g. an MCP tool) submitted a new version: the server now has 1 pending review
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([pendingAgent(1, 'PendingBot')]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(1); }),
    );

    await user.click(reviewsTab());

    expect(await screen.findByText('PendingBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));
    expect(reviewsTab().textContent).toBe('Version reviews1');
    // The list is fetched once and the badge only refetches once when list and cache disagree; no mutual-invalidation request loop
    await waitFor(() => expect(countCalls).toBe(2));
    expect(listCalls).toBe(1);
  });

  it('Scenario A continued: after viewing the empty list and leaving the tab, a background submission makes returning to the reviews tab refetch and sync the badge', async () => {
    let listCalls = 0;
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(0); }),
    );

    const user = userEvent.setup();
    renderApp('/agents?tab=reviews');
    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
    expect(listCalls).toBe(1);

    await user.click(screen.getByRole('tab', { name: 'Agents' }));
    expect(screen.queryByText(/No agents awaiting review/)).not.toBeInTheDocument();

    // A new version was submitted in the background
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([pendingAgent(2, 'ReturnBot')]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(1); }),
    );

    await user.click(reviewsTab());

    expect(await screen.findByText('ReturnBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));
    await waitFor(() => expect(countCalls).toBe(2));
    expect(listCalls).toBe(2);
  });

  it('Scenario B: with the badge cached at 1, a background approval empties the list and hides the badge after returning to the reviews tab', async () => {
    let listCalls = 0;
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([pendingAgent(3, 'StaleBot')]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(1); }),
    );

    const user = userEvent.setup();
    renderApp('/agents?tab=reviews');
    expect(await screen.findByText('StaleBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));
    expect(listCalls).toBe(1);

    await user.click(screen.getByRole('tab', { name: 'Agents' }));

    // Background approval: the server now has 0 pending reviews but the badge cache is still 1
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(0); }),
    );

    await user.click(reviewsTab());

    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(0));
    expect(reviewsTab().textContent).toBe('Version reviews');
    await waitFor(() => expect(countCalls).toBe(2));
    expect(listCalls).toBe(2);
  });

  it('Scenario 3: after an in-page approval the list and badge converge together', async () => {
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => jsonOk([pendingAgent(4, 'InlineBot')])),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(countCalls === 1 ? 1 : 0); }),
    );

    const user = userEvent.setup();
    renderApp('/agents?tab=reviews');
    expect(await screen.findByText('InlineBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));

    server.use(
      http.get('/api/agents', () => jsonOk([])),
      http.post('/api/agents/4/approve', () => jsonOk({ ...pendingAgent(4, 'InlineBot'), status: 'ONLINE' })),
    );

    await user.click(screen.getByRole('button', { name: 'Approve' }));

    // The approval success notice and the empty list converge together; the hint copy only appears in the persistent Alert, avoiding a match on the same-text toast
    expect(await screen.findByText(/The pending review list refreshes automatically/)).toBeInTheDocument();
    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(0));
    expect(reviewsTab().textContent).toBe('Version reviews');
    // The approve action invalidates several keys at once; a few coalesced refetches are allowed, but no ever-growing request loop
    expect(countCalls).toBeLessThanOrEqual(6);
  });

  it('Scenario 3 continued: after an in-page rejection the list and badge converge together', async () => {
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => jsonOk([pendingAgent(5, 'RejectBot')])),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(countCalls === 1 ? 1 : 0); }),
    );

    const user = userEvent.setup();
    renderApp('/agents?tab=reviews');
    expect(await screen.findByText('RejectBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));

    server.use(
      http.get('/api/agents', () => jsonOk([])),
      http.post('/api/agents/5/reject', () => jsonOk({ ...pendingAgent(5, 'RejectBot'), status: 'REJECTED' })),
    );

    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const modal = await screen.findByRole('dialog');
    await user.type(within(modal).getByLabelText(/Enter a reason for rejection/), 'Incomplete content');
    await user.click(within(modal).getByRole('button', { name: 'Confirm rejection' }));

    expect(await screen.findByText(/Revise the version and submit it for review again/)).toBeInTheDocument();
    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(0));
    expect(reviewsTab().textContent).toBe('Version reviews');
    expect(countCalls).toBeLessThanOrEqual(6);
  });

  it('Scenario A continued 2: while the review page stays open, a badge refresh discovers a background submission and the linked list shows it automatically', async () => {
    let listCalls = 0;
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(0); }),
    );

    const client = renderApp('/agents?tab=reviews');
    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(0));
    expect(listCalls).toBe(1);

    // The user stays on the review page while MCP submits a new version in the background
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([pendingAgent(6, 'LiveBot')]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(1); }),
    );

    // Only drive the badge refresh (equivalent to the 60s polling/window focus); the list must fetch itself via the badge linkage
    await act(async () => {
      await client.refetchQueries({ queryKey: PENDING_REVIEW_COUNT_QUERY_KEY });
    });

    expect(await screen.findByText('LiveBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));
    expect(reviewsTab().textContent).toBe('Version reviews1');
    expect(listCalls).toBe(2);
    expect(countCalls).toBe(2);
  });

  it('Scenario B continued: while the review page stays open, a badge refresh discovers the completed review and the linked list clears automatically', async () => {
    let listCalls = 0;
    let countCalls = 0;
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([pendingAgent(7, 'LiveGoneBot')]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(1); }),
    );

    const client = renderApp('/agents?tab=reviews');
    expect(await screen.findByText('LiveGoneBot')).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(1));
    expect(listCalls).toBe(1);

    // After another member/MCP approves, the server has no pending reviews
    server.use(
      http.get('/api/agents', () => { listCalls += 1; return jsonOk([]); }),
      http.get('/api/agents/reviews/count', () => { countCalls += 1; return jsonOk(0); }),
    );

    await act(async () => {
      await client.refetchQueries({ queryKey: PENDING_REVIEW_COUNT_QUERY_KEY });
    });

    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
    await waitFor(() => expect(sidebarBadgeCount()).toBe(0));
    expect(reviewsTab().textContent).toBe('Version reviews');
    expect(listCalls).toBe(2);
    expect(countCalls).toBe(2);
  });
});
