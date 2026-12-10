import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { AccessRequestsPanel } from './AccessRequestsPanel';

const mockRequests = [
  {
    id: 101,
    tenantId: 7,
    requesterId: 2,
    requesterName: 'Zhang San',
    requestedLevel: 'READ_WRITE',
    status: 'PENDING',
    reviewerId: null,
    reviewerName: null,
    rejectReason: null,
    gmtCreate: '2026-08-20T10:30:00',
  },
  {
    id: 102,
    tenantId: 7,
    requesterId: 3,
    requesterName: null,
    requestedLevel: 'ADMIN',
    status: 'PENDING',
    reviewerId: null,
    reviewerName: null,
    rejectReason: null,
    gmtCreate: '2026-08-21T09:00:00',
  },
];

let listRequests = 0;

beforeEach(() => {
  listRequests = 0;
  useAuthStore.getState().clear();
  useAuthStore.getState().setUser({
    id: 1, username: 'admin', email: 'admin@co.com', nickname: 'Administrator',
  });
  useAuthStore.getState().setCurrentWorkspace(
    { id: 7, name: 'Test workspace', description: '' },
    'ADMIN',
  );
  server.use(
    http.get('/api/workspaces/current/access-requests', ({ request }) => {
      listRequests += 1;
      const status = new URL(request.url).searchParams.get('status');
      return HttpResponse.json({
        success: true, code: '0', message: '',
        data: mockRequests.map((r) => ({ ...r, status: status ?? 'PENDING' })),
        traceId: null,
      });
    }),
  );
});

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AccessRequestsPanel />
    </QueryClientProvider>,
  );
}

