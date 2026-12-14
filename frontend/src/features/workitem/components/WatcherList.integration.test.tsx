import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WatcherList } from './WatcherList';

// WatcherList.test.tsx stubs useWatchers with vi.mock and only verifies render branches;
// here nothing is stubbed: the real useWatchers query runs, verifying it really issues GET /watchers by workitemId,
// writes the cache with the correct queryKey, and sends no request (enabled=false) when workitemId is empty.
function renderList(workitemId: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <WatcherList workitemId={workitemId} />
    </QueryClientProvider>,
  );
  return { queryClient, ...utils };
}

describe('WatcherList (real useWatchers query)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requests the watcher list by workitemId, renders it and writes the cache', async () => {
    const requested: string[] = [];
    server.use(
      http.get('/api/workitems/:workitemId/watchers', ({ params }) => {
        requested.push(String(params.workitemId));
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [
            { userId: 100, name: 'Cai He', displayId: '10000', role: 'HUMAN', roleName: 'Watcher', isAgent: false, online: false, status: '0' },
          ],
        });
      }),
    );

    const { queryClient } = renderList('42');

    expect(await screen.findByText('Cai He')).toBeInTheDocument();
    expect(screen.getByText('Watchers (1)')).toBeInTheDocument();
    expect(screen.getByText('ID 10000')).toBeInTheDocument();
    await waitFor(() => expect(requested).toContain('42'));
    expect(queryClient.getQueryData(['workitem', '42', 'watchers'])).toBeDefined();
  });

  it('sends no request and shows the empty state when workitemId is empty', async () => {
    const requested: string[] = [];
    server.use(
      http.get('/api/workitems/:workitemId/watchers', ({ params }) => {
        requested.push(String(params.workitemId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] });
      }),
    );

    renderList('');

    expect(await screen.findByText('No watchers')).toBeInTheDocument();
    expect(requested).toHaveLength(0);
  });
});
