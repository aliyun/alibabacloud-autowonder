import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import type { ReactNode } from 'react';
import { createElement } from 'react';
import {
  useClarificationEvents,
  useTurnEvents,
  useReplyElicitation,
  assembleTurnEvents,
  hasPersistedReplyForTurn,
  findPairedInboundTurnId,
  useClarificationConversation,
  useLatestClarificationConversation,
  isClarificationReplyingStatus,
  clarificationConversationRefetchInterval,
  clarificationQueryRetry,
  isClarificationNonRetryableError,
  CLARIFICATION_PROCESSING_POLL_MS,
  CLARIFICATION_QUERY_MAX_RETRY,
  type StreamedEvent,
} from './hooks';
import { ApiError, ErrorCodes } from '@/shared/types/common';
import * as api from './api';
import type { ConversationRealtimeEvent } from './types';

type RealtimeCallback = (event: { type: string; payload: unknown }) => void;

let capturedCallback: RealtimeCallback | null = null;
let capturedReconnect: (() => void) | undefined;

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: (_channel: unknown, opts: { onEvent: RealtimeCallback; onReconnect?: () => void }) => {
    capturedCallback = opts.onEvent;
    capturedReconnect = opts.onReconnect;
  },
}));

// Stub only the one function the polling-fallback case needs to count: replacing the whole module would make the other api functions
// undefined, and cases relying on real msw requests would silently send nothing (showing up as an assertion 0 !== 1).
vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return { ...actual, getClarificationConversation: vi.fn() };
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

function makeEvent(turnId: number, eventSeq: number, eventType: string, content?: string): ConversationRealtimeEvent {
  return {
    conversationId: 1,
    turnId,
    eventSeq,
    eventType,
    payload: content != null
      ? eventType === 'status'
        ? { type: eventType, status: content }
        : { type: eventType, content }
      : null,
  };
}

function emitTurnEvent(cb: RealtimeCallback, ev: ConversationRealtimeEvent) {
  cb({ type: 'CONVERSATION_TURN_EVENT', payload: ev });
}

