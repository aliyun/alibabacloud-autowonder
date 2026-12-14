import { useAuthStore } from '@/shared/auth/store';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useRealtime } from '@/shared/realtime/useRealtime';
import { ApiError, ErrorCodes } from '@/shared/types/common';
import * as api from './api';
import { buildTimeline } from './timeline';
import { createEventDisplaySource, summaryItemsToEvents } from './eventDisplay';
import { useEventSummaryFeed } from './useEventSummaryFeed';
import type {
  AcpSlashCommand,
  ClarificationTurnEvent,
  ConversationRealtimeEvent,
  ProviderEventPayload,
} from './types';

/** Auto-retry cap for transient failures (network/5xx): after that, hand off to an explicit error state + manual retry to avoid request storms. */
export const CLARIFICATION_QUERY_MAX_RETRY = 2;
/** Fixed short-interval retry: transient jitter usually recovers within a second; exponential backoff here would only slow down first-screen error feedback. */
export const CLARIFICATION_QUERY_RETRY_DELAY_MS = 300;

/** Client/permission business codes: retrying is pointless (401/403/404/ownership validation failure); fail directly with the real reason. */
const CLARIFICATION_NON_RETRYABLE_CODES = new Set([
  ErrorCodes.UNAUTHORIZED,
  ErrorCodes.NO_PERMISSION,
  ErrorCodes.NOT_FOUND,
  ErrorCodes.WORKSPACE_NOT_MEMBER,
  ErrorCodes.WORKSPACE_ACCESS_INSUFFICIENT,
  ErrorCodes.ORG_NOT_FOUND_OR_NO_PERMISSION,
  '10001', // PARAM_INVALID: conversation does not exist or does not belong to the current work item
]);

export function isClarificationNonRetryableError(error: unknown): boolean {
  return error instanceof ApiError && CLARIFICATION_NON_RETRYABLE_CODES.has(error.code);
}

/** Bounded retry for history list/detail: client errors fail immediately, everything else auto-retries at most 2 times. */
export function clarificationQueryRetry(failureCount: number, error: unknown): boolean {
  if (isClarificationNonRetryableError(error)) return false;
  return failureCount < CLARIFICATION_QUERY_MAX_RETRY;
}

export function useClarificationConversations(workitemId: number | string, agentId: number | null) {
  return useQuery({
    queryKey: ['workitem', workitemId, 'clarification-conversations', agentId],
    queryFn: () => api.listClarificationConversations(workitemId, agentId!),
    enabled: !!workitemId && !!agentId,
    retry: clarificationQueryRetry,
    retryDelay: () => CLARIFICATION_QUERY_RETRY_DELAY_MS,
  });
}

/**
 * Most recent clarification conversation at the work-item level (across agents): resolve it first when entering the panel; on a hit, skip the agent-picker page.
 * Only enabled when there is no URL context; both failure and "no conversation" are left to the caller to fall back to the local-memory path.
 */
export function useLatestClarificationConversation(
  workitemId: number | string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['workitem', workitemId, 'clarification-latest-conversation'],
    queryFn: () => api.getLatestClarificationConversation(workitemId),
    enabled: !!workitemId && enabled,
    retry: clarificationQueryRetry,
    retryDelay: () => CLARIFICATION_QUERY_RETRY_DELAY_MS,
    staleTime: 0,
  });
}

export function useClarificationConversation(workitemId: number | string, conversationId: number | null) {
  return useQuery({
    queryKey: ['workitem', workitemId, 'clarification-conversation', conversationId],
    queryFn: () => api.getClarificationConversation(workitemId, conversationId!),
    enabled: !!workitemId && !!conversationId,
    // Periodic polling fallback while replying: if a terminal real-time event is lost (disconnect/push failure),
    // relying solely on event-triggered invalidation would leave the conversation stuck in PROCESSING forever, with loading and input-disable deadlocked.
    refetchInterval: (query) => clarificationConversationRefetchInterval(query.state.data),
    retry: clarificationQueryRetry,
    retryDelay: () => CLARIFICATION_QUERY_RETRY_DELAY_MS,
  });
}

export const CLARIFICATION_PROCESSING_POLL_MS = 3000;

/** Both processing and queued mean "reply not finished"; this is the basis for deciding input availability. */
export function isClarificationReplyingStatus(status: string | null | undefined): boolean {
  return status === 'PROCESSING' || status === 'QUEUED';
}

