import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { message } from 'antd';
import { AgentReviewPage } from './AgentReviewPage';
import { useAuthStore } from '@/shared/auth/store';

function renderPageWith(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><AgentReviewPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderPage() {
  return renderPageWith(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
}

// This regression test verifies the hook overrides the App global defaults (staleTime 30s, refetchOnWindowFocus false),
// so it deliberately uses a QueryClient with the same defaults as the App instead of the usual zero-cache test setup.
function makeAppLikeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } },
  });
}

describe('AgentReviewPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    server.use(
      http.get('/api/agents/:id/versions', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] })),
      http.get('/api/sdlcs', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] })),
    );
  });

  // antd's static message toasts mount on document.body and RTL cleanup does not remove them;
  // without destroying them they leak into later tests and cause duplicate text matches.
  afterEach(() => {
    message.destroy();
  });

  it('renders empty state when no pending reviews', async () => {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [],
      })),
    );
    renderPage();
    expect(await screen.findByText(/No agents awaiting review/)).toBeInTheDocument();
  });

  it('renders pending agent for review', async () => {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 1, name: 'PendingBot', avatarUrl: null, status: 'PENDING_REVIEW', onlineVersionId: null, editingVersionId: 5, latestVersionNo: 2, version: 1, gmtCreate: '2026-07-01' },
        ],
      })),
    );
    renderPage();
    expect(await screen.findByText('PendingBot')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reject/ })).toBeInTheDocument();
  });

  it('shows persistent feedback after approving an agent', async () => {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 1, name: 'PendingBot', avatarUrl: null, status: 'PENDING_REVIEW', onlineVersionId: null, editingVersionId: 5, latestVersionNo: 2, version: 1, gmtCreate: '2026-07-01' },
        ],
      })),
      http.post('/api/agents/1/approve', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { id: 1, name: 'PendingBot', avatarUrl: null, status: 'ONLINE', onlineVersionId: 5, editingVersionId: null, latestVersionNo: 2, version: 2, gmtCreate: '2026-07-01' },
      })),
    );

    renderPage();
    await screen.findByText('PendingBot');

    await userEvent.click(screen.getByRole('button', { name: /Approve/ }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/PendingBot was approved/)).toBeInTheDocument();
    expect(within(alert).getByText(/This agent can now proceed to go online/)).toBeInTheDocument();
  });

  it('surfaces backend error message and refetches list when approve fails', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    let listHits = 0;
    server.use(
      http.get('/api/agents', () => {
        listHits += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [
            { id: 1, name: 'PendingBot', avatarUrl: null, status: 'PENDING_REVIEW', onlineVersionId: null, editingVersionId: 5, latestVersionNo: 2, version: 1, gmtCreate: '2026-07-01' },
          ],
        });
      }),
      http.post('/api/agents/1/approve', () => HttpResponse.json(
        {
          success: false,
          code: '14005',
          message: 'The current version is not pending review',
          data: null,
          traceId: 'abc',
        },
        { status: 400 },
      )),
    );

    renderPage();
    await screen.findByText('PendingBot');
    const hitsBefore = listHits;

    await userEvent.click(screen.getByRole('button', { name: /Approve/ }));

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalled();
    });
    const calls = errorSpy.mock.calls.map(([content]) => String(content));
    expect(calls.some((text) => text.includes('The current version is not pending review'))).toBe(true);

    await waitFor(() => {
      expect(listHits).toBeGreaterThan(hitsBefore);
    });

    errorSpy.mockRestore();
  });

  it('refetches the pending list on remount even inside the app default staleTime', async () => {
    let listHits = 0;
    server.use(
      http.get('/api/agents', () => {
        listHits += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] });
      }),
    );

    const client = makeAppLikeClient();
    const first = renderPageWith(client);
    await screen.findByText(/No agents awaiting review/);
    expect(listHits).toBe(1);
    first.unmount();

    renderPageWith(client);
    await waitFor(() => expect(listHits).toBe(2));
  });

  it('refetches the pending list on window focus despite the app default disabling it', async () => {
    let listHits = 0;
    server.use(
      http.get('/api/agents', () => {
        listHits += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] });
      }),
    );

    renderPageWith(makeAppLikeClient());
    await screen.findByText(/No agents awaiting review/);
    expect(listHits).toBe(1);

    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));

    await waitFor(() => expect(listHits).toBe(2));
  });

  const pendingAgent = {
    id: 1, name: 'PendingBot', avatarUrl: null, status: 'PENDING_REVIEW',
    onlineVersionId: 5, editingVersionId: 6, latestVersionNo: 6, version: 1, gmtCreate: '2026-07-01',
  };

  function versionDetail(versionNo: number, overrides: Record<string, unknown> = {}) {
    return {
      id: versionNo, agentId: 1, versionNo, status: 'PENDING_REVIEW',
      roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV',
      businessBackground: 'soul line', responsibilities: 'agent line',
      sdlcId: 1, identityJson: '{"evolutionMode":"ASSISTED"}',
      submitNote: null, creatorId: 7, creatorName: 'Cai He',
      reviewerId: null, reviewComment: null, reviewedAt: null,
      version: 0, gmtCreate: '2026-07-01',
      repoPerms: [], skills: [], memoryRefs: [], environmentVariables: [],
      ...overrides,
    };
  }

  it('opens the diff against the online baseline and shows the submit note', async () => {
    const fetched: string[] = [];
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [pendingAgent],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/agents/1/versions/5', () => {
        fetched.push('base');
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(5, { status: 'ONLINE', businessBackground: 'old soul' }) });
      }),
      http.get('/api/agents/1/versions/6', () => {
        fetched.push('target');
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: versionDetail(6, { businessBackground: 'new soul', submitNote: 'Upgrade SOUL' }),
        });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));

    expect(await screen.findByText(/Submitted by: Cai He/)).toBeInTheDocument();
    expect(screen.getByText('Upgrade SOUL')).toBeInTheDocument();
    expect(screen.getAllByText('Online version v5').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId(/^awdiff-section-/)).toHaveLength(7);
    expect(fetched.sort()).toEqual(['base', 'target']);
  });

  it('renders the first-version view without requesting a baseline', async () => {
    const fetched: string[] = [];
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ ...pendingAgent, onlineVersionId: null }],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/agents/1/versions/6', () => {
        fetched.push('target');
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(6) });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));

    expect(await screen.findByText(/This agent has no online version yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Previous change' })).not.toBeInTheDocument();
    expect(fetched).toEqual(['target']);
  });

  it('shows the pending version time as the submit time instead of the agent creation time', async () => {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ ...pendingAgent, gmtCreate: '2026-07-01T08:00:00' }],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: 6, versionNo: 6, status: 'PENDING_REVIEW', roleName: 'Frontend Dev', gmtCreate: '2026-11-16T09:42:00' },
          { id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', gmtCreate: '2026-07-01T08:00:00' },
        ],
      })),
    );

    renderPage();
    const row = (await screen.findByText('PendingBot')).closest('tr')!;
    expect(await within(row).findByText(/2026.*11.*16/)).toBeInTheDocument();
    expect(within(row).queryByText(/2026.*07.*01/)).not.toBeInTheDocument();
  });

  it('renders SDLC names instead of ids in the diff field table', async () => {
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [pendingAgent],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/agents/1/versions/5', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(5, { status: 'ONLINE' }) })),
      http.get('/api/agents/1/versions/6', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(6, { sdlcId: 2 }) })),
      http.get('/api/sdlcs', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 1, name: 'Old delivery chain', status: 'ENABLED' }, { id: 2, name: 'E2E delivery chain', status: 'ENABLED' }],
      })),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));

    expect(await screen.findByText('+ E2E delivery chain')).toBeInTheDocument();
    expect(screen.getByText('− Old delivery chain')).toBeInTheDocument();
    expect(screen.queryByText('+ #2')).not.toBeInTheDocument();
  });

  it('approves from inside the diff dialog after confirmation', async () => {
    const approvals: unknown[] = [];
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [pendingAgent],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/agents/1/versions/5', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(5) })),
      http.get('/api/agents/1/versions/6', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(6) })),
      http.post('/api/agents/1/approve', async ({ request }) => {
        approvals.push(await request.json());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { ...pendingAgent, status: 'ONLINE', onlineVersionId: 6, editingVersionId: null },
        });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve and publish' }));
    // The row action behind the dialog is also named "Approve"; target the confirmation popover's OK button.
    const popconfirm = await screen.findByRole('tooltip');
    await userEvent.click(within(popconfirm).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(approvals).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText(/Submitted by: Cai He/)).not.toBeInTheDocument());
  });

  it('rejects from inside the diff dialog with a required reason', async () => {
    const rejections: unknown[] = [];
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [pendingAgent],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/agents/1/versions/5', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(5) })),
      http.get('/api/agents/1/versions/6', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(6) })),
      http.post('/api/agents/1/reject', async ({ request }) => {
        rejections.push(await request.json());
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { ...pendingAgent, status: 'ONLINE' },
        });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Reject/ }));
    await userEvent.type(await screen.findByLabelText('Enter a reason for rejection...'), 'Permissions too broad');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm rejection' }));

    await waitFor(() => expect(rejections).toEqual([{ comment: 'Permissions too broad' }]));
    await waitFor(() => expect(screen.queryByText(/Submitted by: Cai He/)).not.toBeInTheDocument());
  });

  it('disables the review actions for read-only members', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [pendingAgent],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/agents/1/versions/5', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(5) })),
      http.get('/api/agents/1/versions/6', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(6) })),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));

    // Scope to the diff dialog: the row action behind it is also named "Reject".
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Approve and publish' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Reject' })).toBeDisabled();
  });

  it('shows the load error with a retry when the pending version fails', async () => {
    let attempts = 0;
    server.use(
      http.get('/api/agents', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [pendingAgent],
      })),
      http.get('/api/agents/1/versions', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ id: 5, versionNo: 5, status: 'ONLINE', roleName: 'Frontend Dev', roleCode: 'FRONTEND_DEV', gmtCreate: '2026-07-01' }],
      })),
      http.get('/api/agents/1/versions/5', () => HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(5) })),
      http.get('/api/agents/1/versions/6', () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json({ success: false, code: '14001', message: 'Failed to load the version', traceId: null, data: null }, { status: 500 });
        }
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: versionDetail(6) });
      }),
    );

    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /View changes/ }));

    expect(await screen.findByText('Failed to load the version')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));

    expect(await screen.findByText(/Submitted by: Cai He/)).toBeInTheDocument();
    expect(attempts).toBe(2);
  });
});
