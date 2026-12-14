import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { typeComposer } from './composerTestUtils';
import { WorkitemClarificationPanel, isNearScrollBottom } from './WorkitemClarificationPanel';
import { mockLatestClarificationConversation } from '@/test/mocks/clarificationLatest';
import {
  clearClarificationPrefill,
  writeClarificationPrefill,
} from './prefill';

type RealtimeCallback = (event: { type: string; payload: unknown }) => void;
const realtime = vi.hoisted(() => ({ callback: null as RealtimeCallback | null }));

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: (_channel: unknown, opts: { onEvent: RealtimeCallback }) => {
    realtime.callback = opts.onEvent;
  },
}));

function okJson(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

/** Realtime conversation turn events: same basis as the acp tests, injected via useRealtime's onEvent (conversation 1). */
function emitTurnEvent(eventSeq: number, eventType: string, payload: unknown, turnId = 3) {
  act(() => {
    realtime.callback!({
      type: 'CONVERSATION_TURN_EVENT',
      payload: { conversationId: 1, turnId, eventSeq, eventType, payload },
    });
  });
}

interface MockConversation {
  id?: number;
  agentId?: number;
  agentName?: string;
  status?: string;
  processingStatus?: string | null;
  processingTurnId?: number | null;
  cancelSupported?: boolean;
  turns?: Array<{
    id: number;
    direction: string;
    content: string;
    status: string;
    error?: string | null;
  }>;
}

function conversationPayload(conv: MockConversation) {
  return {
    id: conv.id ?? 1,
    agentId: conv.agentId ?? 42,
    agentName: conv.agentName ?? 'Agent-X',
    channelConversationId: 'ch-1',
    status: conv.status ?? 'ACTIVE',
    executorOnline: true,
    streamingSupported: true,
    cancelSupported: conv.cancelSupported ?? false,
    cliSessionRef: null,
    processingStatus: conv.processingStatus ?? null,
    processingTurnId: conv.processingTurnId ?? null,
    lastTurnAt: null,
    gmtCreate: '2026-01-01T00:00:00',
    turns: (conv.turns ?? []).map((t) => ({
      id: t.id,
      direction: t.direction,
      content: t.content,
      status: t.status,
      error: t.error ?? null,
      gmtCreate: '2026-01-01T00:00:00',
    })),
  };
}

function mockConversation(conv: MockConversation) {
  const payload = conversationPayload(conv);
  server.use(
    http.get('/api/squads', () =>
      HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
          total: 1, pageNum: 1, pageSize: 100,
        },
      }),
    ),
    http.get('/api/squads/:squadId/members', () =>
      HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }],
      }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [payload] }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: payload }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
    ),
  );
  mockLatestClarificationConversation();
}

async function renderPanelWithConversation(conv: MockConversation) {
  writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  mockConversation(conv);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <WorkitemClarificationPanel workitemId="100" />
    </QueryClientProvider>,
  );
  const textarea = await screen.findByPlaceholderText('Enter a message...');
  return { view, textarea, queryClient };
}