/** Return the polling interval while replying; otherwise turn polling off. */
export function clarificationConversationRefetchInterval(
  data: { processingStatus?: string | null; answerDeliveries?: { deliveryStatus?: string | null }[] | null } | null | undefined,
): number | false {
  return (isClarificationReplyingStatus(data?.processingStatus)
    || data?.answerDeliveries?.some(card => card.deliveryStatus === 'SAVED' || card.deliveryStatus === 'RECEIVED'))
    ? CLARIFICATION_PROCESSING_POLL_MS
    : false;
}

export function useCreateClarificationConversation(workitemId: number | string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agentId: number) => api.getOrCreateClarificationConversation(workitemId, agentId),
    onSuccess: (_data, agentId) => {
      queryClient.invalidateQueries({
        queryKey: ['workitem', workitemId, 'clarification-conversations', agentId],
      });
    },
  });
}

export interface SubmitClarificationTurnVariables {
  content: string;
  attachmentIds?: number[];
  clientMessageId?: string;
}

export function useSubmitClarificationTurn(workitemId: number | string, conversationId: number | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (variables: SubmitClarificationTurnVariables) =>
      api.submitClarificationTurn(workitemId, conversationId!, variables.content, {
        attachmentIds: variables.attachmentIds,
        clientMessageId: variables.clientMessageId,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['workitem', workitemId, 'clarification-conversation', conversationId],
      });
    },
  });
}

export interface UploadClarificationAttachmentVariables {
  file: File;
  signal?: AbortSignal;
}

/** Upload lands on the server immediately (not yet bound to a turn); a failed-send retry does not need to re-upload. */
export function useUploadClarificationAttachment(
  workitemId: number | string,
  conversationId: number | null,
) {
  return useMutation({
    mutationFn: (variables: UploadClarificationAttachmentVariables) =>
      api.uploadClarificationAttachment(
        workitemId, conversationId!, variables.file, { signal: variables.signal },
      ),
  });
}

export function useDeleteClarificationAttachment(
  workitemId: number | string,
  conversationId: number | null,
) {
  return useMutation({
    mutationFn: (attachmentId: number) =>
      api.deleteClarificationAttachment(workitemId, conversationId!, attachmentId),
  });
}

export function useCancelClarificationTurn(workitemId: number | string, conversationId: number | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (turnId: number) =>
      api.cancelClarificationTurn(workitemId, conversationId!, turnId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['workitem', workitemId, 'clarification-conversation', conversationId],
      });
    },
  });
}

export interface StreamedEvent {
  dispatchAttempt?: number;
  eventSeq: number;
  turnId: number;
  eventType: string;
  payload: ProviderEventPayload | null;
  receivedAt: number;
}

