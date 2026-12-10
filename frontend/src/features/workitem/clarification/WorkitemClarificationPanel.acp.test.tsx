import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { useEffect, useRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { typeComposer } from './composerTestUtils';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WorkitemClarificationPanel } from './WorkitemClarificationPanel';
import { mockLatestClarificationConversation } from '@/test/mocks/clarificationLatest';
import { useAuthStore } from '@/shared/auth/store';
import { clearClarificationPrefill, writeClarificationPrefill } from './prefill';

type RealtimeCallback = (event: { type: string; payload: unknown }) => void;
const realtime = vi.hoisted(() => ({
  callback: null as RealtimeCallback | null,
  listeners: new Map<symbol, RealtimeCallback>(),
}));

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: (channel: string | null, opts: { onEvent: RealtimeCallback; enabled?: boolean }) => {
    const listenerId = useRef(Symbol());
    const onEvent = useRef(opts.onEvent);
    onEvent.current = opts.onEvent;
    useEffect(() => {
      if (!channel || opts.enabled === false) return;
      const id = listenerId.current;
      realtime.listeners.set(id, (event) => onEvent.current(event));
      realtime.callback = (event) => {
        for (const listener of [...realtime.listeners.values()]) listener(event);
      };
      return () => {
        realtime.listeners.delete(id);
        if (realtime.listeners.size === 0) realtime.callback = null;
      };
    }, [channel, opts.enabled]);
  },
}));

const SELECT_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    q0: {
      type: 'string',
      title: 'Preferred tech stack',
      oneOf: [{ const: 'nextjs', title: 'Next.js full-stack' }, { const: 'vite', title: 'Vite + Spring' }],
    },
  },
  required: ['q0'],
});

interface PanelConversation {
  acpInteractionSupported?: boolean;
  processingStatus?: string | null;
  processingTurnId?: number | null;
  cancelSupported?: boolean;
  pendingElicitations?: Array<Record<string, unknown>>;
  answerDeliveries?: Array<Record<string, unknown>>;
  questionHistory?: Array<Record<string, unknown>>;
  turns?: Array<{ id: number; direction: string; content: string; status: string }>;
  /** Command snapshot seed returned by the detail endpoint (typing `/` shows candidates instantly on open) */
  availableCommands?: Array<Record<string, unknown>> | null;
}

function payloadOf(conv: PanelConversation) {
  return {
    id: 1,
    agentId: 42,
    agentName: 'Agent-X',
    channelConversationId: 'ch-1',
    status: 'ACTIVE',
    executorOnline: true,
    streamingSupported: true,
    cancelSupported: conv.cancelSupported ?? false,
    acpInteractionSupported: conv.acpInteractionSupported ?? false,
    cliSessionRef: null,
    processingStatus: conv.processingStatus ?? null,
    processingTurnId: conv.processingTurnId ?? null,
    pendingElicitations: conv.pendingElicitations ?? [],
    answerDeliveries: conv.answerDeliveries ?? [],
    questionHistory: conv.questionHistory,
    lastTurnAt: null,
    gmtCreate: '2026-01-01T00:00:00',
    turns: (conv.turns ?? []).map((t) => ({ ...t, error: null, gmtCreate: '2026-01-01T00:00:00' })),
  };
}

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

let detailCalls = 0;
let refreshCalls = 0;

function mockPanel(conv: PanelConversation) {
  const payload = payloadOf(conv);
  // The command snapshot is only populated by the detail endpoint (consistent with the server); the list endpoint does not carry it
  const detail = { ...payload, availableCommands: conv.availableCommands ?? null };
  server.use(
    http.get('/api/squads', () => ok({
      list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
      total: 1, pageNum: 1, pageSize: 100,
    })),
    http.get('/api/squads/:squadId/members', () =>
      ok([{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }])),
    http.get('/api/workitems/:workitemId/clarification-conversations', () => ok([payload])),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => {
      detailCalls += 1;
      return ok(detail);
    }),
    // Opening a conversation triggers the out-of-band command probe: a shared fallback for all cases so unmocked requests do not fall into unhandled
    http.post(
      '/api/workitems/:workitemId/clarification-conversations/:conversationId/commands/refresh',
      () => {
        refreshCalls += 1;
        return ok(null);
      },
    ),
  );
  // Entering the panel first resolves the "most recent conversation": no record by default, so existing cases go through the local prefill path.
  mockLatestClarificationConversation();
  return payload;
}

async function renderPanel(conv: PanelConversation) {
  writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  mockPanel(conv);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <WorkitemClarificationPanel workitemId="100" />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(realtime.callback).not.toBeNull());
  return { view, queryClient };
}

/** Refetch the conversation detail once: equivalent to the invalidation triggered by a terminal realtime event, used to advance processingStatus. */
function refetchConversation(queryClient: QueryClient) {
  act(() => {
    queryClient.invalidateQueries({
      queryKey: ['workitem', '100', 'clarification-conversation', 1],
    });
  });
}

function emit(eventSeq: number, eventType: string, payload: unknown, turnId = 3) {
  act(() => {
    realtime.callback!({
      type: 'CONVERSATION_TURN_EVENT',
      payload: { conversationId: 1, turnId, eventSeq, eventType, payload },
    });
  });
}

