import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import {
  PENDING_REVIEW_COUNT_QUERY_KEY,
  useAgentPendingReviewCount,
  useAgentSdlcOptions,
  usePendingReviews,
} from './hooks';

function pendingAgent(id: number, name: string) {
  return {
    id,
    name,
    avatarUrl: null,
    status: 'PENDING_REVIEW',
    onlineVersionId: null,
    editingVersionId: 5,
    latestVersionNo: 2,
    version: 1,
    gmtCreate: '2026-07-01',
  };
}

function jsonOk(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', data, traceId: null });
}

// Matches the App.tsx global defaults; the tests are driven only by the hook's own refresh policy
function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false } },
  });
}

function makeWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

async function flushAsync() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe('Cache consistency between the review badge and the pending review list', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('when the badge cache lags the list, a list refresh makes the badge refetch the server truth', async () => {
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(0);
      }),
    );
    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    await waitFor(() => expect(badge.result.current.data).toBe(0));

    // A new pending agent appears in the background: the list can see it, and only now does the badge return the new value
    let listCalls = 0;
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk([pendingAgent(1, 'PendingBot')]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(1);
      }),
    );

    const list = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toHaveLength(1));
    await waitFor(() => expect(badge.result.current.data).toBe(1));

    await flushAsync();
    expect(listCalls).toBe(1);
    expect(countCalls).toBe(2);
  });

  it('when the badge cache has a value but the list has no pending items, the badge syncs to zero', async () => {
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(1);
      }),
    );
    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    await waitFor(() => expect(badge.result.current.data).toBe(1));

    // After another member/MCP approves, both the list and badge endpoints should return empty
    server.use(
      http.get('/api/agents', () => jsonOk([])),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(0);
      }),
    );

    const list = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toEqual([]));
    await waitFor(() => expect(badge.result.current.data).toBe(0));

    await flushAsync();
    expect(countCalls).toBe(2);
  });

  it('no extra requests when the list and badge agree', async () => {
    let listCalls = 0;
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk([pendingAgent(1, 'A'), pendingAgent(2, 'B')]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(2);
      }),
    );

    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    const list = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toHaveLength(2));
    await waitFor(() => expect(badge.result.current.data).toBe(2));

    await flushAsync();
    expect(listCalls).toBe(1);
    expect(countCalls).toBe(1);
    expect(client.getQueryData(PENDING_REVIEW_COUNT_QUERY_KEY)).toBe(2);
  });

  it('both list and badge refetch the latest data when the window regains focus', async () => {
    let listCalls = 0;
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk([]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(0);
      }),
    );

    const list = renderHook(() => usePendingReviews(), { wrapper });
    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toEqual([]));
    await waitFor(() => expect(badge.result.current.data).toBe(0));
    expect(listCalls).toBe(1);
    expect(countCalls).toBe(1);

    act(() => {
      focusManager.setFocused(false);
    });
    act(() => {
      focusManager.setFocused(true);
    });

    await waitFor(() => expect(listCalls).toBe(2));
    await waitFor(() => expect(countCalls).toBe(2));

    await flushAsync();
    expect(listCalls).toBe(2);
    expect(countCalls).toBe(2);
  });

  it('the review list refetches on every mount instead of hitting the stale cache', async () => {
    let listCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk(listCalls === 1 ? [] : [pendingAgent(9, 'LaterBot')]);
      }),
    );

    const first = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(first.result.current.data).toEqual([]));
    first.unmount();

    const second = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(second.result.current.data).toHaveLength(1));

    await flushAsync();
    expect(listCalls).toBe(2);
  });

  it('when a badge refresh changes the value and disagrees with the list, the list refetches the server truth', async () => {
    let listCalls = 0;
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk([]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(0);
      }),
    );

    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    await waitFor(() => expect(badge.result.current.data).toBe(0));
    const list = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toEqual([]));

    // A new pending agent appears in the background: the badge polling sees the new value first while the list still holds the stale cache
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk([pendingAgent(11, 'PollBot')]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(1);
      }),
    );

    await act(async () => {
      await badge.result.current.refetch();
    });

    await waitFor(() => expect(list.result.current.data).toHaveLength(1));
    await waitFor(() => expect(badge.result.current.data).toBe(1));

    await flushAsync();
    expect(listCalls).toBe(2);
    expect(countCalls).toBe(2);
  });

  it('when the badge value is unchanged, a list refresh does not trigger extra requests in reverse', async () => {
    let listCalls = 0;
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        const name = listCalls === 1 ? 'AlphaBot' : 'BetaBot';
        return jsonOk([pendingAgent(12, name)]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(1);
      }),
    );

    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    const list = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(badge.result.current.data).toBe(1));
    await waitFor(() => expect(list.result.current.data).toHaveLength(1));

    await act(async () => {
      await list.result.current.refetch();
    });
    await waitFor(() => expect(list.result.current.data?.[0]?.name).toBe('BetaBot'));

    await flushAsync();
    expect(listCalls).toBe(2);
    expect(countCalls).toBe(1);
  });

  it('a first badge load that disagrees with the list does not trigger a list refresh', async () => {
    let listCalls = 0;
    let countCalls = 0;
    const client = makeClient();
    const wrapper = makeWrapper(client);
    server.use(
      http.get('/api/agents', () => {
        listCalls += 1;
        return jsonOk([pendingAgent(13, 'CachedBot')]);
      }),
      http.get('/api/agents/reviews/count', () => {
        countCalls += 1;
        return jsonOk(2);
      }),
    );

    const list = renderHook(() => usePendingReviews(), { wrapper });
    await waitFor(() => expect(list.result.current.data).toHaveLength(1));

    const badge = renderHook(() => useAgentPendingReviewCount(), { wrapper });
    await waitFor(() => expect(badge.result.current.data).toBe(2));

    await flushAsync();
    expect(listCalls).toBe(1);
    expect(countCalls).toBe(1);
  });
});