describe('useClarificationEvents', () => {
  beforeEach(() => {
    capturedCallback = null;
  });

  const SUMMARY_URL = '/api/workitems/100/clarification-conversations/:conversationId/turns/10/event-summaries';

  function summaryItem(over: Record<string, unknown> = {}) {
    return {
      eventId: 11, eventType: 'thinking', dispatchAttempt: 1, eventSeq: 1,
      occurredAt: '2026-01-01T00:00:00Z', state: 'READY', truncated: false,
      detailAvailable: false, summary: null, contentLength: 10, totalSegments: 1,
      payload: JSON.stringify({ type: 'thinking', content: 'Recovered analysis' }), ...over,
    };
  }

  function summaryPage(items: unknown[], over: Record<string, unknown> = {}) {
    return {
      items, nextCursor: null, hasMore: false, preparationStatus: 'READY',
      projectionVersion: 'v1', pendingCount: 0, failedCount: 0, retryAfterMs: null,
      publicationWatermark: null, ...over,
    };
  }

  function ok(data: unknown) {
    return HttpResponse.json({ success: true, code: '0', data });
  }

  it('restores persisted process events from the summary feed without a websocket frame', async () => {
    server.use(http.get(SUMMARY_URL, () => ok(summaryPage([summaryItem()]))));
    const { result } = renderHook(() => useClarificationEvents('100', 1, 10), { wrapper });
    await waitFor(() => expect(result.current.timeline.some(node => node.text === 'Recovered analysis')).toBe(true));
    act(() => emitTurnEvent(capturedCallback!, { ...makeEvent(10, 1, 'thinking', 'Recovered analysis'), dispatchAttempt: 1 }));
    // The same logical event arrives once via the feed and once via the realtime channel; after merging there is still only one process node.
    expect(result.current.timeline.filter(node => node.kind === 'thinking')).toHaveLength(1);
  });

  it('keeps reading from the saved publication cursor across ticks instead of resetting to zero', async () => {
    const cursors: (string | null)[] = [];
    server.use(http.get(SUMMARY_URL, ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      cursors.push(cursor);
      if (cursor === null) {
        return ok(summaryPage([summaryItem({ eventId: 11, eventSeq: 1 })],
          { nextCursor: 1, hasMore: true, preparationStatus: 'PREPARING', pendingCount: 1 }));
      }
      if (cursor === '1') {
        return ok(summaryPage([summaryItem({
          eventId: 12, eventSeq: 2, eventType: 'text',
          payload: JSON.stringify({ type: 'text', content: 'second' }),
        })], { nextCursor: 2, publicationWatermark: 2 }));
      }
      return ok(summaryPage([], { nextCursor: 2 }));
    }));
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useClarificationEvents('100', 1, 10), { wrapper });
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(cursors).toEqual([null, '1']);
      await act(async () => { await vi.advanceTimersByTimeAsync(3_500); });
      // The second tick continues from the already-read cursor 2 instead of pulling the first page from scratch.
      expect(cursors).toEqual([null, '1', '2']);
      expect(result.current.streamedText).toBe('second');
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('reconnect catch-up resumes from the cursor instead of replaying from the first page', async () => {
    const cursors: (string | null)[] = [];
    server.use(http.get(SUMMARY_URL, ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      cursors.push(cursor);
      if (cursor === null) {
        return ok(summaryPage([summaryItem({
          eventId: 11, eventSeq: 1, eventType: 'text',
          payload: JSON.stringify({ type: 'text', content: 'first' }),
        })], { nextCursor: 1, publicationWatermark: 1 }));
      }
      return ok(summaryPage([summaryItem({
        eventId: 12, eventSeq: 2, eventType: 'text',
        payload: JSON.stringify({ type: 'text', content: 'second' }),
      })], { nextCursor: 2, publicationWatermark: 2 }));
    }));
    const { result } = renderHook(() => useClarificationEvents('100', 1, 10), { wrapper });
    await waitFor(() => expect(result.current.streamedText).toBe('first'));

    act(() => { capturedReconnect?.(); });

    await waitFor(() => expect(result.current.streamedText).toBe('firstsecond'));
    expect(cursors).toEqual([null, '1']);
  });

  it('stops reading after a permission denial and does not retry on reconnect', async () => {
    let calls = 0;
    server.use(http.get(SUMMARY_URL, () => {
      calls++;
      return HttpResponse.json({
        success: false, code: ErrorCodes.NO_PERMISSION, message: 'not accessible',
      });
    }));
    const { result } = renderHook(() => useClarificationEvents('100', 1, 10), { wrapper });
    await waitFor(() => expect(calls).toBe(1));
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    act(() => { capturedReconnect?.(); });
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    expect(calls).toBe(1);
    expect(result.current.timeline).toEqual([]);
    expect(result.current.detailsError).toBe(true);
  });

  it('keeps compensating the finished turn until the published tail arrives', async () => {
    let tailPublished = false;
    server.use(http.get(SUMMARY_URL, () => ok(tailPublished
      ? summaryPage([summaryItem({
        eventId: 12, eventSeq: 2, eventType: 'text',
        payload: JSON.stringify({ type: 'text', content: 'tail' }),
      })], { nextCursor: 2, preparationStatus: 'READY', publicationWatermark: 2 })
      : summaryPage([], { preparationStatus: 'PARTIAL', pendingCount: 1, retryAfterMs: 3000 }))));
    vi.useFakeTimers();
    const { result, rerender, unmount } = renderHook(
      ({ ptid }: { ptid: number | null }) => useClarificationEvents('100', 1, ptid),
      { wrapper, initialProps: { ptid: 10 as number | null } },
    );
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(result.current.streamedText).toBe('');

      // The terminal state arrives first (processingTurnId cleared); the tail is published slightly later.
      rerender({ ptid: null });
      tailPublished = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(3_500); });
      expect(result.current.streamedText).toBe('tail');
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it('discards an in-flight page for a conversation the user already left', async () => {
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>(r => { started = r; });
    server.use(http.get(SUMMARY_URL, async ({ request }) => {
      const conversationId = new URL(request.url).pathname.split('/')[5];
      if (conversationId === '1') {
        started();
        await new Promise<void>(r => { release = r; });
        return ok(summaryPage([summaryItem({
          eventId: 11, eventSeq: 1, eventType: 'text',
          payload: JSON.stringify({ type: 'text', content: 'old conversation' }),
        })]));
      }
      return ok(summaryPage([]));
    }));
    const { result, rerender } = renderHook(
      ({ conversationId }) => useClarificationEvents('100', conversationId, 10),
      { wrapper, initialProps: { conversationId: 1 } },
    );
    await entered;
    rerender({ conversationId: 2 });
    await act(async () => { release(); await new Promise(r => setTimeout(r, 30)); });
    expect(result.current.streamedEvents.every(event => event.turnId === 10)).toBe(true);
    expect(result.current.streamedText).not.toContain('old conversation');
  });

  it('falls back to the latest turn when processingTurnId is null', async () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, null),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'thinking', 'thinking text'));
      emitTurnEvent(capturedCallback!, makeEvent(20, 1, 'text', 'answer text'));
    });

    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(1));
    expect(result.current.streamedEvents[0].turnId).toBe(20);
  });

  it('does not concatenate text across turns when no turn is processing (workitem 50720)', async () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, null),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'First-round reply'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'status', 'completed'));
      emitTurnEvent(capturedCallback!, makeEvent(20, 1, 'text', 'Second-round reply'));
      emitTurnEvent(capturedCallback!, makeEvent(20, 2, 'status', 'completed'));
    });

    await waitFor(() => expect(result.current.streamedText).toBe('Second-round reply'));
    expect(result.current.streamedText).not.toContain('First-round reply');
  });

  it('keeps scoping to the latest turn after a later turn starts streaming', async () => {
    const { result, rerender } = renderHook(
      ({ ptid }: { ptid: number | null | undefined }) => useClarificationEvents('100', 1, ptid),
      { wrapper, initialProps: { ptid: 10 as number | null | undefined } },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'old answer'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'status', 'completed'));
    });

    rerender({ ptid: null });

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(20, 1, 'text', 'new answer'));
    });

    await waitFor(() => expect(result.current.streamedText).toBe('new answer'));
  });

  it('resetStreamedEvents clears accumulated events and derived state', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, null),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'answer'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'status', 'completed'));
    });

    expect(result.current.streamedTurnTerminated).toBe(true);

    act(() => {
      result.current.resetStreamedEvents();
    });

    expect(result.current.streamedEvents).toHaveLength(0);
    expect(result.current.streamedText).toBe('');
    expect(result.current.streamedTurnTerminated).toBe(false);
    expect(result.current.lastEventSeq).toBe(0);
  });

  it('does not re-add events already seen before a reset', async () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, null),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'answer'));
    });

    act(() => {
      result.current.resetStreamedEvents();
    });

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'answer'));
    });

    // The seen-set is cleared along with the reset, so a re-pushed identical event is accepted as new;
    // the real pipeline never re-pushes though; here we only verify that accumulation continues normally after a reset.
    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(1));
  });

  it('filters events to only the current processingTurnId', async () => {
    const { result, rerender } = renderHook(
      ({ ptid }: { ptid: number | null | undefined }) => useClarificationEvents('100', 1, ptid),
      { wrapper, initialProps: { ptid: null as number | null | undefined } },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'thinking', 'old thinking'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'text', 'old answer'));
    });

    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(2));

    rerender({ ptid: 20 });

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(20, 1, 'thinking', 'new thinking'));
      emitTurnEvent(capturedCallback!, makeEvent(20, 2, 'text', 'new answer'));
    });

    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(2));
    expect(result.current.streamedEvents.every((e: StreamedEvent) => e.turnId === 20)).toBe(true);
  });

  it('shows empty events when processingTurnId does not match any accumulated events', async () => {
    const { result, rerender } = renderHook(
      ({ ptid }: { ptid: number | null | undefined }) => useClarificationEvents('100', 1, ptid),
      { wrapper, initialProps: { ptid: 10 as number | null | undefined } },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'thinking', 'turn 10'));
    });

    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(1));

    rerender({ ptid: 20 });

    expect(result.current.streamedEvents).toHaveLength(0);
  });

  it('resets events when conversationId changes', async () => {
    const { result, rerender } = renderHook(
      ({ convId }: { convId: number | null }) => useClarificationEvents('100', convId, null),
      { wrapper, initialProps: { convId: 1 as number | null } },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'hello'));
    });

    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(1));

    rerender({ convId: 2 });

    expect(result.current.streamedEvents).toHaveLength(0);
  });

  it('coalesces pending events by turnId:eventSeq before a display frame', async () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, null),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'first'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'duplicate'));
    });

    await waitFor(() => expect(result.current.streamedEvents).toHaveLength(1));
    expect(result.current.streamedEvents[0].payload?.content).toBe('duplicate');
  });

  it('keeps different attempts with the same sequence in realtime', async () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, null), { wrapper });
    act(() => {
      emitTurnEvent(capturedCallback!, { ...makeEvent(10, 1, 'text', 'first'), dispatchAttempt: 1 });
      emitTurnEvent(capturedCallback!, { ...makeEvent(10, 1, 'text', 'resumed'), dispatchAttempt: 2 });
    });
    await waitFor(() => expect(result.current.streamedEvents.map(e => e.payload?.content)).toEqual(['first', 'resumed']));
  });

  it('uses only the current attempt for text and completion while preserving prior timeline', async () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, 10), { wrapper });
    act(() => {
      emitTurnEvent(capturedCallback!, { ...makeEvent(10, 1, 'text', 'old'), dispatchAttempt: 1 });
      emitTurnEvent(capturedCallback!, { ...makeEvent(10, 2, 'status'), dispatchAttempt: 1, payload: { type: 'status', status: 'completed' } });
      emitTurnEvent(capturedCallback!, { ...makeEvent(10, 1, 'text', 'new'), dispatchAttempt: 2 });
    });
    await waitFor(() => expect(result.current.streamedText).toBe('new'));
    expect(result.current.streamedTurnTerminated).toBe(false);
    expect(result.current.streamedEvents).toHaveLength(3);
  });

  it('ignores non-CONVERSATION_TURN_EVENT events', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, null),
      { wrapper },
    );

    act(() => {
      capturedCallback!({ type: 'SOME_OTHER_EVENT', payload: makeEvent(10, 1, 'text', 'ignored') });
    });

    expect(result.current.streamedEvents).toHaveLength(0);
  });

  it('derives streamedText from text events in visibleEvents', async () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'thinking', 'internal thought'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'text', 'Hello '));
      emitTurnEvent(capturedCallback!, makeEvent(10, 3, 'text', 'world'));
    });

    await waitFor(() => expect(result.current.streamedText).toBe('Hello world'));
  });

  it('streamedText is empty when no text events exist', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'thinking', 'just thinking'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'tool_use'));
    });

    expect(result.current.streamedText).toBe('');
  });

  it('marks the current streamed turn complete as soon as its completed status event arrives', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'final answer'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'status', 'completed'));
    });

    expect(result.current.streamedTurnCompleted).toBe(true);
  });

  it('marks the streamed turn canceled on a canceled status event', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'partial answer'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'status', 'canceled'));
    });

    expect(result.current.streamedTurnCanceled).toBe(true);
    expect(result.current.streamedTurnTerminated).toBe(true);
    expect(result.current.streamedTurnCompleted).toBe(false);
  });

  it('treats a failed status event as terminal too', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'status', 'failed'));
    });

    expect(result.current.streamedTurnTerminated).toBe(true);
    expect(result.current.streamedTurnCanceled).toBe(false);
  });

  it('is not terminated while only streaming events arrived', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'text', 'still typing'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'thinking', 'hmm'));
    });

    expect(result.current.streamedTurnTerminated).toBe(false);
    expect(result.current.streamedTurnCanceled).toBe(false);
  });

  it('schedules retry invalidations on status event', () => {
    vi.useFakeTimers();
    const invalidateSpy = vi.fn();
    function wrapperWithSpy({ children }: { children: ReactNode }) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      vi.spyOn(client, 'invalidateQueries').mockImplementation(invalidateSpy);
      return createElement(QueryClientProvider, { client }, children);
    }

    renderHook(
      () => useClarificationEvents('100', 1, 10),
      { wrapper: wrapperWithSpy },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 5, 'status'));
    });

    expect(invalidateSpy).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(1500); });
    expect(invalidateSpy).toHaveBeenCalledTimes(1);

    act(() => { vi.advanceTimersByTime(2500); });
    expect(invalidateSpy).toHaveBeenCalledTimes(2);

    act(() => { vi.advanceTimersByTime(3000); });
    expect(invalidateSpy).toHaveBeenCalledTimes(3);

    vi.useRealTimers();
  });
});