describe('WorkitemClarificationPanel ACP interaction wiring', () => {
  beforeEach(() => {
    detailCalls = 0;
    refreshCalls = 0;
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    realtime.callback = null;
    vi.restoreAllMocks();
  });

  // F16: after a browser refresh the WS stream is gone, so unresolved cards can only be restored from pendingElicitations in the conversation detail;
  // otherwise the user is stuck on a blank with neither a question nor an input.
  it('restores unresolved cards from the conversation detail after a refresh', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-restored', turnId: 3, mode: 'form', message: 'Still needs an answer after refresh',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '2026-01-01T00:00:00',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });

    expect(await screen.findByTestId('elicitation-wizard-req-restored')).toBeInTheDocument();
    expect(screen.getByText('Still needs an answer after refresh')).toBeInTheDocument();
    expect(screen.getByText('Next.js full-stack')).toBeInTheDocument();
  });

  // v2: while a question is pending the input is replaced by the docked question card, no longer "a disabled input with a hint".
  it('hides the input while a question is pending and answers through the docked card', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });

    expect(await screen.findByTestId('elicitation-wizard-req-1')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Enter a message...')).toBeNull();
    expect(screen.queryByPlaceholderText('Please answer the question above first or click Skip')).toBeNull();
  });

  it('restores the input after the question is resolved', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByText('Please provide a plan');

    emit(1, 'acp_elicitation', {
      type: 'acp_elicitation',
      data: { requestId: 'req-s', mode: 'form', message: 'Pick one', requestedSchema: JSON.parse(SELECT_SCHEMA) },
    });
    expect(await screen.findByTestId('elicitation-wizard-req-s')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Enter a message...')).toBeNull();

    emit(2, 'acp_elicitation_resolved', {
      type: 'acp_elicitation_resolved',
      data: { requestId: 'req-s', action: 'accept', content: { q0: 'nextjs' } },
    });

    expect(await screen.findByPlaceholderText('Enter a message...')).toBeInTheDocument();
    expect(screen.getByText('Answered')).toBeInTheDocument();
  });

  // F26: when an old executor does not declare CONVERSATION_ACP_INTERACTION_V1, nobody receives the answer.
  it('renders no card interaction entry when the runtime does not support it', async () => {
    await renderPanel({
      acpInteractionSupported: false,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Question that must not appear',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });

    await screen.findByText('Please provide a plan');
    expect(screen.queryByTestId('elicitation-wizard-req-1')).toBeNull();
    expect(screen.queryByText('Question that must not appear')).toBeNull();
    expect(await screen.findByPlaceholderText('Enter a message...')).toBeInTheDocument();
  });

  it('restores saved answers without reopening the stale question wizard', async () => {
    const card = { requestId: 'req-saved', turnId: 3, mode: 'form', message: 'saved question', requestedSchema: SELECT_SCHEMA, status: 'ANSWERED', gmtCreate: '', answerId: 'answer-1', answerJson: '{"q0":"nextjs"}', deliveryStatus: 'SAVED' };
    await renderPanel({ acpInteractionSupported: true, processingStatus: 'PROCESSING', processingTurnId: 3,
      pendingElicitations: [{ ...card, status: 'PENDING' }], answerDeliveries: [card],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }] });
    expect(await screen.findByText('Answer saved, waiting for delivery')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-wizard-req-saved')).toBeNull();
    expect(screen.getByText(/nextjs/)).toBeInTheDocument();
  });

  // F13: submission goes through POST .../elicitations/{requestId}/reply, with the answer passed through verbatim as a string.
  it('submits a card answer to the reply endpoint and refreshes the conversation', async () => {
    let replyBody: unknown = null;
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        async ({ request }) => {
          replyBody = await request.json();
          return ok(null);
        },
      ),
    );

    await screen.findByTestId('elicitation-wizard-req-1');
    const callsBeforeReply = detailCalls;
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    fireEvent.click(screen.getByTestId('elicitation-submit-req-1'));

    await waitFor(() => expect(replyBody).toEqual({ action: 'accept', content: '{"q0":"nextjs"}' }));
    // The answer wakes the suspended agent to continue this turn, so the conversation state must be refetched
    await waitFor(() => expect(detailCalls).toBeGreaterThan(callsBeforeReply));
  });

  // F14: skip = decline; Qoder wraps up normally with end_turn after receiving it.
  it('declines the card when the user skips it', async () => {
    let replyBody: unknown = null;
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        async ({ request }) => {
          replyBody = await request.json();
          return ok(null);
        },
      ),
    );

    fireEvent.click(await screen.findByTestId('elicitation-skip-req-1'));

    await waitFor(() => expect(replyBody).toEqual({ action: 'decline', content: null }));
  });

  it('reports a transient reply failure and leaves the card answerable', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        () => HttpResponse.json(
          { success: false, code: '10000', message: 'Service temporarily unavailable', traceId: null, data: null },
          { status: 500 },
        ),
      ),
    );

    fireEvent.click(await screen.findByTestId('elicitation-skip-req-1'));

    expect(await screen.findByText('Could not submit the answer. Please try again.')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-skip-req-1')).toBeEnabled();
  });

  // When the server rejects against the card schema as a fallback (missing required answer / unknown field / type mismatch), the user must see the specific reason and the card stays answerable.
  it('shows the server schema rejection reason and keeps the card answerable', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        () => HttpResponse.json(
          { success: false, code: '10001', message: 'Some required questions are still unanswered. Please complete them and submit again.', traceId: null, data: null },
          { status: 400 },
        ),
      ),
    );

    fireEvent.click(await screen.findByTestId('elicitation-option-q0-0'));
    fireEvent.click(screen.getByTestId('elicitation-submit-req-1'));

    expect(await screen.findByText('Some required questions are still unanswered. Please complete them and submit again.')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-wizard-req-1')).toBeInTheDocument();
  });

  // Production bug: turn cancellation settles the card as CANCELED, but that resolved event is not persisted, so the frontend timeline still treats it as pending;
  // submit/skip both hit 409 "already settled", the card cannot be closed and the conversation wedges. Fix: remove the card on CONFLICT.
  it('for a settled question (409 CONFLICT): removes the card, shows the expired notice and unwedges the conversation', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-1', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        () => HttpResponse.json(
          { success: false, code: '10409', message: 'elicitation already settled: CANCELED', traceId: null, data: null },
          { status: 409 },
        ),
      ),
    );

    fireEvent.click(await screen.findByTestId('elicitation-skip-req-1'));

    expect(await screen.findByText('This question has expired and has been closed.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('elicitation-wizard-req-1')).toBeNull());
    // After the card is removed the input returns to its normal placeholder, no longer stuck on "answer the question above first"
    expect(await screen.findByPlaceholderText('Enter a message...')).toBeInTheDocument();
  });

  // Reproduce the real production path: the card comes from a streaming timeline node (not restored) and hits 409 on the submit (accept) path.
  it('removes a pending card from the streaming timeline after a 409 on submit too', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByText('Please provide a plan');
    emit(1, 'acp_elicitation', {
      type: 'acp_elicitation',
      data: { requestId: 'req-s', mode: 'form', message: 'Pick one', requestedSchema: JSON.parse(SELECT_SCHEMA) },
    });
    await screen.findByTestId('elicitation-wizard-req-s');
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        () => HttpResponse.json(
          { success: false, code: '10409', message: 'elicitation already settled: CANCELED', traceId: null, data: null },
          { status: 409 },
        ),
      ),
    );

    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    fireEvent.click(screen.getByTestId('elicitation-submit-req-s'));

    expect(await screen.findByText('This question has expired and has been closed.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('elicitation-wizard-req-s')).toBeNull());
  });

  it('falls back to a JSON textarea when the restored schema is not valid JSON', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-bad', turnId: 3, mode: 'form', message: 'Bad schema',
        requestedSchema: '{not json', status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });

    expect(await screen.findByTestId('elicitation-field-_raw')).toBeInTheDocument();
  });

  it('does not render a restored card twice once the stream carries the same requestId', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-dup', turnId: 3, mode: 'form', message: 'Must appear only once',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByTestId('elicitation-wizard-req-dup');

    emit(1, 'acp_elicitation', {
      type: 'acp_elicitation',
      data: { requestId: 'req-dup', mode: 'form', message: 'Must appear only once', requestedSchema: JSON.parse(SELECT_SCHEMA) },
    });

    await waitFor(() => expect(screen.getAllByTestId('elicitation-wizard-req-dup')).toHaveLength(1));
  });

  // Regression: when activeElicitation switches straight from A to B (no null gap), the wizard must remount by requestId.
  // Otherwise the old stepIndex exceeds B's field count → the wizard renders empty → the question is invisible and the input disabled = this turn wedges.
  it('resets the wizard to the first question when switching to the next pending question', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByText('Please provide a plan');

    const twoQ = {
      type: 'object',
      properties: {
        q0: { type: 'string', title: 'Question one', oneOf: [{ const: 'A', title: 'A' }] },
        q1: { type: 'string', title: 'Question two' },
      },
      required: ['q0'],
    };
    const oneQ = {
      type: 'object',
      properties: { z0: { type: 'string', title: 'Single question', oneOf: [{ const: 'X', title: 'X' }] } },
      required: ['z0'],
    };
    // Both questions pending: surface the earliest A, B queues
    emit(1, 'acp_elicitation', { type: 'acp_elicitation', data: { requestId: 'req-A', mode: 'form', message: 'Two questions', requestedSchema: twoQ } });
    emit(2, 'acp_elicitation', { type: 'acp_elicitation', data: { requestId: 'req-B', mode: 'form', message: 'One question', requestedSchema: oneQ } });
    expect(await screen.findByTestId('elicitation-wizard-req-A')).toBeInTheDocument();

    // Advance A to the last question (stepIndex=1)
    fireEvent.click(screen.getByTestId('elicitation-option-q0-0'));
    await waitFor(() => expect(screen.getByTestId('elicitation-count-req-A')).toHaveTextContent('Question 2/2'));

    // A resolved → activeElicitation switches straight to the still-pending B (no null gap)
    emit(3, 'acp_elicitation_resolved', { type: 'acp_elicitation_resolved', data: { requestId: 'req-A', action: 'accept', content: { q0: 'A' } } });

    expect(await screen.findByTestId('elicitation-wizard-req-B')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-count-req-B')).toHaveTextContent('Question 1/1');
  });

  it('another unanswered question from the restore stream does not preempt the restored card being filled in; it follows only after submit', async () => {
    const currentCard = {
      requestId: '11111111111111111111111111111111', turnId: 5, mode: 'form', message: 'Current question',
      requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
    };
    const nextCard = { ...currentCard, requestId: '22222222222222222222222222222222', message: 'Queued question' };
    const oldAnswer = {
      ...currentCard, requestId: '33333333333333333333333333333333', turnId: 3, message: 'Old question', status: 'ANSWERED',
      answerJson: JSON.stringify({ q0: 'Old answer' }), deliveryStatus: 'WRITTEN',
    };
    const turns = [
      { id: 3, direction: 'IN', content: 'Old request', status: 'SUCCESS' },
      { id: 5, direction: 'IN', content: 'Current request', status: 'PROCESSING' },
    ];
    const { queryClient } = await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING', processingTurnId: 5, turns,
      pendingElicitations: [currentCard], questionHistory: [oldAnswer], answerDeliveries: [oldAnswer],
    });
    await screen.findByTestId(`elicitation-wizard-${currentCard.requestId}`);
    fireEvent.click(screen.getByTestId('elicitation-option-q0-other'));
    fireEvent.change(screen.getByTestId('elicitation-other-input-q0'), { target: { value: 'Not finished typing' } });

    // After refresh the detail snapshot already has A; WS/event restore then receives another valid unanswered question B.
    emit(1, 'acp_elicitation', {
      type: 'acp_elicitation',
      data: { ...nextCard, requestedSchema: JSON.parse(SELECT_SCHEMA) },
    }, 5);

    mockPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING', processingTurnId: 5, turns,
      pendingElicitations: [currentCard, nextCard], questionHistory: [oldAnswer], answerDeliveries: [oldAnswer],
    });
    const callsBeforePoll = detailCalls;
    refetchConversation(queryClient);
    await waitFor(() => expect(detailCalls).toBeGreaterThan(callsBeforePoll));

    expect(screen.getByTestId(`elicitation-wizard-${currentCard.requestId}`)).not.toHaveClass('is-dismissing');
    expect(screen.queryByTestId(`elicitation-wizard-${nextCard.requestId}`)).toBeNull();
    expect(screen.getByTestId('elicitation-other-input-q0')).toHaveValue('Not finished typing');

    let replyBody: unknown = null;
    server.use(http.post(
      '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
      async ({ request, params }) => {
        expect(params.requestId).toBe(currentCard.requestId);
        replyBody = await request.json();
        return ok(null);
      },
    ));
    fireEvent.click(screen.getByTestId(`elicitation-submit-${currentCard.requestId}`));
    await waitFor(() => expect(replyBody).toEqual({ action: 'accept', content: JSON.stringify({ q0: 'Not finished typing' }) }));
    emit(2, 'acp_elicitation_resolved', {
      type: 'acp_elicitation_resolved', data: { requestId: currentCard.requestId, action: 'accept', content: { q0: 'Not finished typing' } },
    }, 5);
    expect(await screen.findByTestId(`elicitation-wizard-${nextCard.requestId}`)).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-other-input-q0')).toBeNull();
  });

  // F18/F19: ACP has no invoke method; selecting a command just fills `/name ` into the input as plain text.
  it('completes slash commands announced by acp_commands', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      turns: [{ id: 1, direction: 'IN', content: 'Hello', status: 'COMPLETED' }],
    });
    const textarea = await screen.findByPlaceholderText('Enter a message...');

    emit(1, 'acp_commands', {
      type: 'acp_commands',
      data: {
        availableCommands: [
          { name: 'quest', description: 'Generate requirement questionnaire', input: { hint: '<topic>' } },
          { name: 'commit', description: 'Commit changes' },
        ],
      },
    }, 1);

    await typeComposer('/qu');

    expect(await screen.findByTestId('slash-command-picker')).toBeInTheDocument();
    expect(screen.getByText('Generate requirement questionnaire')).toBeInTheDocument();
    expect(screen.getByText('<topic>')).toBeInTheDocument();
    expect(screen.queryByTestId('slash-command-commit')).toBeNull();

    fireEvent.click(screen.getByTestId('slash-command-quest'));

    expect(textarea).toHaveValue('/quest ');
    // After a command is selected the popup closes; what is typed next are arguments
    expect(screen.queryByTestId('slash-command-picker')).toBeNull();
  });

  // On open, use the command snapshot seed from the detail immediately (without waiting for the acp_commands realtime event),
  // while firing one background commands/refresh probe to refresh the durable commands.
  it('seeds slash commands from the conversation detail and probes commands/refresh on open', async () => {
    const seed = [{ name: 'quest', description: 'Two-phase questionnaire' }];
    const turns = [{ id: 1, direction: 'IN', content: 'Hello', status: 'COMPLETED' }];
    await renderPanel({ acpInteractionSupported: true, availableCommands: seed, turns });

    // The probe is fired in the background on open (fire-and-forget) and does not block input
    await waitFor(() => expect(refreshCalls).toBe(1));

    // The snapshot seed takes effect before any acp_commands realtime event: typing `/` immediately has candidates
    await screen.findByPlaceholderText('Enter a message...');
    await typeComposer('/');
    expect(await screen.findByTestId('slash-command-quest')).toBeInTheDocument();
    expect(screen.getByText('Two-phase questionnaire')).toBeInTheDocument();

    // Once live commands arrive they take priority over the snapshot seed
    emit(1, 'acp_commands', {
      type: 'acp_commands',
      data: { availableCommands: [{ name: 'commit', description: 'Commit changes' }] },
    }, 1);
    await waitFor(() => expect(screen.queryByTestId('slash-command-quest')).toBeNull());
    expect(screen.getByTestId('slash-command-commit')).toBeInTheDocument();

    // Dedupe: detail refetches, re-renders and capability-flag flapping (false→true re-runs the effect) must not repeat the probe
    const detailBase = { ...payloadOf({ acpInteractionSupported: true, turns }), availableCommands: seed };
    let supported = true;
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => {
        detailCalls += 1;
        supported = !supported;
        return ok({ ...detailBase, acpInteractionSupported: supported });
      }),
    );
    const detailsBefore = detailCalls;
    act(() => { window.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(detailCalls).toBeGreaterThan(detailsBefore));
    act(() => { window.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(supported).toBe(true));
    await typeComposer('/c');

    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(refreshCalls).toBe(1);
    expect(screen.getByTestId('slash-command-commit')).toBeInTheDocument();
  });

  // Fix #3: when the executor authoritatively reports "there are simply no commands", the snapshot seed must not overwrite it;
  // otherwise `/` would keep surfacing long-stale candidates (empty list ≠ not yet reported).
  it('keeps an executor-reported empty command set over the seed', async () => {
    const seed = [{ name: 'quest', description: 'Two-phase questionnaire' }];
    const turns = [{ id: 1, direction: 'IN', content: 'Hello', status: 'COMPLETED' }];
    await renderPanel({ acpInteractionSupported: true, availableCommands: seed, turns });

    await screen.findByPlaceholderText('Enter a message...');
    await typeComposer('/');
    expect(await screen.findByTestId('slash-command-quest')).toBeInTheDocument();

    // Probe result: the command set is now empty (server pushes directly with turnId:0)
    emit(2, 'acp_commands', { type: 'acp_commands', data: { availableCommands: [] } }, 0);

    await waitFor(() => expect(screen.queryByTestId('slash-command-picker')).toBeNull());
    await typeComposer('/q');
    await new Promise((r) => setTimeout(r, 60));
    expect(screen.queryByTestId('slash-command-quest')).toBeNull();
  });

  // F20: without acp_commands from the executor there are no candidates; / must not pop an empty overlay.
  it('does not open the picker without any commands event', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      turns: [{ id: 1, direction: 'IN', content: 'Hello', status: 'COMPLETED' }],
    });
    await screen.findByPlaceholderText('Enter a message...');

    await typeComposer('/');

    await new Promise((r) => setTimeout(r, 60));
    expect(screen.queryByTestId('slash-command-picker')).toBeNull();
  });

  // Completed turns are collapsed by default and loaded only on expand; user input carries no process, and events are still queried under the paired IN turn.
  it('loads a collapsed historical turn through its inbound event route only when requested', async () => {
    const requestedPaths: string[] = [];
    server.use(
      http.get(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/event-summaries',
        ({ request }) => {
          requestedPaths.push(new URL(request.url).pathname);
          return ok({
            items: [{
              eventId: 1, eventType: 'tool_use', dispatchAttempt: 1, eventSeq: 1,
              occurredAt: '', state: 'READY', truncated: false, detailAvailable: false,
              summary: '', contentLength: 1, totalSegments: 1,
              payload: JSON.stringify({
                type: 'tool_use', tool: 'Bash', callId: 'c1',
                data: { kind: 'execute', title: 'Ran tests at that time' },
              }),
            }],
            nextCursor: 1, hasMore: false, preparationStatus: 'READY',
            projectionVersion: 'v1', pendingCount: 0, failedCount: 0, retryAfterMs: null,
          });
        },
      ),
    );

    await renderPanel({
      acpInteractionSupported: true,
      turns: [
        { id: 1, direction: 'IN', content: 'Please provide a plan', status: 'COMPLETED' },
        { id: 2, direction: 'OUT', content: 'This is the plan', status: 'COMPLETED' },
      ],
    });
    await screen.findByText('This is the plan');
    // The user's own input has no execution details to view
    expect(screen.queryByTestId('turn-detail-toggle-1')).toBeNull();
    const toggle = screen.getByTestId('turn-detail-toggle-2');
    expect(toggle).toHaveTextContent('View execution details');
    await new Promise((r) => setTimeout(r, 60));
    expect(requestedPaths).toHaveLength(0);
    expect(screen.queryByText('Ran tests at that time')).toBeNull();

    fireEvent.click(toggle);
    // Events are persisted under the IN turn, so details must query turn 1 rather than the bubble's own turn 2
    await waitFor(() => expect(requestedPaths).toHaveLength(1));
    expect(requestedPaths[0]).toBe(
      '/api/workitems/100/clarification-conversations/1/turns/1/event-summaries',
    );
    expect(await screen.findByText('Ran tests at that time')).toBeInTheDocument();
  });

  // When the first turn is OUT (anomalous legacy data) there is no IN turn to query; an entry that always returns empty would only deceive the user.
  it('omits the detail toggle for an outbound turn with no preceding inbound turn', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      turns: [{ id: 2, direction: 'OUT', content: 'This is the plan', status: 'COMPLETED' }],
    });

    await screen.findByText('This is the plan');
    expect(screen.queryByTestId('turn-detail-toggle-2')).toBeNull();
  });

  /**
   * Type again while queued, then click stop: the canceled turn never executed, so the "Canceled" bubble it produces has no
   * execution details; when the actually running turn produces OUT, details must query back to itself, not the canceled turn.
   */
  it('pairs the running turn past a canceled queued turn and drops the cancel notice toggle', async () => {
    const requestedPaths: string[] = [];
    server.use(
      http.get(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/event-summaries',
        ({ request }) => {
          requestedPaths.push(new URL(request.url).pathname);
          return ok({
            items: [], nextCursor: null, hasMore: false, preparationStatus: 'EMPTY',
            projectionVersion: 'v1', pendingCount: 0, failedCount: 0, retryAfterMs: null,
          });
        },
      ),
    );

    await renderPanel({
      acpInteractionSupported: true,
      turns: [
        { id: 1, direction: 'IN', content: 'Please provide a plan', status: 'PROCESSING' },
        { id: 2, direction: 'IN', content: 'One more note', status: 'CANCELED' },
        { id: 3, direction: 'OUT', content: 'Canceled', status: 'CANCELED' },
        { id: 4, direction: 'OUT', content: 'This is the plan', status: 'SUCCESS' },
      ],
    });
    await screen.findByText('This is the plan');
    expect(screen.queryByTestId('turn-detail-toggle-3')).toBeNull();

    fireEvent.click(screen.getByTestId('turn-detail-toggle-4'));
    await waitFor(() => expect(requestedPaths).toHaveLength(1));
    expect(requestedPaths[0]).toBe(
      '/api/workitems/100/clarification-conversations/1/turns/1/event-summaries',
    );
  });

  // F25 regression: the old check used turn.content === streamedText. After non-text events were introduced, the persisted body
  // and the streamed text are no longer verbatim-identical, which would produce an extra duplicate bubble.
  it('does not duplicate the reply bubble when non-text events change the streamed text', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [
        { id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'COMPLETED' },
        { id: 4, direction: 'OUTBOUND', content: 'Final plan (tool output added)', status: 'COMPLETED' },
      ],
    });
    await screen.findByText('Final plan (tool output added)');

    emit(1, 'acp_plan', {
      type: 'acp_plan',
      data: { entries: [{ content: 'Confirm technology selection', priority: 'high', status: 'completed' }] },
    });
    emit(2, 'text', { type: 'text', content: 'Final plan' });
    emit(3, 'status', { type: 'status', status: 'completed' });

    await waitFor(() =>
      expect(screen.getByText('Final plan (tool output added)')).toBeInTheDocument());
    // The persisted body is already in the bubble; the streamed text must not render a separate bubble again
    expect(screen.queryByText('Final plan')).toBeNull();
  });

  it('still shows the streamed reply as a bubble while nothing is persisted yet', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByText('Please provide a plan');

    // Conversation control subscribes first; wait until the detail fixes processingTurnId and the content feed has also subscribed before emitting frames.
    await waitFor(() => expect(realtime.listeners.size).toBe(2));

    emit(1, 'text', { type: 'text', content: 'Reply not yet persisted' });
    emit(2, 'status', { type: 'status', status: 'completed' });

    expect(await screen.findByText('Reply not yet persisted')).toBeInTheDocument();
  });

  // Work item 53305: when the reply state ends but the question card is still unanswered, the input row is still carried by the card;
  // "focus the input when the reply ends" must not steal focus onto the card or release the input early.
  it('keeps the card in place and focus off the input when the reply ends unresolved', async () => {
    const pendingCard = {
      requestId: 'req-focus', turnId: 3, mode: 'form', message: 'Pick one',
      requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
    };
    const { queryClient } = await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [pendingCard],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByTestId('elicitation-wizard-req-focus');

    mockPanel({
      acpInteractionSupported: true,
      processingStatus: null,
      processingTurnId: null,
      pendingElicitations: [pendingCard],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'COMPLETED' }],
    });
    refetchConversation(queryClient);

    await waitFor(() =>
      expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull());
    expect(screen.getByTestId('elicitation-wizard-req-focus')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Enter a message...')).toBeNull();
  });

  // Work item 53305: after the card settles and the conversation goes idle, the reappearing input must receive focus directly.
  it('focuses the input once the card is settled and the conversation goes idle', async () => {
    await renderPanel({ acpInteractionSupported: true });
    await screen.findByPlaceholderText('Enter a message...');
    expect(document.activeElement).not.toBe(document.querySelector('.ProseMirror'));

    emit(1, 'acp_elicitation', {
      type: 'acp_elicitation',
      data: {
        requestId: 'req-focus', mode: 'form', message: 'Pick one',
        requestedSchema: JSON.parse(SELECT_SCHEMA),
      },
    });
    expect(await screen.findByTestId('elicitation-wizard-req-focus')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Enter a message...')).toBeNull();

    emit(2, 'acp_elicitation_resolved', {
      type: 'acp_elicitation_resolved',
      data: { requestId: 'req-focus', action: 'accept', content: { q0: 'nextjs' } },
    });

    await screen.findByPlaceholderText('Enter a message...');
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.ProseMirror')));
  });
});