export function useClarificationEvents(
  workitemId: number | string,
  conversationId: number | null,
  processingTurnId: number | null | undefined,
) {
  const workspaceId = useAuthStore(state => state.currentWorkspace?.id);
  const userId = useAuthStore(state => state.user?.id);
  const queryClient = useQueryClient();
  const [streamedEvents, setStreamedEvents] = useState<StreamedEvent[]>([]);
  // Slash commands are a conversation-level capability, stored independently of the turn event stream: written by real-time acp_commands events,
  // reset only when switching conversations, never cleared by each turn's resetStreamedEvents (otherwise by the time input is available `/`
  // would long have no candidates).
  // null = executor has not reported yet (use the snapshot seed brought back by conversation detail); [] = reported and genuinely
  // has no commands (authoritative conclusion, must not be overwritten by the seed). The two have different semantics and must not be merged into an empty array.
  const [durableCommands, setDurableCommands] = useState<AcpSlashCommand[] | null>(null);
  const lastEventSeqRef = useRef(0);
  const seenEventsRef = useRef(new Set<string>());
  const invalidationTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const retryTimer1Ref = useRef<ReturnType<typeof setTimeout>>();
  const retryTimer2Ref = useRef<ReturnType<typeof setTimeout>>();

  const recoverRef = useRef<() => void>(() => {});
  const channel = conversationId ? `conversation:${conversationId}` : null;

  // The activity stream has migrated to the unified summary/body pipeline: control messages still go through real-time events independently,
  // bodies and tool processes are incrementally filled by publish cursor, no longer relying on the old array API and 15-second full recovery.
  const summarySource = useMemo(
    () => createEventDisplaySource(
      `/api/workitems/${workitemId}/clarification-conversations/${conversationId ?? 0}`,
    ),
    [conversationId, workitemId],
  );
  // The summary feed follows "the currently displayed turn" rather than processingTurnId: after a turn ends it must still compensate through
  // scan and publish completion (the tail from hidden pages/disconnects/lost notifications); it must not stop polling and drop the tail as soon as a terminal state is reached.
  const [feedTurnId, setFeedTurnId] = useState<number | null>(processingTurnId ?? null);
  const processingTurnIdRef = useRef(processingTurnId);
  processingTurnIdRef.current = processingTurnId;
  useEffect(() => {
    setFeedTurnId(processingTurnIdRef.current ?? null);
  }, [conversationId]);
  useEffect(() => {
    if (processingTurnId != null) setFeedTurnId(processingTurnId);
  }, [processingTurnId]);
  useEffect(() => {
    if (streamedEvents.length === 0) return;
    const latestTurnId = streamedEvents[streamedEvents.length - 1].turnId;
    setFeedTurnId((previous) => (previous == null || latestTurnId > previous
      ? latestTurnId : previous));
  }, [streamedEvents]);
  const summaryFeed = useEventSummaryFeed({
    source: summarySource,
    conversationId,
    turnId: feedTurnId,
    enabled: !!conversationId && feedTurnId != null,
    // Only turns still executing need sustained high-frequency polling; within the terminal window the feed decides when to stop based on readiness state.
    processing: feedTurnId != null && feedTurnId === processingTurnId,
    // The real-time process only appends: already-displayed events are not trimmed by the window cap, nor rebuilt when a running turn completes.
    keepAllEvents: true,
  });
  const pendingOrdinary = useRef<ConversationRealtimeEvent[]>([]);
  useEffect(() => {
    const matching = pendingOrdinary.current.filter(event => event.turnId === feedTurnId);
    pendingOrdinary.current = [];
    for (const event of matching) summaryFeed.receive(event);
  }, [feedTurnId, summaryFeed.receive]);
  recoverRef.current = summaryFeed.resume;

  useRealtime(channel, {
    enabled: !!conversationId,
    onReconnect: () => recoverRef.current(),
    onEvent: useCallback((event) => {
      if (event.type !== 'CONVERSATION_TURN_EVENT') return;
      const payload = event.payload as ConversationRealtimeEvent | null;
      if (!payload || payload.conversationId !== conversationId) return;
      lastEventSeqRef.current = payload.eventSeq;
      // Ordinary public content is owned by the bounded shared feed, including its live tail.
      if (!['status', 'error', 'acp_commands'].includes(payload.eventType)
        && !payload.eventType.startsWith('acp_elicitation')) {
        if (feedTurnId === payload.turnId) summaryFeed.receive(payload);
        else {
          pendingOrdinary.current = [...pendingOrdinary.current.slice(-127), payload];
          setFeedTurnId(previous => previous == null || payload.turnId > previous ? payload.turnId : previous);
        }
        return;
      }

      const dedupKey = `${payload.turnId}:${payload.dispatchAttempt ?? 0}:${payload.eventSeq}`;
      if (seenEventsRef.current.has(dedupKey)) return;
      seenEventsRef.current.add(dedupKey);
      if (seenEventsRef.current.size > 2048) {
        seenEventsRef.current.delete(seenEventsRef.current.values().next().value!);
      }

      lastEventSeqRef.current = payload.eventSeq;

      if (payload.eventType === 'acp_commands') {
        // Commands are a conversation-level capability and go through independent durable state; never enter the turn event stream (server-pushed turnId:0
        // would pollute targetTurnId/streamedText). Dedup and seq still advance under the unified basis.
        setDurableCommands(payload.payload?.data?.availableCommands ?? []);
        return;
      }

      setStreamedEvents((prev) => [
        ...prev.filter(previous => previous.turnId === payload.turnId).slice(-255),
        {
          dispatchAttempt: payload.dispatchAttempt ?? 0,
          eventSeq: payload.eventSeq,
          turnId: payload.turnId,
          eventType: payload.eventType,
          payload: payload.payload,
          receivedAt: Date.now(),
        },
      ]);

      if (payload.eventType === 'status' || payload.eventType === 'error') {
        const queryKey = ['workitem', workitemId, 'clarification-conversation', conversationId];
        clearTimeout(invalidationTimerRef.current);
        clearTimeout(retryTimer1Ref.current);
        clearTimeout(retryTimer2Ref.current);
        invalidationTimerRef.current = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey });
        }, 1500);
        retryTimer1Ref.current = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey });
        }, 4000);
        retryTimer2Ref.current = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey });
        }, 7000);
      }
    }, [conversationId, workitemId, queryClient, feedTurnId, summaryFeed.receive]),
  });

  useEffect(() => {
    setStreamedEvents([]);
    pendingOrdinary.current = [];
    setDurableCommands(null);
    lastEventSeqRef.current = 0;
    seenEventsRef.current = new Set();
    return () => {
      clearTimeout(invalidationTimerRef.current);
      clearTimeout(retryTimer1Ref.current);
      clearTimeout(retryTimer2Ref.current);
    };
  }, [conversationId, workspaceId, userId]);

  // The unified summary pipeline fills the current turn: merge by eventId/revision; late-arriving bodies overwrite
  // old entries rather than being dropped by the seen set; acp_commands still only goes through the conversation-level durable channel.
  useEffect(() => {
    // Merge into "the currently displayed turn" rather than the processing turn: tails filled after the terminal state must also enter the current bubble.
    if (feedTurnId == null) return;
    const additions = summaryItemsToEvents(summaryFeed.items, feedTurnId)
      .filter(event => event.eventType !== 'acp_commands')
      .map(event => ({ ...event, receivedAt: Date.now() }));
    setStreamedEvents(previous => {
      const controls = previous.filter(event => event.turnId === feedTurnId
        && (['status', 'error'].includes(event.eventType) || event.eventType.startsWith('acp_elicitation'))).slice(-256);
      const merged = new Map<string, StreamedEvent>(controls.map(event => [
        `${event.turnId}:${event.dispatchAttempt ?? 0}:${event.eventSeq}`, event,
      ]));
      for (const event of additions) {
        merged.set(`${event.turnId}:${event.dispatchAttempt ?? 0}:${event.eventSeq}`, event);
      }
      return [...merged.values()].sort((a, b) =>
        a.turnId - b.turnId
        || (a.dispatchAttempt ?? 0) - (b.dispatchAttempt ?? 0)
        || a.eventSeq - b.eventSeq);
    });
  }, [summaryFeed.items, feedTurnId]);

  const visibleEvents = useMemo(() => {
    if (streamedEvents.length === 0) return streamedEvents;
    // When there is no processing turn (after terminal state, before the conversation query has surfaced the next processingTurnId),
    // fall back to the last turnId in the event stream, rather than releasing all accumulated events — otherwise cross-turn
    // text events would be concatenated into streamedText, producing duplicate bubbles (root cause of work item 50720's rework).
    const targetTurnId = processingTurnId ?? streamedEvents[streamedEvents.length - 1].turnId;
    return streamedEvents.filter((e) => e.turnId === targetTurnId);
  }, [streamedEvents, processingTurnId]);

  const currentAttemptEvents = useMemo(() => {
    const attempt = visibleEvents.reduce((highest, event) => Math.max(highest, event.dispatchAttempt ?? 0), 0);
    return visibleEvents.filter(event => (event.dispatchAttempt ?? 0) === attempt
      || ((event.dispatchAttempt ?? 0) === 0 && event.eventType === 'status'));
  }, [visibleEvents]);

  const streamedText = useMemo(() => {
    let text = '';
    for (const ev of currentAttemptEvents) {
      if (ev.eventType === 'text' && ev.payload?.content) {
        text += ev.payload.content;
      }
    }
    return text;
  }, [currentAttemptEvents]);

  const terminalStatusOf = (ev: StreamedEvent): string | null =>
    ev.eventType === 'status' ? (ev.payload?.status?.toLowerCase() ?? null) : null;

  const streamedTurnCompleted = useMemo(
    () => currentAttemptEvents.some((ev) => terminalStatusOf(ev) === 'completed'),
    [currentAttemptEvents],
  );

  const streamedTurnCanceled = useMemo(
    () => currentAttemptEvents.some((ev) => terminalStatusOf(ev) === 'canceled'),
    [currentAttemptEvents],
  );

  /** Any terminal state (completed/failed/terminated) ends the replying state: restore input, hide the activity indicator. */
  const streamedTurnTerminated = useMemo(
    () => currentAttemptEvents.some((ev) => {
      const status = terminalStatusOf(ev);
      return status === 'completed' || status === 'failed' || status === 'canceled';
    }),
    [currentAttemptEvents],
  );

  const timeline = useMemo(() => [
    ...summaryFeed.timeline.filter(node => node.id === 'history-earlier'),
    ...buildTimeline(visibleEvents),
    ...summaryFeed.timeline.filter(node => node.id === 'history-later' || node.id === 'history-latest'),
  ], [summaryFeed.timeline, visibleEvents]);

  /** Slash commands are a conversation-level capability: expose the durable state directly (written by real-time acp_commands events, reset only
   *  when switching conversations), no longer derived from streamedEvents which is cleared every turn — otherwise by the time the input box is available
   *  the `/` candidates would long be gone.
   *
   *  <p>null = this conversation has not received any acp_commands yet (the caller should fall back to the conversation detail's snapshot seed);
   *  [] = the executor has reported and genuinely has no commands, an authoritative conclusion that should not be overwritten back by the seed. */
  const availableCommands: AcpSlashCommand[] | null = durableCommands;

  const streamedTurnId = useMemo(() => {
    if (processingTurnId != null) return processingTurnId;
    return visibleEvents.length > 0 ? visibleEvents[visibleEvents.length - 1].turnId : null;
  }, [processingTurnId, visibleEvents]);

  /** Clear conversation-level accumulated events (equivalent to the reset on conversation switch): called after the streaming reply is persisted,
   *  to avoid leftover events being mis-rendered in the next turn, and to let the new turn accumulate from a clean state. */
  const resetStreamedEvents = useCallback(() => {
    setStreamedEvents([]);
    setFeedTurnId(null);
    pendingOrdinary.current = [];
    lastEventSeqRef.current = 0;
    seenEventsRef.current = new Set();
  }, []);

  return {
    streamedEvents: visibleEvents,
    timeline,
    availableCommands,
    streamedTurnId,
    lastEventSeq: lastEventSeqRef.current,
    streamedText,
    streamedTurnCompleted,
    streamedTurnCanceled,
    streamedTurnTerminated,
    /** Ready/partial-sync/unavailable and syncing states, for the panel to show meaningful process hints. */
    preparationStatus: summaryFeed.preparationStatus,
    syncing: summaryFeed.syncing,
    detailsError: summaryFeed.error,
    reloadDetails: summaryFeed.reload,
    resetStreamedEvents,
  };
}