describe('useClarificationEvents timeline and command snapshot', () => {
  beforeEach(() => {
    capturedCallback = null;
  });

  it('exposes an eventSeq-ordered timeline instead of type-bucketed text', async () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, 10), { wrapper });

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(10, 2, 'text', 'Answer'));
      emitTurnEvent(capturedCallback!, makeEvent(10, 1, 'thinking', 'Thinking first'));
      emitTurnEvent(capturedCallback!, {
        conversationId: 1, turnId: 10, eventSeq: 3, eventType: 'acp_plan',
        payload: { type: 'acp_plan', data: { entries: [{ content: 'Write tests', priority: 'high', status: 'pending' }] } },
      });
    });

    await waitFor(() => expect(result.current.timeline.map((n) => n.kind)).toEqual(['thinking', 'text', 'plan']));
    expect(result.current.timeline[2].plan?.entries).toHaveLength(1);
  });

  // Slash commands are a conversation-level capability; candidates must not be lost just because the turn switches.
  it('keeps the latest command snapshot across turn boundaries', () => {
    const { result, rerender } = renderHook(
      ({ ptid }: { ptid: number | null }) => useClarificationEvents('100', 1, ptid),
      { wrapper, initialProps: { ptid: 10 as number | null } },
    );

    expect(result.current.availableCommands).toBeNull();

    act(() => {
      emitTurnEvent(capturedCallback!, {
        conversationId: 1, turnId: 10, eventSeq: 1, eventType: 'acp_commands',
        payload: { type: 'acp_commands', data: { availableCommands: [{ name: 'quest', description: 'Questionnaire' }] } },
      });
    });

    expect(result.current.availableCommands).toEqual([{ name: 'quest', description: 'Questionnaire' }]);

    rerender({ ptid: 20 });
    expect(result.current.availableCommands).toEqual([{ name: 'quest', description: 'Questionnaire' }]);
  });

  // Fix #2 guardrail: server-pushed acp_commands carry turnId:0; once appended to the turn event stream,
  // without a processingTurnId (the normal submit → refetch-window case) targetTurnId becomes 0 and this round's body
  // and timeline are all filtered away. Commands must live in separate durable state and never enter the event stream.
  it('never appends a turnId:0 acp_commands push to the turn event stream', async () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, null), { wrapper });

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(5, 1, 'text', 'This round reply body'));
    });
    await waitFor(() => expect(result.current.streamedText).toBe('This round reply body'));

    act(() => {
      emitTurnEvent(capturedCallback!, {
        conversationId: 1, turnId: 0, eventSeq: 0, eventType: 'acp_commands',
        payload: { type: 'acp_commands', data: { availableCommands: [{ name: 'quest' }] } },
      });
    });

    // The commands entered durable state
    expect(result.current.availableCommands).toEqual([{ name: 'quest' }]);
    // But the event stream/timeline shows no trace of them: no new turn 0 node, and the body is not filtered away
    expect(result.current.streamedEvents.map((e) => e.turnId)).toEqual([5]);
    expect(result.current.streamedEvents.some((e) => e.eventType === 'acp_commands')).toBe(false);
    expect(result.current.streamedTurnId).toBe(5);
    expect(result.current.streamedText).toBe('This round reply body');
    expect(result.current.timeline.map((n) => n.kind)).toEqual(['text']);

    // acp_commands from a real turn (turnId non-zero) also stay out of the event stream
    act(() => {
      emitTurnEvent(capturedCallback!, {
        conversationId: 1, turnId: 5, eventSeq: 2, eventType: 'acp_commands',
        payload: { type: 'acp_commands', data: { availableCommands: [{ name: 'commit' }] } },
      });
    });

    expect(result.current.availableCommands).toEqual([{ name: 'commit' }]);
    expect(result.current.streamedEvents).toHaveLength(1);
    expect(result.current.timeline.map((n) => n.kind)).toEqual(['text']);
    expect(result.current.streamedText).toBe('This round reply body');
  });

  // Fix #3 guardrail: not reported (null) and reported as an empty list ([]) are two different things:
  // the former should use the conversation-detail snapshot seed, the latter is the executor's authoritative conclusion (there simply are no candidates).
  it('distinguishes unset commands from an empty reported set', () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, null), { wrapper });

    expect(result.current.availableCommands).toBeNull();

    act(() => {
      emitTurnEvent(capturedCallback!, {
        conversationId: 1, turnId: 0, eventSeq: 0, eventType: 'acp_commands',
        payload: { type: 'acp_commands', data: { availableCommands: [] } },
      });
    });

    expect(result.current.availableCommands).toEqual([]);
  });

  // Command state is conversation-level durable state: resetStreamedEvents, triggered when each round's stream is persisted, must not clear it too,
  // otherwise `/` would already have no candidates by the time the input is usable (the core regression of this fix).
  it('keeps the command snapshot alive after resetStreamedEvents (conversation-level durable)', () => {
    const { result } = renderHook(
      () => useClarificationEvents('100', 7, null),
      { wrapper },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, {
        conversationId: 7, turnId: 1, eventSeq: 1, eventType: 'acp_commands',
        payload: { type: 'acp_commands', data: { availableCommands: [{ name: 'quest' }] } },
      });
    });

    expect(result.current.availableCommands).toEqual([{ name: 'quest' }]);

    act(() => {
      result.current.resetStreamedEvents();
    });

    expect(result.current.availableCommands).toEqual([{ name: 'quest' }]);
  });

  // Conversation-level durable ≠ permanent: switching conversations must fully clear the previous conversation's command state,
  // and clear it to "not reported" (null), so it falls back to the snapshot seed instead of suppressing the seed.
  it('resets command state when switching conversations', () => {
    const { result, rerender } = renderHook(
      ({ cid }: { cid: number | null }) => useClarificationEvents('100', cid, null),
      { wrapper, initialProps: { cid: 7 as number | null } },
    );

    act(() => {
      emitTurnEvent(capturedCallback!, {
        conversationId: 7, turnId: 1, eventSeq: 1, eventType: 'acp_commands',
        payload: { type: 'acp_commands', data: { availableCommands: [{ name: 'quest' }] } },
      });
    });

    expect(result.current.availableCommands).toHaveLength(1);

    rerender({ cid: 8 });

    expect(result.current.availableCommands).toBeNull();
  });

  it('reports the streamed turn id so the panel can match persisted replies', async () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, null), { wrapper });

    expect(result.current.streamedTurnId).toBeNull();

    act(() => {
      emitTurnEvent(capturedCallback!, makeEvent(42, 1, 'text', 'hi'));
    });

    await waitFor(() => expect(result.current.streamedTurnId).toBe(42));
  });

  it('prefers the processing turn id over the last streamed event', () => {
    const { result } = renderHook(() => useClarificationEvents('100', 1, 7), { wrapper });
    expect(result.current.streamedTurnId).toBe(7);
  });
});