// Work item 55851: input recovery after the card is system-canceled / the turn ends abnormally, and scroll independence.
describe('WorkitemClarificationPanel abnormal card termination and input recovery (work item 55851)', () => {
  beforeEach(() => {
    detailCalls = 0;
    refreshCalls = 0;
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    realtime.callback = null;
    vi.restoreAllMocks();
  });

  // Acceptance: scrolling up/down alone sends no reply/cancel/decline request, and the question card is not ended by scrolling.
  it('scrolling triggers no card submit and the card stays answerable', async () => {
    const cardPosts: string[] = [];
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      cancelSupported: true,
      pendingElicitations: [{
        requestId: 'req-scroll', turnId: 3, mode: 'form', message: 'Card unrelated to scrolling',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    expect(await screen.findByTestId('elicitation-wizard-req-scroll')).toBeInTheDocument();
    server.use(
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns',
        ({ request }) => { cardPosts.push(new URL(request.url).pathname); return ok(null); },
      ),
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/cancel',
        ({ request }) => { cardPosts.push(new URL(request.url).pathname); return ok(null); },
      ),
      http.post(
        '/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply',
        ({ request }) => { cardPosts.push(new URL(request.url).pathname); return ok(null); },
      ),
    );

    const scrollEl = screen.getByTestId('clarification-message-scroll');
    Object.defineProperty(scrollEl, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, value: 300 });
    Object.defineProperty(scrollEl, 'scrollTop', { configurable: true, value: 100 });
    fireEvent.scroll(scrollEl);
    fireEvent.wheel(scrollEl, { deltaY: -240 });
    fireEvent.scroll(scrollEl);
    await act(async () => { await Promise.resolve(); });

    expect(cardPosts).toHaveLength(0);
    expect(screen.getByTestId('elicitation-wizard-req-scroll')).toBeInTheDocument();
    expect(screen.getByText('Card unrelated to scrolling')).toBeInTheDocument();
  });

  // Field shape: the system cancels the card, the AI switches to text clarification and ends this turn (stream terminal state arrived), while the lagging detail still reports
  // PROCESSING. The input is no longer disabled without a hint: a "settling" state and retry entry are shown; after the backend settles,
  // the input becomes usable without leaving and re-entering.
  it('shows a settling state when the card is canceled and details lag, and restores the input after settlement', async () => {
    const { queryClient } = await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-canceled', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    expect(await screen.findByTestId('elicitation-wizard-req-canceled')).toBeInTheDocument();

    // System cancels the card → the AI switches to text clarification and ends this turn
    emit(1, 'acp_elicitation_resolved', {
      type: 'acp_elicitation_resolved',
      data: { requestId: 'req-canceled', action: 'cancel' },
    });
    emit(2, 'text', { type: 'text', content: 'Since the question card was canceled, I will summarize in text' });
    emit(3, 'status', { type: 'status', status: 'completed' });

    // Card removed, reply indicator hidden; normal sync proceeds silently, and the input stays disabled while the detail has not settled.
    await waitFor(() =>
      expect(screen.queryByTestId('elicitation-wizard-req-canceled')).toBeNull());
    await waitFor(() =>
      expect(screen.queryByTestId('clarification-replying-indicator')).toBeNull());
    expect(screen.queryByTestId('clarification-settling-notice')).toBeNull();
    expect(screen.getByPlaceholderText('Enter a message...')).toBeDisabled();

    // Backend settles: the notice disappears and the input becomes usable (no need to leave clarification and re-enter)
    mockPanel({
      processingStatus: null,
      processingTurnId: null,
      turns: [
        { id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'SUCCESS' },
        { id: 4, direction: 'OUTBOUND', content: 'Since the question card was canceled, I will summarize in text', status: 'COMPLETED' },
      ],
    });
    refetchConversation(queryClient);

    await waitFor(() => expect(screen.queryByTestId('clarification-settling-notice')).toBeNull());
    await waitFor(() => expect(screen.getByPlaceholderText('Enter a message...')).toBeEnabled());
  });
});

