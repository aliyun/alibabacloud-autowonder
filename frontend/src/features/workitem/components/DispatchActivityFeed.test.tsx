import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import * as workitemApi from '../api';
import { DispatchActivityFeed } from './DispatchActivityFeed';

function activityTimeline(dispatchId: number, content: string) {
  return HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    traceId: null,
    data: {
      dispatchId,
      activities: [{
        eventId: `${dispatchId}:1`,
        seq: 1,
        eventTime: '2026-09-02T10:00:00Z',
        eventType: 'agent.message',
        level: 'INFO',
        content,
      }],
    },
  });
}

function deferred<T>() {
  let resolve: (value: T) => void;
  let reject: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return {
    promise,
    resolve: (value: T) => resolve(value),
    reject: (reason?: unknown) => reject(reason),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DispatchActivityFeed', () => {
  it('exposes loading state and activity content with semantic status and list roles', async () => {
    const response = deferred<ReturnType<typeof activityTimeline>>();
    server.use(http.get('/api/dispatches/401/runtime-trace/activities', () => response.promise));

    render(<DispatchActivityFeed dispatchId={401} status="SUCCEEDED" />);

    expect(screen.getByRole('status', { name: 'Loading execution details' })).toBeInTheDocument();

    await act(async () => {
      response.resolve(activityTimeline(401, 'Completed execution message'));
    });

    const section = await screen.findByRole('region', { name: 'Execution details' });
    expect(within(section).getByRole('heading', { name: 'Execution details' })).toBeInTheDocument();
    const list = within(section).getByRole('list', { name: 'Execution details' });
    expect(within(list).getByText('Completed execution message')).not.toHaveAttribute('aria-live');
  });

  it('does not let a previous dispatch response overwrite a newer generation snapshot', async () => {
    const previousResponse = deferred<ReturnType<typeof activityTimeline>>();
    let previousRequests = 0;
    let currentRequests = 0;
    server.use(http.get('/api/dispatches/:dispatchId/runtime-trace/activities', ({ params }) => {
      const dispatchId = Number(params.dispatchId);
      if (dispatchId === 402) {
        previousRequests += 1;
        return previousResponse.promise;
      }
      currentRequests += 1;
      return activityTimeline(403, 'Full snapshot of the current generation');
    }));

    const { rerender } = render(<DispatchActivityFeed dispatchId={402} status="RUNNING" />);
    await waitFor(() => expect(previousRequests).toBe(1));

    rerender(<DispatchActivityFeed dispatchId={403} status="RUNNING" />);

    expect(await screen.findByText('Full snapshot of the current generation')).toBeInTheDocument();
    expect(currentRequests).toBe(1);
    expect(screen.queryByText('Stale snapshot of the old generation')).not.toBeInTheDocument();

    await act(async () => {
      previousResponse.resolve(activityTimeline(402, 'Stale snapshot of the old generation'));
    });

    expect(screen.getByText('Full snapshot of the current generation')).toBeInTheDocument();
    expect(screen.queryByText('Stale snapshot of the old generation')).not.toBeInTheDocument();
  });

  it('aborts a replaced dispatch request and ignores its rejected stale response', async () => {
    const previousResponse = deferred<Awaited<ReturnType<typeof workitemApi.getRuntimeActivities>>>();
    const currentResponse = deferred<Awaited<ReturnType<typeof workitemApi.getRuntimeActivities>>>();
    const signals: AbortSignal[] = [];
    let requests = 0;
    const getRuntimeActivities = vi.spyOn(workitemApi, 'getRuntimeActivities').mockImplementation(
      ((_dispatchId: number | string, signal?: AbortSignal) => {
        const response = requests++ === 0 ? previousResponse : currentResponse;
        if (signal) signals.push(signal);
        return response.promise;
      }) as typeof workitemApi.getRuntimeActivities,
    );

    const { rerender } = render(<DispatchActivityFeed dispatchId={407} status="RUNNING" />);
    expect(getRuntimeActivities).toHaveBeenCalledTimes(1);

    rerender(<DispatchActivityFeed dispatchId={408} status="RUNNING" />);
    expect(getRuntimeActivities).toHaveBeenCalledTimes(2);
    expect(signals[0]).toMatchObject({ aborted: true });
    expect(signals[1]).toMatchObject({ aborted: false });

    await act(async () => {
      currentResponse.resolve({
        dispatchId: 408,
        activities: [{
          eventId: '408:1',
          seq: 1,
          eventTime: '2026-09-02T10:00:00Z',
          eventType: 'agent.message',
          level: 'INFO',
          content: 'Full snapshot of the new dispatch',
        }],
      });
    });
    expect(screen.getByText('Full snapshot of the new dispatch')).toBeInTheDocument();

    await act(async () => {
      previousResponse.reject(new Error('request aborted'));
    });
    expect(screen.getByText('Full snapshot of the new dispatch')).toBeInTheDocument();
    expect(screen.queryByText('Could not load execution details')).not.toBeInTheDocument();
  });

  it('aborts the pending activity request on unmount', () => {
    const pendingResponse = deferred<Awaited<ReturnType<typeof workitemApi.getRuntimeActivities>>>();
    const signals: AbortSignal[] = [];
    vi.spyOn(workitemApi, 'getRuntimeActivities').mockImplementation(
      ((_dispatchId: number | string, signal?: AbortSignal) => {
        if (signal) signals.push(signal);
        return pendingResponse.promise;
      }) as typeof workitemApi.getRuntimeActivities,
    );

    const { unmount } = render(<DispatchActivityFeed dispatchId={411} status="RUNNING" />);
    expect(signals[0]).toMatchObject({ aborted: false });

    unmount();
    expect(signals[0]).toMatchObject({ aborted: true });
  });

  it('aborts an active request before loading the terminal lifecycle of the same dispatch', async () => {
    const pendingResponse = deferred<Awaited<ReturnType<typeof workitemApi.getRuntimeActivities>>>();
    const signals: AbortSignal[] = [];
    let requests = 0;
    vi.spyOn(workitemApi, 'getRuntimeActivities').mockImplementation(
      ((_dispatchId: number | string, signal?: AbortSignal) => {
        if (signal) signals.push(signal);
        return requests++ === 0 ? pendingResponse.promise : Promise.resolve({ dispatchId: 409, activities: [] });
      }) as typeof workitemApi.getRuntimeActivities,
    );

    const { rerender } = render(<DispatchActivityFeed dispatchId={409} status="RUNNING" />);
    rerender(<DispatchActivityFeed dispatchId={409} status="SUCCEEDED" />);
    await act(async () => {});

    expect(signals[0]).toMatchObject({ aborted: true });
    expect(signals[1]).toMatchObject({ aborted: false });
  });

  it('keeps exactly one valid in-flight request across StrictMode remounts', () => {
    const signals: AbortSignal[] = [];
    vi.spyOn(workitemApi, 'getRuntimeActivities').mockImplementation(
      ((_dispatchId: number | string, signal?: AbortSignal) => {
        if (signal) signals.push(signal);
        return new Promise(() => undefined);
      }) as typeof workitemApi.getRuntimeActivities,
    );

    render(
      <StrictMode>
        <DispatchActivityFeed dispatchId={410} status="SUCCEEDED" />
      </StrictMode>,
    );

    expect(signals).toHaveLength(2);
    expect(signals[0]).toMatchObject({ aborted: true });
    expect(signals[1]).toMatchObject({ aborted: false });
    expect(signals.filter((signal) => !signal.aborted)).toHaveLength(1);
  });

  it('polls active snapshots every two seconds and stops polling after becoming terminal', async () => {
    vi.useFakeTimers();
    try {
      let requests = 0;
      const firstRequest = deferred<void>();
      const secondRequest = deferred<void>();
      const terminalRequest = deferred<void>();
      const firstResponse = deferred<ReturnType<typeof activityTimeline>>();
      const secondResponse = deferred<ReturnType<typeof activityTimeline>>();
      const terminalResponse = deferred<ReturnType<typeof activityTimeline>>();
      const requestSignals = [firstRequest, secondRequest, terminalRequest];
      const responses = [firstResponse, secondResponse, terminalResponse];
      server.use(http.get('/api/dispatches/405/runtime-trace/activities', () => {
        const requestIndex = requests++;
        requestSignals[requestIndex]?.resolve(undefined);
        return responses[requestIndex]?.promise ?? activityTimeline(405, 'Snapshot that should not be requested');
      }));

      const { rerender } = render(<DispatchActivityFeed dispatchId={405} status="RUNNING" />);
      await firstRequest.promise;
      await act(async () => {
        firstResponse.resolve(activityTimeline(405, 'Initial full snapshot'));
      });
      expect(screen.getByText('Initial full snapshot')).toBeInTheDocument();
      expect(requests).toBe(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      await secondRequest.promise;
      await act(async () => {
        secondResponse.resolve(activityTimeline(405, 'Full snapshot after polling'));
      });

      expect(screen.getByText('Full snapshot after polling')).toBeInTheDocument();
      expect(screen.queryByText('Initial full snapshot')).not.toBeInTheDocument();
      expect(requests).toBe(2);

      rerender(<DispatchActivityFeed dispatchId={405} status="SUCCEEDED" />);
      await terminalRequest.promise;
      await act(async () => {
        terminalResponse.resolve(activityTimeline(405, 'Terminal full snapshot'));
      });
      expect(screen.getByText('Terminal full snapshot')).toBeInTheDocument();
      expect(requests).toBe(3);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
      });

      expect(requests).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('polls PAUSE_FAILED snapshots every two seconds and stops after cancellation', async () => {
    vi.useFakeTimers();
    try {
      let requests = 0;
      const getRuntimeActivities = vi.spyOn(workitemApi, 'getRuntimeActivities').mockImplementation(() => {
        requests += 1;
        return Promise.resolve({
          dispatchId: 412,
          activities: [{
            eventId: `412:${requests}`,
            seq: requests,
            eventTime: '2026-09-02T10:00:00Z',
            eventType: 'agent.message',
            level: 'INFO' as const,
            content: `Full snapshot ${requests}`,
          }],
        });
      });

      const { rerender } = render(<DispatchActivityFeed dispatchId={412} status="PAUSE_FAILED" />);
      await act(async () => {});

      expect(getRuntimeActivities).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Full snapshot 1')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      expect(getRuntimeActivities).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Full snapshot 2')).toBeInTheDocument();

      rerender(<DispatchActivityFeed dispatchId={412} status="CANCELED" />);
      await act(async () => {});
      expect(getRuntimeActivities).toHaveBeenCalledTimes(3);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(4_000);
      });

      expect(getRuntimeActivities).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for an active request to settle before starting the next polling cadence', async () => {
    vi.useFakeTimers();
    try {
      let requests = 0;
      const initialResponse = deferred<Awaited<ReturnType<typeof workitemApi.getRuntimeActivities>>>();
      const secondResponse = deferred<Awaited<ReturnType<typeof workitemApi.getRuntimeActivities>>>();
      const getRuntimeActivities = vi.spyOn(workitemApi, 'getRuntimeActivities').mockImplementation(() => {
        requests += 1;
        if (requests === 1) return initialResponse.promise;
        if (requests === 2) return secondResponse.promise;
        return Promise.resolve({ dispatchId: 406, activities: [] });
      });

      const { unmount } = render(<DispatchActivityFeed dispatchId={406} status="RUNNING" />);
      expect(getRuntimeActivities).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(getRuntimeActivities).toHaveBeenCalledTimes(1);

      await act(async () => {
        initialResponse.resolve({ dispatchId: 406, activities: [] });
      });
      expect(getRuntimeActivities).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_999);
      });
      expect(getRuntimeActivities).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(getRuntimeActivities).toHaveBeenCalledTimes(2);

      await act(async () => {
        secondResponse.resolve({ dispatchId: 406, activities: [] });
      });
      unmount();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(getRuntimeActivities).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps successful activity content through a terminal refresh failure and retries immediately', async () => {
    let requests = 0;
    server.use(http.get('/api/dispatches/403/runtime-trace/activities', () => {
      requests += 1;
      if (requests === 1) return activityTimeline(403, 'Loaded execution message');
      if (requests === 2) return new HttpResponse(null, { status: 500 });
      return activityTimeline(403, 'Execution message after retry');
    }));

    const { rerender } = render(<DispatchActivityFeed dispatchId={403} status="RUNNING" />);
    expect(await screen.findByText('Loaded execution message')).toBeInTheDocument();

    rerender(<DispatchActivityFeed dispatchId={403} status="SUCCEEDED" />);
    await waitFor(() => expect(requests).toBe(2));

    await screen.findByText('Could not load execution details');
    expect(screen.getByText('Loaded execution message')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load execution details');

    fireEvent.click(screen.getByRole('button', { name: 'Retry execution details' }));
    expect(await screen.findByText('Execution message after retry')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('allows a terminal attempt to retry an initial activity load failure', async () => {
    let requests = 0;
    server.use(http.get('/api/dispatches/404/runtime-trace/activities', () => {
      requests += 1;
      return requests === 1
        ? new HttpResponse(null, { status: 500 })
        : activityTimeline(404, 'Execution message after terminal retry');
    }));

    render(<DispatchActivityFeed dispatchId={404} status="SUCCEEDED" />);

    await screen.findByText('Could not load execution details');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load execution details');
    fireEvent.click(screen.getByRole('button', { name: 'Retry execution details' }));

    expect(await screen.findByText('Execution message after terminal retry')).toBeInTheDocument();
  });
});