describe('WorkitemClarificationPanel reply experience (R1/R2/R3/R4)', () => {
  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
  });

  it('R1+R2: shows a live indicator while replying and disables both the input and sending', async () => {
    await renderPanelWithConversation({
      processingStatus: 'PROCESSING',
      processingTurnId: 7,
      turns: [{ id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' }],
    });

    const indicator = await screen.findByTestId('clarification-replying-indicator');
    expect(indicator.textContent).toContain('Agent-X');

    const textarea = screen.getByPlaceholderText('Enter a message...');
    expect(textarea).toBeDisabled();
    // While replying there is no send button and no usable send entry
    expect(screen.queryByText('Stop response')).toBeNull();
  });

  it('R1: QUEUED also shows the reply indicator', async () => {
    await renderPanelWithConversation({
      processingStatus: 'QUEUED',
      processingTurnId: null,
      turns: [{ id: 1, direction: 'IN', content: 'Hello', status: 'SUCCESS' }],
    });

    expect(await screen.findByTestId('clarification-replying-indicator')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter a message...')).toBeDisabled();
  });

  it('R3: shows the Stop response button when the runtime supports canceling, hides it otherwise', async () => {
    const { view } = await renderPanelWithConversation({
      processingStatus: 'PROCESSING',
      processingTurnId: 7,
      cancelSupported: true,
      turns: [{ id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' }],
    });
    expect(await view.findByText('Stop response')).toBeInTheDocument();
    view.unmount();

    await renderPanelWithConversation({
      processingStatus: 'PROCESSING',
      processingTurnId: 7,
      cancelSupported: false,
      turns: [{ id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' }],
    });
    // After the conversation details finish loading (the reply indicator appears), the stop button must still not appear
    await screen.findByTestId('clarification-replying-indicator');
    expect(screen.queryByText('Stop response')).toBeNull();
  });

  it('R3: clicking stop calls the cancel endpoint, restores input and tags partial output Stopped', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    let canceled = false;
    const cancelSpy = vi.fn();

    const processing = conversationPayload({
      processingStatus: 'PROCESSING',
      processingTurnId: 7,
      cancelSupported: true,
      turns: [{ id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' }],
    });
    const afterCancel = conversationPayload({
      processingStatus: null,
      processingTurnId: null,
      cancelSupported: true,
      turns: [
        { id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' },
        { id: 2, direction: 'OUT', content: 'Partial content…', status: 'CANCELED' },
      ],
    });

    server.use(
      http.get('/api/squads', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
            total: 1, pageNum: 1, pageSize: 100,
          },
        }),
      ),
      http.get('/api/squads/:squadId/members', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }],
        }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [canceled ? afterCancel : processing],
        }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: canceled ? afterCancel : processing,
        }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/cancel',
        ({ params }) => {
          cancelSpy(params.turnId);
          canceled = true;
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
        }),
    );

    mockLatestClarificationConversation();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkitemClarificationPanel workitemId="100" />
      </QueryClientProvider>,
    );

    await screen.findByPlaceholderText('Enter a message...');
    // Wait for the conversation details to finish loading (the reply indicator appears); only then does the input become disabled
    await screen.findByTestId('clarification-replying-indicator');
    expect(screen.getByPlaceholderText('Enter a message...')).toBeDisabled();

    fireEvent.click(await screen.findByText('Stop response'));

    await waitFor(() => expect(cancelSpy).toHaveBeenCalledWith('7'));
    // After the cancel succeeds and the data is refetched: input restored, indicator gone, partial output tagged Stopped, focus back in the input
    await waitFor(() => expect(screen.getByPlaceholderText('Enter a message...')).toBeEnabled());
    await waitFor(() => expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull());
    expect(screen.getByText('Stopped')).toBeInTheDocument();
    expect(screen.getByText(/Partial content/)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.ProseMirror')));
  });

  it('R4: scrolling up away from the bottom pauses following and shows Back to bottom; clicking scrolls back smoothly and resumes following', async () => {
    await renderPanelWithConversation({
      turns: [
        { id: 1, direction: 'IN', content: 'First message', status: 'SUCCESS' },
        { id: 2, direction: 'OUT', content: 'Second message', status: 'SUCCESS' },
      ],
    });

    const scrollEl = await screen.findByTestId('clarification-message-scroll');
    const scrollToMock = vi.fn();
    (scrollEl as unknown as { scrollTo: unknown }).scrollTo = scrollToMock;
    Object.defineProperty(scrollEl, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, value: 300 });
    Object.defineProperty(scrollEl, 'scrollTop', { configurable: true, value: 100 });

    fireEvent.scroll(scrollEl);
    const backToBottom = await screen.findByLabelText('Back to bottom');

    fireEvent.click(backToBottom);
    expect(scrollToMock).toHaveBeenCalledWith(
      expect.objectContaining({ top: 1000, behavior: 'smooth' }),
    );

    // After scrolling back to the bottom the button disappears and auto-following resumes
    Object.defineProperty(scrollEl, 'scrollTop', { configurable: true, value: 700 });
    fireEvent.scroll(scrollEl);
    await waitFor(() => expect(screen.queryByLabelText('Back to bottom')).toBeNull());
  });

  it('R4: no reply indicator once a CANCELED terminal state is rendered', async () => {
    await renderPanelWithConversation({
      processingStatus: null,
      turns: [
        { id: 1, direction: 'IN', content: 'Question', status: 'SUCCESS' },
        { id: 2, direction: 'OUT', content: 'Partial answer', status: 'CANCELED' },
      ],
    });

    expect(await screen.findByText('Stopped')).toBeInTheDocument();
    expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull();
    expect(screen.getByPlaceholderText('Enter a message...')).toBeEnabled();
  });
});