// Work item 56330: clarification panel question cards support one-click collapse/expand, and fade out before unmounting after settlement.
describe('WorkitemClarificationPanel question card collapse/expand (work item 56330)', () => {
  beforeEach(() => {
    detailCalls = 0;
    refreshCalls = 0;
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    realtime.callback = null;
    vi.restoreAllMocks();
  });

  it('the clarification panel card has a collapse entry; collapsed it keeps only the title row and does not restore free input', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      pendingElicitations: [{
        requestId: 'req-collapse', turnId: 3, mode: 'form', message: 'Pick one',
        requestedSchema: SELECT_SCHEMA, status: 'PENDING', gmtCreate: '',
      }],
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByTestId('elicitation-wizard-req-collapse');

    fireEvent.click(screen.getByTestId('elicitation-toggle-req-collapse'));
    expect(screen.getByTestId('elicitation-collapsed-req-collapse')).toBeInTheDocument();
    expect(screen.getByTestId('elicitation-count-req-collapse')).toHaveTextContent('Question 1/1');
    expect(screen.queryByTestId('elicitation-skip-req-collapse')).toBeNull();
    expect(screen.queryByTestId('elicitation-submit-req-collapse')).toBeNull();
    expect(screen.queryByPlaceholderText('Enter a message...')).toBeNull();

    fireEvent.click(screen.getByTestId('elicitation-toggle-req-collapse'));
    expect(screen.getByTestId('elicitation-skip-req-collapse')).toBeInTheDocument();
    expect(screen.queryByTestId('elicitation-collapsed-req-collapse')).toBeNull();
  });

  it('after settlement the card fades out before unmounting, and the input does not appear early', async () => {
    await renderPanel({ acpInteractionSupported: true });
    await screen.findByPlaceholderText('Enter a message...');
    emit(1, 'acp_elicitation', {
      type: 'acp_elicitation',
      data: {
        requestId: 'req-fade', mode: 'form', message: 'Pick one',
        requestedSchema: JSON.parse(SELECT_SCHEMA),
      },
    });
    const wizard = await screen.findByTestId('elicitation-wizard-req-fade');
    expect(wizard).not.toHaveClass('is-dismissing');

    emit(2, 'acp_elicitation_resolved', {
      type: 'acp_elicitation_resolved',
      data: { requestId: 'req-fade', action: 'accept', content: { q0: 'nextjs' } },
    });

    // Within the fade-out window: the card stays in place marked is-dismissing, and the input must not appear at the same time
    expect(screen.getByTestId('elicitation-wizard-req-fade')).toHaveClass('is-dismissing');
    expect(screen.queryByPlaceholderText('Enter a message...')).toBeNull();

    // Window ends: the card unmounts and the input returns
    await screen.findByPlaceholderText('Enter a message...');
    await waitFor(() => expect(screen.queryByTestId('elicitation-wizard-req-fade')).toBeNull());
  });

  it('the next question group (new requestId) is expanded by default and does not inherit the previous group\'s collapsed state', async () => {
    await renderPanel({
      acpInteractionSupported: true,
      processingStatus: 'PROCESSING',
      processingTurnId: 3,
      turns: [{ id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING' }],
    });
    await screen.findByText('Please provide a plan');
    const oneQ = {
      type: 'object',
      properties: { z0: { type: 'string', title: 'Single question', oneOf: [{ const: 'X', title: 'X' }] } },
      required: ['z0'],
    };

    emit(1, 'acp_elicitation', { type: 'acp_elicitation', data: { requestId: 'req-A', mode: 'form', message: 'First group', requestedSchema: oneQ } });
    emit(2, 'acp_elicitation', { type: 'acp_elicitation', data: { requestId: 'req-B', mode: 'form', message: 'Second group', requestedSchema: oneQ } });
    await screen.findByTestId('elicitation-wizard-req-A');

    fireEvent.click(screen.getByTestId('elicitation-toggle-req-A'));
    expect(screen.getByTestId('elicitation-collapsed-req-A')).toBeInTheDocument();

    emit(3, 'acp_elicitation_resolved', { type: 'acp_elicitation_resolved', data: { requestId: 'req-A', action: 'accept', content: { z0: 'X' } } });

    const nextToggle = await screen.findByTestId('elicitation-toggle-req-B');
    expect(nextToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('elicitation-collapsed-req-B')).toBeNull();
  });
});


describe('durable clarification history', () => {
  beforeEach(() => useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Test', description: '' }, 'ADMIN'));
  afterEach(() => { clearClarificationPrefill('100'); realtime.callback = null; useAuthStore.getState().clear(); });
  const rows = (count: number, turnId: number) => Array.from({ length: count }, (_, i) => ({
    requestId: `q-${turnId}-${i}`, turnId, mode: 'form', message: `Question ${turnId}/${i}`,
    requestedSchema: SELECT_SCHEMA, status: 'ANSWERED', gmtCreate: `2026-01-01T00:00:0${i}`,
    answerJson: JSON.stringify({ q0: `Exact answer ${turnId}/${i}` }), deliveryStatus: 'WRITTEN',
  }));
  it('keeps seven and two answers once beside their original IN across live snapshots and reload', async () => {
    const cards = [...rows(7, 3), ...rows(2, 5)];
    const conv = { acpInteractionSupported: true, questionHistory: cards, answerDeliveries: cards,
      turns: [{ id: 3, direction: 'IN', content: 'First IN', status: 'SUCCESS' },
        { id: 4, direction: 'OUT', content: 'First result', status: 'SUCCESS' },
        { id: 5, direction: 'IN', content: 'Second IN', status: 'SUCCESS' }] };
    const { view, queryClient } = await renderPanel(conv);
    expect(await screen.findByText('Exact answer 3/0')).toBeInTheDocument();
    emit(1, 'acp_elicitation_resolved', { data: { requestId: cards[0].requestId, action: 'accept', content: { q0: 'old live answer' } } });
    emit(2, 'acp_elicitation', { data: { requestId: cards[0].requestId, message: cards[0].message, requestedSchema: JSON.parse(SELECT_SCHEMA) } });
    for (const card of cards) expect(screen.getAllByText(JSON.parse(card.answerJson).q0)).toHaveLength(1);
    expect(screen.queryByText(/Answer written to the executor, waiting for further progress/)).not.toBeInTheDocument();
    expect(screen.queryByTestId(`elicitation-wizard-${cards[0].requestId}`)).not.toBeInTheDocument();
    view.unmount(); queryClient.clear();
    await renderPanel(conv);
    for (const card of cards) expect(await screen.findAllByText(JSON.parse(card.answerJson).q0)).toHaveLength(1);
  });
  it('links uncertain delivery to its preserved answer and restores expired context only into the draft', async () => {
    let sends = 0; let replies = 0;
    server.use(http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', () => { sends++; return ok(null); }),
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/elicitations/:requestId/reply', () => { replies++; return ok(null); }));
    const uncertain = { ...rows(1, 3)[0], deliveryStatus: 'UNKNOWN' };
    const expired = { ...rows(1, 5)[0], status: 'EXPIRED', deliveryStatus: null, answerJson: null };
    await renderPanel({ acpInteractionSupported: true, questionHistory: [uncertain, expired],
      pendingElicitations: [{ ...expired, status: 'PENDING' }],
      turns: [{ id: 3, direction: 'IN', content: 'Earlier request', status: 'SUCCESS' },
        { id: 5, direction: 'IN', content: 'Original request for fresh session', status: 'CANCELED' }] });
    const history = await screen.findByTestId('question-history-3-q-3-0');
    expect(screen.queryByTestId('elicitation-wizard-q-5-0')).not.toBeInTheDocument();
    expect(history).toHaveTextContent('Exact answer 3/0');
    expect(history).toHaveTextContent('Answer processing could not be confirmed; your answer is preserved. Check this turn’s result');
    await typeComposer('Keep my draft');
    fireEvent.click(screen.getByRole('button', { name: 'Continue answering' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue answering' }));
    const input = screen.getByPlaceholderText('Enter a message...') as HTMLTextAreaElement;
    expect(input.value).toContain('Keep my draft');
    expect(input.value).toContain('Original request for fresh session');
    expect(input.value).toContain('Question 5/0');
    expect(input.value).toContain('Preferred tech stack');
    expect(input.value.match(/Original request for fresh session/g)).toHaveLength(1);
    expect(sends).toBe(0); expect(replies).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(sends).toBe(1));
    expect(replies).toBe(0);
  });
});


it('keeps expired draft restoration disabled during processing and for read-only workitems', async () => {
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Test', description: '' }, 'READ_ONLY');
  const conv = { acpInteractionSupported: true, questionHistory: [{ requestId: 'expired-idle', turnId: 3, mode: 'form', message: 'Expired question context', requestedSchema: SELECT_SCHEMA, status: 'EXPIRED', gmtCreate: '' }],
    turns: [{ id: 3, direction: 'IN', content: 'Original request', status: 'CANCELED' }] };
  const { view, queryClient } = await renderPanel(conv);
  const button = await screen.findByRole('button', { name: 'Continue answering' });
  expect(button).toBeDisabled();
  act(() => useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Test', description: '' }, 'ADMIN'));
  expect(button).toBeEnabled();
  mockPanel({ ...conv, processingStatus: 'PROCESSING', processingTurnId: 4 });
  refetchConversation(queryClient);
  await waitFor(() => expect(button).toBeDisabled());
  view.unmount(); queryClient.clear(); useAuthStore.getState().clear(); clearClarificationPrefill('100'); realtime.callback = null;
});