describe('hasPersistedReplyForTurn', () => {
  const turn = (id: number, direction: string, status: string) => ({ id, direction, status });

  // F25: the old check used plain text equality (turn.content === streamedText). After non-text events were introduced,
  // the persisted body and the streamed text are no longer character-for-character identical, which was misjudged as "not persisted yet" and produced an extra duplicate bubble.
  it('detects the persisted reply by turn id and terminal status, not by text equality', () => {
    const turns = [turn(3, 'INBOUND', 'COMPLETED'), turn(4, 'OUTBOUND', 'COMPLETED')];
    expect(hasPersistedReplyForTurn(turns, 3)).toBe(true);
  });

  it('accepts every terminal status the backend can persist', () => {
    for (const status of ['COMPLETED', 'SUCCESS', 'CANCELED', 'FAILED', 'completed']) {
      expect(hasPersistedReplyForTurn([turn(4, 'OUT', status)], 3)).toBe(true);
    }
  });

  it('is false while the reply turn is still being written', () => {
    expect(hasPersistedReplyForTurn([turn(4, 'OUTBOUND', 'PROCESSING')], 3)).toBe(false);
  });

  it('ignores user turns and replies that belong to an earlier turn', () => {
    expect(hasPersistedReplyForTurn([turn(4, 'INBOUND', 'COMPLETED')], 3)).toBe(false);
    expect(hasPersistedReplyForTurn([turn(2, 'OUTBOUND', 'COMPLETED')], 3)).toBe(false);
    expect(hasPersistedReplyForTurn([turn(3, 'OUTBOUND', 'COMPLETED')], 3)).toBe(false);
  });

  it('is false without a streamed turn to compare against', () => {
    expect(hasPersistedReplyForTurn([turn(4, 'OUTBOUND', 'COMPLETED')], null)).toBe(false);
    expect(hasPersistedReplyForTurn([], 3)).toBe(false);
  });
});