describe('Agent workflow options', () => {
  function sdlcRow(id: string, name: string, status: string) {
    return {
      id, name, description: '', workType: null, status, isDefault: 0,
      entryStepId: null, version: 1, gmtCreate: '2026-10-29', steps: [],
    };
  }

  it('maps every workflow with its translated status label', async () => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    server.use(http.get('/api/sdlcs', () => jsonOk([
      sdlcRow('4', 'User workflow', 'ENABLED'),
      sdlcRow('5', 'Draft workflow', 'DRAFT'),
    ])));

    const { result } = renderHook(() => useAgentSdlcOptions(), { wrapper: makeWrapper(makeClient()) });

    await waitFor(() => expect(result.current.options).toHaveLength(2));
    expect(result.current.options[0]).toEqual({ value: 4, name: 'User workflow', status: 'ENABLED', label: 'User workflow (Enabled)' });
    expect(result.current.options[1].label).toBe('Draft workflow (Draft)');
    expect(result.current.isError).toBe(false);
  });

  it('does not request options without a current workspace', async () => {
    useAuthStore.getState().clear();
    let calls = 0;
    server.use(http.get('/api/sdlcs', () => { calls += 1; return jsonOk([]); }));

    const { result } = renderHook(() => useAgentSdlcOptions(), { wrapper: makeWrapper(makeClient()) });
    await flushAsync();

    expect(calls).toBe(0);
    expect(result.current.options).toEqual([]);
    expect(result.current.isLoading).toBe(false);
  });

  it('reports a load failure so the page can offer a retry', async () => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    server.use(http.get('/api/sdlcs', () =>
      HttpResponse.json({ success: false, code: '500', message: 'boom' }, { status: 500 })));

    const { result } = renderHook(() => useAgentSdlcOptions(), { wrapper: makeWrapper(makeClient()) });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.options).toEqual([]);
  });
});