const TERMINAL_TURN_STATUS = new Set(['COMPLETED', 'SUCCESS', 'CANCELED', 'FAILED']);

export function isOutboundTurnDirection(direction: string): boolean {
  return direction !== 'IN' && direction !== 'INBOUND';
}

/**
 * Find the IN turn id paired with a given OUT turn.
 *
 * Events are all persisted under IN turns (the server validates via findProcessingInbound before persisting turnId),
 * while an OUT turn is inserted only when its IN turn is ACKed, so the pairing is simply "the immediately preceding
 * IN turn". Querying the per-turn events endpoint with an OUT turn id would only ever return empty.
 */
export function findPairedInboundTurnId(
  turns: ReadonlyArray<{ id: number; direction: string; status?: string }>,
  outboundIndex: number,
): number | null {
  for (let i = outboundIndex - 1; i >= 0; i -= 1) {
    const candidate = turns[i];
    if (isOutboundTurnDirection(candidate.direction)) continue;
    // While a card is pending, further user input immediately inserts a QUEUED IN turn. It sorts before this OUT
    // but has not been processed and cannot have produced it — pairing with it would make the detail empty again.
    // CANCELED likewise: either canceled while QUEUED (never executed), or already carrying its own
    // "Canceled" OUT bubble; neither should eat the OUT produced by the turn actually running.
    const status = (candidate.status ?? '').toUpperCase();
    if (status === 'QUEUED' || status === 'CANCELED') continue;
    return candidate.id;
  }
  return null;
}

