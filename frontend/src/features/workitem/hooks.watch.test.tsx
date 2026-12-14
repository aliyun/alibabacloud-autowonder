import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { message } from 'antd';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useToggleWatch } from './hooks';

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

// Use a non-auth error code to avoid triggering the client's workspace re-sync logic
function fail(errorMessage: string, code = '10500') {
  return HttpResponse.json({ success: false, code, message: errorMessage, traceId: null, data: null });
}

// useToggleWatch is the watch entry logic shared by the list and detail pages:
// here we run the real hook (no api mock), covering the watch/unwatch HTTP method split,
// the success toast and three cache invalidations, and the two failure copy branches.
describe('useToggleWatch', () => {
  let queryClient: QueryClient;

  function wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    vi.restoreAllMocks();
  });

  it('issues POST /watch when not watched (watch)', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    server.use(
      http.post('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return ok({ workitemId: 42, watched: true, watcherCount: 1 });
      }),
      http.delete('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return ok({ workitemId: 42, watched: false, watcherCount: 0 });
      }),
    );

    const { result } = renderHook(() => useToggleWatch(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 42, watched: false });
    });

    expect(requests).toEqual([{ method: 'POST', url: '/api/workitems/42/watch' }]);
  });

  it('issues DELETE /watch when already watched (unwatch)', async () => {
    const requests: Array<{ method: string; url: string }> = [];
    server.use(
      http.post('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return ok({ workitemId: 42, watched: true, watcherCount: 1 });
      }),
      http.delete('/api/workitems/:id/watch', ({ request }) => {
        requests.push({ method: request.method, url: new URL(request.url).pathname });
        return ok({ workitemId: 42, watched: false, watcherCount: 0 });
      }),
    );

    const { result } = renderHook(() => useToggleWatch(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 42, watched: true });
    });

    expect(requests).toEqual([{ method: 'DELETE', url: '/api/workitems/42/watch' }]);
  });

  it('toasts "Work item watched." on success and invalidates the detail/watchers/list caches', async () => {
    const success = vi.spyOn(message, 'success').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.success>,
    );
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    server.use(
      http.post('/api/workitems/:id/watch', () => ok({ workitemId: 7, watched: true, watcherCount: 2 })),
    );

    const { result } = renderHook(() => useToggleWatch(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 7, watched: false });
    });

    expect(success).toHaveBeenCalledWith('Work item watched.');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workitem', 7] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workitem', 7, 'watchers'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workitems'] });
  });

  it('toasts "Work item unwatched." after unwatching', async () => {
    const success = vi.spyOn(message, 'success').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.success>,
    );
    server.use(
      http.delete('/api/workitems/:id/watch', () => ok({ workitemId: 7, watched: false, watcherCount: 1 })),
    );

    const { result } = renderHook(() => useToggleWatch(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 7, watched: true });
    });

    expect(success).toHaveBeenCalledWith('Work item unwatched.');
  });

  it('toasts the backend error message on failure', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    server.use(http.post('/api/workitems/:id/watch', () => fail('No access permission')));

    const { result } = renderHook(() => useToggleWatch(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 9, watched: false }).catch(() => undefined);
    });

    expect(result.current.isError).toBe(true);
    expect(error).toHaveBeenCalledWith('No access permission');
  });

  it('falls back to the default copy when failure has no backend message', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    server.use(http.post('/api/workitems/:id/watch', () => fail('')));

    const { result } = renderHook(() => useToggleWatch(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 9, watched: false }).catch(() => undefined);
    });

    expect(result.current.isError).toBe(true);
    expect(error).toHaveBeenCalledWith('The operation failed.');
  });
});