describe('findPairedInboundTurnId', () => {
  const turn = (id: number, direction: string) => ({ id, direction });

  // Blocking issue: events are persisted under the IN turn; querying the per-turn endpoint with the OUT turn id is always empty in production.
  it('resolves the nearest preceding inbound turn for an outbound turn', () => {
    const turns = [turn(1, 'IN'), turn(2, 'OUT'), turn(3, 'IN'), turn(4, 'OUT')];
    expect(findPairedInboundTurnId(turns, 1)).toBe(1);
    expect(findPairedInboundTurnId(turns, 3)).toBe(3);
  });

  it('accepts both direction spellings the backend can emit', () => {
    expect(findPairedInboundTurnId([turn(5, 'INBOUND'), turn(6, 'OUTBOUND')], 1)).toBe(5);
  });

  it('returns null when no inbound turn precedes the outbound turn', () => {
    expect(findPairedInboundTurnId([turn(2, 'OUT')], 0)).toBeNull();
    expect(findPairedInboundTurnId([turn(2, 'OUT'), turn(3, 'OUT')], 1)).toBeNull();
  });

  // While a card is pending, further user input immediately inserts a QUEUED IN turn; it sits before the OUT but
  // has not been processed yet and cannot have produced this OUT. Taking "the immediately preceding IN" would pair with it, and the details would be empty again.
  it('skips a queued inbound turn that cannot have produced the outbound turn', () => {
    const turns = [
      { id: 1, direction: 'IN', status: 'SUCCESS' },
      { id: 2, direction: 'IN', status: 'QUEUED' },
      { id: 3, direction: 'OUT', status: 'SUCCESS' },
    ];
    expect(findPairedInboundTurnId(turns, 2)).toBe(1);
  });

  // After a queued turn is canceled its status becomes CANCELED and it brings its own "Canceled" OUT bubble. When the turn
  // that is actually running later produces an OUT, it must not be paired with this never-executed turn.
  it('skips a canceled inbound turn when pairing a later outbound turn', () => {
    const turns = [
      { id: 1, direction: 'IN', status: 'PROCESSING' },
      { id: 2, direction: 'IN', status: 'CANCELED' },
      { id: 3, direction: 'OUT', status: 'CANCELED' },
      { id: 4, direction: 'OUT', status: 'SUCCESS' },
    ];
    expect(findPairedInboundTurnId(turns, 3)).toBe(1);
  });

  it('matches status regardless of case', () => {
    const turns = [
      { id: 1, direction: 'IN', status: 'SUCCESS' },
      { id: 2, direction: 'IN', status: 'queued' },
      { id: 3, direction: 'OUT', status: 'success' },
    ];
    expect(findPairedInboundTurnId(turns, 2)).toBe(1);
  });

  it('still pairs when status is absent', () => {
    const turns = [turn(1, 'IN'), turn(2, 'OUT')];
    expect(findPairedInboundTurnId(turns, 1)).toBe(1);
  });
});