/**
 * Determine whether a streaming turn's reply has been persisted.
 *
 * Previously used plain-text equality (`turn.content === streamedText`): after non-text events were introduced,
 * the persisted body and streamed text are no longer verbatim identical, misjudging as "not yet persisted" and adding a duplicate bubble;
 * the reverse could also mistake another turn's reply for this turn's and drop a bubble. Changed to turnId ordering +
 * turn terminal-state determination.
 */
export function hasPersistedReplyForTurn(
  turns: ReadonlyArray<{ id: number; direction: string; status: string }>,
  streamedTurnId: number | null | undefined,
): boolean {
  if (streamedTurnId == null) return false;
  return turns.some((turn) =>
    isOutboundTurnDirection(turn.direction)
    && turn.id > streamedTurnId
    && TERMINAL_TURN_STATUS.has((turn.status ?? '').toUpperCase()));
}

/**
 * Reassemble the raw event rows returned by the per-turn endpoint into logical events: the server only stores fragments; what the browser gets
 * is several payloadFragments under the (turnId, dispatchAttempt, eventSeq) triple.
 *
 * Re-dispatch re-executes the model and sequence numbers start over; each batch is different history and must not overwrite each other.
 */
export function assembleTurnEvents(
  rows: readonly ClarificationTurnEvent[],
): StreamedEvent[] {
  const groups = new Map<string, ClarificationTurnEvent[]>();
  for (const row of rows) {
    const logicalKey = `${row.turnId}:${row.dispatchAttempt ?? 0}:${row.eventSeq}`;
    const bucket = groups.get(logicalKey);
    if (bucket) bucket.push(row);
    else groups.set(logicalKey, [row]);
  }

  const events: StreamedEvent[] = [];
  for (const chunks of groups.values()) {
    const head = chunks[0];
    const expected = head.chunkCount ?? 1;
    // Drop the whole event if fragments are incomplete: assembling half a JSON would only blow up the entire detail panel.
    if (chunks.length < expected) continue;
    const text = [...chunks]
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map((chunk) => chunk.payloadFragment)
      .join('');
    events.push({
      dispatchAttempt: head.dispatchAttempt ?? 0,
      eventSeq: head.eventSeq,
      turnId: head.turnId,
      eventType: head.eventType,
      payload: parsePayload(text),
      receivedAt: 0,
    });
  }
  // eventSeq restarts from 1 each turn; the sort key must include turnId.
  return events.sort((a, b) => a.turnId - b.turnId || (a.dispatchAttempt ?? 0) - (b.dispatchAttempt ?? 0) || a.eventSeq - b.eventSeq);
}

