import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { PlatformAgentStatusNotice } from './PlatformAgentStatusNotice';

let requestCount = 0;

function mockStatus(data: Record<string, unknown>) {
  server.use(
    http.get('/api/platform-agent/status', () => {
      requestCount += 1;
      return HttpResponse.json({
        success: true, code: '0', message: '', data, traceId: null,
      });
    }),
  );
}

function renderNotice() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PlatformAgentStatusNotice />
      <div>Page content</div>
    </QueryClientProvider>,
  );
}

function enterWorkspaceAs(accessLevel: 'ADMIN' | 'READ_WRITE' | 'READ_ONLY') {
  useAuthStore.getState().setCurrentWorkspace(
    { id: 7, name: 'Nebula Workshop', description: '' },
    accessLevel,
  );
}

describe('PlatformAgentStatusNotice', () => {
  beforeEach(() => {
    requestCount = 0;
    useAuthStore.getState().clear();
  });

  it('does not query or render for non-admin members', async () => {
    mockStatus({ state: 'NOT_CONFIGURED', agentId: 11, executorCount: 0, onlineExecutorCount: 0 });
    enterWorkspaceAs('READ_WRITE');

    renderNotice();
    await screen.findByText('Page content');

    expect(requestCount).toBe(0);
    expect(document.querySelector('.ant-alert')).toBeNull();
  });

  it('stays hidden when the platform agent has an online executor', async () => {
    mockStatus({ state: 'OK', agentId: 11, executorCount: 1, onlineExecutorCount: 1 });
    enterWorkspaceAs('ADMIN');

    renderNotice();
    await waitFor(() => expect(requestCount).toBe(1));

    expect(document.querySelector('.ant-alert')).toBeNull();
  });

  it('shows the missing-executor reason on the executor page', async () => {
    mockStatus({ state: 'NOT_CONFIGURED', agentId: 11, executorCount: 0, onlineExecutorCount: 0 });
    enterWorkspaceAs('ADMIN');

    renderNotice();

    expect(await screen.findByText('Consider setting up the Chief of Staff platform agent')).toBeInTheDocument();
    // Uses the shared NoticeTip: title + one-line purpose description, keeping the generic message-tip style.
    expect(document.querySelector('.aw-notice-tip')).not.toBeNull();
    expect(screen.getByText('With an executor configured and started, Chief picks up work items, breaks down requirements, and coordinates agents to deliver.')).toBeInTheDocument();
  });

  it('shows the offline reason on the executor page', async () => {
    mockStatus({ state: 'OFFLINE', agentId: 11, executorCount: 2, onlineExecutorCount: 0 });
    enterWorkspaceAs('ADMIN');

    renderNotice();

    expect(await screen.findByText('All executors for the Chief of Staff platform agent are offline')).toBeInTheDocument();
    expect(screen.getByText('Restart an executor to resume automatic intake and collaborative delivery.')).toBeInTheDocument();
  });
});