describe('assembleTurnEvents', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 1, conversationId: 1, turnId: 9, dispatchAttempt: 1, eventSeq: 1,
    chunkIndex: 0, chunkCount: 1, eventType: 'text',
    payloadFragment: '{"type":"text","content":"hi"}',
    gmtCreate: '', ...over,
  });

  it('joins chunks by chunkIndex and orders logical events by eventSeq', () => {
    const events = assembleTurnEvents([
      row({ id: 3, eventSeq: 2, eventType: 'status', payloadFragment: '{"type":"status","status":"completed"}' }),
      row({ id: 2, chunkIndex: 1, chunkCount: 2, payloadFragment: 'content":"Reassembled"}' }),
      row({ id: 1, chunkIndex: 0, chunkCount: 2, payloadFragment: '{"type":"text","' }),
    ]);

    expect(events.map((e) => e.eventSeq)).toEqual([1, 2]);
    expect(events[0].payload?.content).toBe('Reassembled');
    expect(events[1].payload?.status).toBe('completed');
  });

  // A stale redelivery sends the whole set of logical events again (dispatchAttempt=2); without dedup the history detail
  // content simply doubles. For the same (turnId, eventSeq), keep only the group with the highest dispatchAttempt.
  it('preserves each dispatch attempt for the same (turnId, eventSeq)', () => {
    const events = assembleTurnEvents([
      row({ id: 1, dispatchAttempt: 1 }),
      row({ id: 2, dispatchAttempt: 2, payloadFragment: '{"type":"text","content":"Redelivered"}' }),
    ]);
    expect(events).toHaveLength(2);
    expect(events.map(e => e.payload?.content)).toEqual(['hi', 'Redelivered']);
  });

  it('resolves the latest attempt independently per turn', () => {
    const events = assembleTurnEvents([
      row({ id: 1, turnId: 9, dispatchAttempt: 2, payloadFragment: '{"type":"text","content":"Turn nine redelivery"}' }),
      row({ id: 2, turnId: 9, dispatchAttempt: 1 }),
      row({ id: 3, turnId: 10, dispatchAttempt: 1, payloadFragment: '{"type":"text","content":"Turn ten first delivery"}' }),
    ]);
    expect(events.map((e) => [e.turnId, e.payload?.content])).toEqual([
      [9, 'hi'],
      [9, 'Turn nine redelivery'],
      [10, 'Turn ten first delivery'],
    ]);
  });

  it('orders logical events by the composite (turnId, eventSeq) key', () => {
    const events = assembleTurnEvents([
      row({ id: 1, turnId: 10, eventSeq: 1, payloadFragment: '{"type":"text","content":"b"}' }),
      row({ id: 2, turnId: 9, eventSeq: 2, payloadFragment: '{"type":"text","content":"a2"}' }),
      row({ id: 3, turnId: 9, eventSeq: 1, payloadFragment: '{"type":"text","content":"a1"}' }),
    ]);
    expect(events.map((e) => e.payload?.content)).toEqual(['a1', 'a2', 'b']);
  });

  // When chunks are incomplete, drop the whole event: assembling half a JSON would only blow up the entire detail panel.
  it('drops logical events whose chunks are incomplete', () => {
    const events = assembleTurnEvents([row({ chunkIndex: 0, chunkCount: 3 })]);
    expect(events).toEqual([]);
  });

  it('yields a null payload for unparseable JSON rather than throwing', () => {
    const events = assembleTurnEvents([row({ payloadFragment: '{oops' })]);
    expect(events).toHaveLength(1);
    expect(events[0].payload).toBeNull();
  });

  it('treats a missing chunkCount as a single chunk', () => {
    const events = assembleTurnEvents([row({ chunkCount: undefined as never })]);
    expect(events).toHaveLength(1);
    expect(events[0].payload?.content).toBe('hi');
  });

  it('returns nothing for no rows', () => {
    expect(assembleTurnEvents([])).toEqual([]);
  });
});