function parsePayload(text: string): ProviderEventPayload | null {
  try {
    return JSON.parse(text) as ProviderEventPayload;
  } catch {
    return null;
  }
}

/**
 * Historical turns' execution events load on demand: after first entering the viewport, read the whole turn and present it at once;
 * afterwards, switching away/scrolling/switching tabs all keep the loaded process, no longer clearing or wholesale-replacing the window.
 */
export function useTurnEvents(
  workitemId: number | string,
  conversationId: number | null,
  turnId: number | null,
  enabled: boolean,
) {
  const source = useMemo(
    () => createEventDisplaySource(
      `/api/workitems/${workitemId}/clarification-conversations/${conversationId ?? 0}`,
    ),
    [conversationId, workitemId],
  );
  const feed = useEventSummaryFeed({
    source,
    conversationId,
    turnId,
    enabled: enabled && !!conversationId && !!turnId,
    processing: false,
    keepAllEvents: true,
    atomicHistory: true,
  });
  return {
    timeline: feed.timeline,
    isLoading: feed.loading,
    isError: feed.error,
    hasNextPage: feed.hasMore,
    fetchNextPage: feed.loadMore,
    isFetchingNextPage: feed.isFetchingMore,
    preparationStatus: feed.preparationStatus,
    syncing: feed.syncing,
    reload: feed.reload,
  };
}

export interface ElicitationReplyVariables {
  requestId: string;
  action: 'accept' | 'decline';
  content?: Record<string, unknown>;
}

export function useReplyElicitation(workitemId: number | string, conversationId: number | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: ElicitationReplyVariables) =>
      api.replyClarificationElicitation(
        workitemId, conversationId!, vars.requestId, vars.action, vars.content,
      ),
    onSuccess: () => {
      // Answering wakes the suspended agent to continue this turn; the turn state changes immediately, so the conversation must be refetched.
      queryClient.invalidateQueries({
        queryKey: ['workitem', workitemId, 'clarification-conversation', conversationId],
      });
    },
  });
}