describe('WorkitemClarificationPanel input focus after a reply ends (Work item 53305)', () => {
  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
  });

  it('focuses the input automatically after the agent response ends so the user can keep typing', async () => {
    const { queryClient } = await renderPanelWithConversation({
      processingStatus: 'PROCESSING',
      processingTurnId: 7,
      turns: [{ id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' }],
    });

    await screen.findByTestId('clarification-replying-indicator');
    expect(screen.getByPlaceholderText('Enter a message...')).toBeDisabled();
    expect(document.activeElement).not.toBe(document.querySelector('.ProseMirror'));

    // The completed reply is persisted: equivalent to the conversation invalidation/refetch triggered by a terminal realtime event
    mockConversation({
      processingStatus: null,
      processingTurnId: null,
      turns: [
        { id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' },
        { id: 2, direction: 'OUT', content: 'Clarification complete', status: 'COMPLETED' },
      ],
    });
    act(() => {
      queryClient.invalidateQueries({
        queryKey: ['workitem', '100', 'clarification-conversation', 1],
      });
    });

    await waitFor(() => expect(screen.getByPlaceholderText('Enter a message...')).toBeEnabled());
    await waitFor(() => expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(document.querySelector('.ProseMirror')));
  });

  // Focus is returned only when "this round's reply ends": on the panel's first conversation fetch the input also goes through
  // disabled→enabled once, and the reply-end return effect must not mistake that transition for a reply ending (the original ask of work item 53305).
  // 72ca85586's "auto-focus on entering the panel" (FR-001) deliberately focuses once via requestAnimationFrame after mount and the input row becomes usable,
  // so this scenario ends with focus in the input; wait for the rAF to settle before asserting to avoid racing it
  // (under full concurrency the rAF may run before the assertion).
  it('lets the enter-panel auto-focus take over when opening a historical conversation whose reply ended long ago', async () => {
    const { textarea } = await renderPanelWithConversation({
      processingStatus: null,
      turns: [
        { id: 1, direction: 'IN', content: 'Help me clarify the requirement', status: 'SUCCESS' },
        { id: 2, direction: 'OUT', content: 'Clarification complete', status: 'COMPLETED' },
      ],
    });

    await waitFor(() => expect(textarea).toBeEnabled());
    expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.ProseMirror')));
  });
});

describe('WorkitemClarificationPanel terminal state before settling and cross-conversation isolation (Work item 55851)', () => {
  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
  });

  // Field shape: the card ended and the round is over after the AI switched to text clarification (the stream terminal state arrived),
  // yet the details still sit at PROCESSING/QUEUED. Silently auto-complete the details while keeping the server's unsettled concurrency gate.
  it('silently auto-completes when the stream terminal state precedes detail settling; input recovers after settling', async () => {
    let detailCalls = 0;
    let settled = false;
    const submitPaths: string[] = [];
    const processingPayload = conversationPayload({
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'IN', content: 'Please give a plan', status: 'PROCESSING' }],
    });
    const settledPayload = conversationPayload({
      turns: [
        { id: 3, direction: 'IN', content: 'Please give a plan', status: 'SUCCESS' },
        { id: 4, direction: 'OUT', content: 'Here is the plan', status: 'COMPLETED' },
      ],
    });
    await renderPanelWithConversation({
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'IN', content: 'Please give a plan', status: 'PROCESSING' }],
    });
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => {
        detailCalls += 1;
        return okJson(settled ? settledPayload : processingPayload);
      }),
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns',
        ({ request }) => {
          submitPaths.push(new URL(request.url).pathname);
          return okJson(null);
        },
      ),
    );
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await waitFor(() => expect(textarea).toBeDisabled());

    emitTurnEvent(1, 'text', { type: 'text', content: 'Here is the plan' }, 3);
    emitTurnEvent(2, 'status', { type: 'status', status: 'completed' }, 3);

    // No normal sync notice is shown, and sending stays blocked while the details are unsettled.
    await waitFor(() => expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull());
    expect(screen.queryByTestId('clarification-settling-notice')).toBeNull();
    expect(textarea).toBeDisabled();
    expect(submitPaths).toHaveLength(0);

    // Auto-polling fetches the settled details; no manual retry or leave-and-reenter needed.
    settled = true;
    const before = detailCalls;
    await waitFor(() => expect(detailCalls).toBeGreaterThan(before), { timeout: 4500 });
    await waitFor(() => expect(screen.queryByTestId('clarification-settling-notice')).toBeNull());
    await waitFor(() => expect(screen.getByPlaceholderText('Enter a message...')).toBeEnabled());
    expect(await screen.findByText('Here is the plan')).toBeInTheDocument();
  });

  // Field shape: when the old conversation is PROCESSING and its submit POST never returns, a successfully created empty conversation
  // must be editable and sendable; the old request landing later only affects itself and never changes the target conversation's state or input.
  it('keeps a newly created conversation editable and sendable while an old submit is pending; the old request landing does not pollute the target', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    const existing = conversationPayload({
      id: 1,
      turns: [{ id: 1, direction: 'IN', content: 'Old conversation message', status: 'SUCCESS' }],
    });
    const created = conversationPayload({ id: 2, turns: [] });
    let releaseSubmit: (() => void) | undefined;
    const submitGate = new Promise<void>((resolve) => { releaseSubmit = resolve; });
    const submitPaths: string[] = [];
    server.use(
      http.get('/api/squads', () => okJson({
        list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
        total: 1, pageNum: 1, pageSize: 100,
      })),
      http.get('/api/squads/:squadId/members', () =>
        okJson([{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }])),
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        okJson([existing, created])),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId',
        ({ params }) => okJson(Number(params.conversationId) === 2 ? created : existing)),
      http.post('/api/workitems/:workitemId/clarification-conversations', () => okJson(created)),
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns',
        async ({ request }) => {
          submitPaths.push(new URL(request.url).pathname);
          // Only the old conversation's submit is held back: simulate "the old HTTP request has not returned"
          if (request.url.includes('/clarification-conversations/1/')) await submitGate;
          return okJson(null);
        },
      ),
    );
    mockLatestClarificationConversation();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkitemClarificationPanel workitemId="100" />
      </QueryClientProvider>,
    );
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await screen.findByText('Old conversation message');

    // The old conversation submitted and its POST has not returned: the old conversation's own input stays disabled (same-conversation concurrency protection unchanged)
    await typeComposer('Pending content in the old conversation');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    await waitFor(() => expect(submitPaths).toHaveLength(1));
    expect(submitPaths[0]).toContain('/clarification-conversations/1/turns');
    await waitFor(() => expect(textarea).toBeDisabled());

    // New conversation: the target empty conversation must be editable, not blocked by the old conversation's in-flight request
    fireEvent.click(screen.getByRole('button', { name: /New conversation/ }));
    await waitFor(() =>
      expect(screen.getByTestId('clarification-conversation-select')).toHaveTextContent('Conversation #2'));
    await waitFor(() => expect(textarea).toBeEnabled());

    // The target conversation sends normally, independent of the old request
    await typeComposer('New conversation message');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    await waitFor(() => expect(submitPaths).toHaveLength(2));
    expect(submitPaths[1]).toContain('/clarification-conversations/2/turns');

    // The old request lands: the target conversation is unaffected — input still usable, no old draft backfill, no error notice
    releaseSubmit!();
    await waitFor(() => expect(textarea).toBeEnabled());
    expect(textarea).toHaveValue('');
    expect(screen.queryByText('Could not send the message. Please try again.')).toBeNull();
  });

  // AC-4: dropdown options must show both the "last active" and "created" times; a conversation with no messages shows "—" for last active.
  it('conversation dropdown options show both last-active and created times', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    const conversed = {
      ...conversationPayload({
        id: 1,
        turns: [{ id: 11, direction: 'IN', content: 'Historical message', status: 'SUCCESS' }],
      }),
      lastTurnAt: '2026-03-01T10:20:30',
      gmtCreate: '2026-02-01T09:00:00',
    };
    const empty = {
      ...conversationPayload({ id: 2, turns: [] }),
      lastTurnAt: null,
      gmtCreate: '2026-03-02T08:00:00',
    };
    server.use(
      http.get('/api/squads', () => okJson({
        list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
        total: 1, pageNum: 1, pageSize: 100,
      })),
      http.get('/api/squads/:squadId/members', () =>
        okJson([{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }])),
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        okJson([conversed, empty])),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId',
        ({ params }) => okJson(Number(params.conversationId) === 2 ? empty : conversed)),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events',
        () => okJson([])),
    );
    mockLatestClarificationConversation();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <WorkitemClarificationPanel workitemId="100" />
      </QueryClientProvider>,
    );
    await screen.findByText('Historical message');

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));

    await waitFor(() => {
      const labels = Array.from(document.querySelectorAll('.ant-select-item-option-content'))
        .map((element) => element.textContent ?? '');
      expect(labels).toHaveLength(2);
      expect(labels[0]).toMatch(/Conversation #1.*Last active .*\d{2}:\d{2}:\d{2}.*Created /);
      // An empty conversation must not pass its creation time off as "last active".
      expect(labels[1]).toMatch(/Conversation #2.*Last active —.*Created /);
    });
  });
});

describe('isNearScrollBottom', () => {
  it('treats the bottom threshold inclusively', () => {
    expect(isNearScrollBottom({ scrollTop: 692, clientHeight: 300, scrollHeight: 1000 })).toBe(true);
    expect(isNearScrollBottom({ scrollTop: 700, clientHeight: 300, scrollHeight: 1000 })).toBe(true);
    expect(isNearScrollBottom({ scrollTop: 100, clientHeight: 300, scrollHeight: 1000 })).toBe(false);
    expect(isNearScrollBottom({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 })).toBe(true);
  });
});