describe('useTurnEvents', () => {
  const url = '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/event-summaries';

  it('automatically loads later summary pages through the bounded cursor', async () => {
    const cursors: string[] = [];
    server.use(http.get(url, ({ request }) => {
      const cursor = new URL(request.url).searchParams.get('cursor');
      cursors.push(cursor ?? 'first');
      const items = cursor == null
        ? [{ eventId: 1, eventType: 'thinking', dispatchAttempt: 1, eventSeq: 1,
          occurredAt: '2026-01-01T00:00:00Z', state: 'READY', truncated: false, detailAvailable: false,
          summary: '', contentLength: 1, totalSegments: 1,
          payload: JSON.stringify({ type: 'thinking', content: 'first' }) }]
        : [{ eventId: 2, eventType: 'log', dispatchAttempt: 1, eventSeq: 2,
          occurredAt: '2026-01-01T00:00:00Z', state: 'READY', truncated: false, detailAvailable: false,
          summary: '', contentLength: 1, totalSegments: 1,
          payload: JSON.stringify({ type: 'log', content: 'second' }) }];
      return HttpResponse.json({ success: true, code: '0', data: {
        items, nextCursor: cursor == null ? 500 : 501, hasMore: cursor == null,
        preparationStatus: cursor == null ? 'PARTIAL' : 'READY', projectionVersion: 'v1',
        pendingCount: 0, failedCount: 0, retryAfterMs: null,
      } });
    }));
    const { result } = renderHook(() => useTurnEvents('100', 1, 9, true), { wrapper });
    await waitFor(() => expect(result.current.timeline).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
    expect(cursors).toEqual(['first', '500']);
  });

  it('sends no request while disabled and fetches once enabled', async () => {
    let calls = 0;
    server.use(
      http.get(url, () => {
        calls += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: {
          items: [{ eventId: 1, eventType: 'thinking', dispatchAttempt: 1, eventSeq: 1,
            occurredAt: '2026-01-01T00:00:00Z', state: 'READY', truncated: false, detailAvailable: false,
            summary: '', contentLength: 1, totalSegments: 1,
            payload: '{"type":"thinking","content":"History"}' }],
          nextCursor: 1, hasMore: false, preparationStatus: 'READY', projectionVersion: 'v1',
          pendingCount: 0, failedCount: 0, retryAfterMs: null,
        } });
      }),
    );

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useTurnEvents('100', 1, 9, enabled),
      { wrapper, initialProps: { enabled: false } },
    );

    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toBe(0);
    expect(result.current.timeline).toEqual([]);

    rerender({ enabled: true });

    await waitFor(() => expect(calls).toBe(1));
    await waitFor(() => expect(result.current.timeline).toHaveLength(1));
    expect(result.current.timeline[0].text).toBe('History');
  });

  it('stays disabled without a conversation or turn id', async () => {
    let calls = 0;
    server.use(http.get(url, () => {
      calls += 1;
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: {
        items: [], nextCursor: null, hasMore: false, preparationStatus: 'EMPTY',
        projectionVersion: 'v1', pendingCount: 0, failedCount: 0, retryAfterMs: null,
      } });
    }));

    renderHook(() => useTurnEvents('100', null, 9, true), { wrapper });
    renderHook(() => useTurnEvents('100', 1, null, true), { wrapper });

    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toBe(0);
  });
});

describe('useReplyElicitation', () => {
  it('posts the answer to the per-request reply endpoint', async () => {
    const seen: Array<{ requestId: string; body: unknown }> = [];
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        async ({ params, request }) => {
          seen.push({ requestId: String(params.requestId), body: await request.json() });
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
        },
      ),
    );

    const { result } = renderHook(() => useReplyElicitation('100', 1), { wrapper });

    act(() => {
      result.current.mutate({ requestId: 'abc123', action: 'accept', content: { q0: 'A' } });
    });

    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0].requestId).toBe('abc123');
    // content is passed through as a string: requestedSchema is an arbitrary JSON Schema; the server neither interprets nor reorders it
    expect(seen[0].body).toEqual({ action: 'accept', content: '{"q0":"A"}' });
  });

  it('omits content when the user skips the card', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
        },
      ),
    );

    const { result } = renderHook(() => useReplyElicitation('100', 1), { wrapper });

    act(() => {
      result.current.mutate({ requestId: 'abc123', action: 'decline' });
    });

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ action: 'decline', content: null });
  });
});