describe('AccessRequestsPanel', () => {
  it('renders pending requests with requester, level label and submit time', async () => {
    renderPanel();

    expect(await screen.findByText('Zhang San')).toBeInTheDocument();
    expect(screen.getByText('Collaborator')).toBeInTheDocument();
    expect(screen.getByText('Administrator')).toBeInTheDocument();
    expect(screen.getByText('2026/8/20')).toBeInTheDocument();
    expect(screen.getByText('10:30')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Approve' }).length).toBe(2);
    expect(screen.getAllByRole('button', { name: 'Reject' }).length).toBe(2);
    expect(screen.getByText('2 requests')).toBeInTheDocument();
    expect(screen.getByText('Newest first')).toBeInTheDocument();
    expect(screen.getByText('Approvals take effect immediately; rejections can include a reason and the requester keeps their current role.')).toBeInTheDocument();
  });

  it('falls back to the numeric id when requesterName is null', async () => {
    renderPanel();

    expect(await screen.findByText('Zhang San')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('shows an empty state when there are no requests', async () => {
    server.use(
      http.get('/api/workspaces/current/access-requests', () => HttpResponse.json({
        success: true, code: '0', message: '', data: [], traceId: null,
      })),
    );
    renderPanel();

    expect(await screen.findByText('No pending requests')).toBeInTheDocument();
    expect(screen.getByText('New join or access-upgrade requests appear here.')).toBeInTheDocument();
  });

  it('approves a request after the admin gate passes', async () => {
    const user = userEvent.setup();
    const approveHandler = vi.fn();
    server.use(
      http.post('/api/workspaces/current/access-requests/101/approve', () => {
        approveHandler();
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPanel();

    const row = (await screen.findByText('Zhang San')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Approve' }));

    const confirmTitle = await screen.findByText('Approve Zhang San\'s request for “Collaborator”?');
    expect(confirmTitle).toBeInTheDocument();
    expect(screen.getByText('The requester gets this role immediately after approval.')).toBeInTheDocument();
    const popconfirm = confirmTitle.closest('.ant-popconfirm') as HTMLElement;
    await user.click(within(popconfirm).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(approveHandler).toHaveBeenCalledTimes(1));
  });

  it('shows the numeric requester id in the reject dialog when the name is null', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/workspaces/current/access-requests', () => HttpResponse.json({
        success: true, code: '0', message: '', data: [
          { ...mockRequests[1] },
        ], traceId: null,
      })),
    );
    renderPanel();

    const row = (await screen.findByText('3')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Reject' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Reject 3's request for “Administrator”/)).toBeInTheDocument();
    expect(within(dialog).getByText('Rejection reason (optional)', { selector: 'span' })).toBeInTheDocument();
  });

  it('rejects with the typed reason', async () => {
    const user = userEvent.setup();
    const rejectHandler = vi.fn();
    server.use(
      http.post('/api/workspaces/current/access-requests/101/reject', async ({ request }) => {
        rejectHandler(await request.json().catch(() => null));
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPanel();

    const row = (await screen.findByText('Zhang San')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Reject' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'This workspace is limited to internal team members');
    await user.click(within(dialog).getByRole('button', { name: /Confirm rejection/ }));

    await waitFor(() => expect(rejectHandler).toHaveBeenCalledWith({
      reason: 'This workspace is limited to internal team members',
    }));
  });

  it('rejects without a reason when the input is left empty', async () => {
    const user = userEvent.setup();
    const rejectHandler = vi.fn();
    server.use(
      http.post('/api/workspaces/current/access-requests/101/reject', async ({ request }) => {
        rejectHandler(await request.json().catch(() => null));
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPanel();

    const row = (await screen.findByText('Zhang San')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Reject' }));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /Confirm rejection/ }));

    await waitFor(() => expect(rejectHandler).toHaveBeenCalledWith({}));
  });

  it('keeps review actions visible and lets the access command gate non-admin clicks', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace(
      { id: 7, name: 'Test workspace', description: '' },
      'READ_WRITE',
    );
    const approveHandler = vi.fn();
    server.use(
      http.post('/api/workspaces/current/access-requests/101/approve', approveHandler),
      http.post('/api/workspaces/current/access-requests/101/reject', approveHandler),
    );
    renderPanel();

    expect(await screen.findByText('Zhang San')).toBeInTheDocument();
    const row = screen.getByText('Zhang San').closest('tr')!;
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Reject' })).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Reject' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(approveHandler).not.toHaveBeenCalled();
  });

  it('shows a load-failure empty state and retries the list request', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace(
      { id: 7, name: 'Test workspace', description: '' },
      'READ_WRITE',
    );
    server.use(
      http.get('/api/workspaces/current/access-requests', () => {
        listRequests += 1;
        return HttpResponse.json(
          {
            success: false,
            code: '12008',
            message: 'Insufficient workspace access level',
            data: null,
            traceId: null,
          },
          { status: 403 },
        );
      }),
    );
    renderPanel();

    expect(await screen.findByText('Could not load access requests. Try again later.')).toBeInTheDocument();
    expect(screen.getByText('Check your network and try again; contact an administrator if it keeps failing.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(listRequests).toBe(2));
  });

  it('switches the status filter and refetches', async () => {
    const user = userEvent.setup();
    renderPanel();

    expect(await screen.findByText('Zhang San')).toBeInTheDocument();
    expect(listRequests).toBe(1);

    await user.click(screen.getByRole('radio', { name: 'Approved' }).closest('label')!);

    await waitFor(() => expect(listRequests).toBe(2));
  });

  it('shows reviewer and reject reason for reviewed requests', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/workspaces/current/access-requests', ({ request }) => {
        const status = new URL(request.url).searchParams.get('status');
        const base = mockRequests[0];
        const data = status === 'REJECTED'
          ? [{ ...base, status: 'REJECTED', reviewerId: 1, reviewerName: 'Administrator', rejectReason: 'Internal workspace' }]
          : [];
        return HttpResponse.json({ success: true, code: '0', message: '', data, traceId: null });
      }),
    );
    renderPanel();

    expect(await screen.findByText('No pending requests')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Rejected' }).closest('label')!);

    expect(await screen.findByText('Administrator')).toBeInTheDocument();
    expect(screen.getByText('Internal workspace')).toBeInTheDocument();
  });
});