describe('clarification replying status and polling fallback', () => {
  it('treats PROCESSING and QUEUED as replying', () => {
    expect(isClarificationReplyingStatus('PROCESSING')).toBe(true);
    expect(isClarificationReplyingStatus('QUEUED')).toBe(true);
  });

  it('treats terminal, null and unknown statuses as not replying', () => {
    expect(isClarificationReplyingStatus('SUCCESS')).toBe(false);
    expect(isClarificationReplyingStatus('FAILED')).toBe(false);
    expect(isClarificationReplyingStatus('CANCELED')).toBe(false);
    expect(isClarificationReplyingStatus(null)).toBe(false);
    expect(isClarificationReplyingStatus(undefined)).toBe(false);
  });

  it('returns the poll interval only while replying', () => {
    expect(clarificationConversationRefetchInterval({ processingStatus: 'PROCESSING' }))
      .toBe(CLARIFICATION_PROCESSING_POLL_MS);
    expect(clarificationConversationRefetchInterval({ processingStatus: 'QUEUED' }))
      .toBe(CLARIFICATION_PROCESSING_POLL_MS);
    expect(clarificationConversationRefetchInterval({ processingStatus: 'SUCCESS' })).toBe(false);
    expect(clarificationConversationRefetchInterval({ processingStatus: null })).toBe(false);
    expect(clarificationConversationRefetchInterval(undefined)).toBe(false);
  });

  it('polls the conversation while replying and stops once the turn ends', async () => {
    vi.useFakeTimers();
    function pollingWrapper({ children }: { children: ReactNode }) {
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false, refetchIntervalInBackground: true, refetchOnWindowFocus: false },
        },
      });
      return createElement(QueryClientProvider, { client }, children);
    }
    const getConversation = vi.mocked(api.getClarificationConversation);
    getConversation.mockReset();
    getConversation
      .mockResolvedValueOnce({ processingStatus: 'PROCESSING' } as never)
      .mockResolvedValue({ processingStatus: null } as never);

    renderHook(() => useClarificationConversation('100', 7), { wrapper: pollingWrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(getConversation).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLARIFICATION_PROCESSING_POLL_MS);
    });
    expect(getConversation).toHaveBeenCalledTimes(2);

    // Stop polling after the terminal state; no further requests
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLARIFICATION_PROCESSING_POLL_MS * 3);
    });
    expect(getConversation).toHaveBeenCalledTimes(2);

    vi.useRealTimers();
  });
});

describe('clarificationQueryRetry (work item 55411 bounded retry)', () => {
  it('retries transient errors only up to the bounded limit', () => {
    expect(clarificationQueryRetry(0, new Error('network down'))).toBe(true);
    expect(clarificationQueryRetry(1, new Error('network down'))).toBe(true);
    expect(clarificationQueryRetry(CLARIFICATION_QUERY_MAX_RETRY, new Error('network down')))
      .toBe(false);
    expect(clarificationQueryRetry(CLARIFICATION_QUERY_MAX_RETRY + 1, new Error('network down')))
      .toBe(false);
  });

  it('fails immediately on client/permission business codes without retrying', () => {
    const codes = [
      ErrorCodes.UNAUTHORIZED,
      ErrorCodes.NO_PERMISSION,
      ErrorCodes.NOT_FOUND,
      ErrorCodes.WORKSPACE_NOT_MEMBER,
      ErrorCodes.WORKSPACE_ACCESS_INSUFFICIENT,
      ErrorCodes.ORG_NOT_FOUND_OR_NO_PERMISSION,
      '10001', // PARAM_INVALID: the conversation does not exist or does not belong to the current work item
    ];
    for (const code of codes) {
      const error = new ApiError(code, 'Business error', null);
      expect(isClarificationNonRetryableError(error)).toBe(true);
      expect(clarificationQueryRetry(0, error)).toBe(false);
    }
  });

  it('treats non-ApiError errors and unknown codes as transient', () => {
    expect(isClarificationNonRetryableError(new Error('boom'))).toBe(false);
    expect(isClarificationNonRetryableError(null)).toBe(false);
    const unknown = new ApiError('99999', 'Unknown error', null);
    expect(isClarificationNonRetryableError(unknown)).toBe(false);
    expect(clarificationQueryRetry(0, unknown)).toBe(true);
  });
});

describe('useLatestClarificationConversation (work item 57463)', () => {
  const LATEST_URL = '/api/workitems/100/clarification-conversations/latest';

  it('stays idle until the panel is allowed to resolve the latest conversation', async () => {
    let calls = 0;
    server.use(http.get(LATEST_URL, () => {
      calls += 1;
      return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
    }));

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useLatestClarificationConversation('100', enabled),
      { wrapper, initialProps: { enabled: false } },
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(0);
    expect(result.current.data).toBeUndefined();

    rerender({ enabled: true });
    await waitFor(() => expect(calls).toBe(1));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // This work item has no conversations at all: data is null rather than an error, and the caller continues with local memory / the agent picker.
    expect(result.current.data).toBeNull();
  });

  it('returns the workitem latest conversation so the panel can open it directly', async () => {
    const latest = { id: 8, agentId: 42, agentName: 'Agent-X' };
    server.use(http.get(LATEST_URL, () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: latest })));

    const { result } = renderHook(() => useLatestClarificationConversation('100', true), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(latest));
  });

  it('retries transient failures with the bounded clarification policy', async () => {
    let calls = 0;
    server.use(http.get(LATEST_URL, () => {
      calls += 1;
      return HttpResponse.json(
        { success: false, code: '10000', message: 'boom', traceId: null, data: null },
        { status: 500 },
      );
    }));

    const { result } = renderHook(() => useLatestClarificationConversation('100', true), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true), { timeout: 5_000 });
    expect(calls).toBe(CLARIFICATION_QUERY_MAX_RETRY + 1);
  });

  it('does not retry permission failures', async () => {
    let calls = 0;
    server.use(http.get(LATEST_URL, () => {
      calls += 1;
      return HttpResponse.json(
        { success: false, code: ErrorCodes.NO_PERMISSION, message: 'denied', traceId: null, data: null },
        { status: 403 },
      );
    }));

    const { result } = renderHook(() => useLatestClarificationConversation('100', true), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(calls).toBe(1);
  });
});
