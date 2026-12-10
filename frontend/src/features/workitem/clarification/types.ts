export interface ClarificationConversation {
  id: number;
  agentId: number;
  agentName: string | null;
  channelConversationId: string;
  status: string;
  executorOnline: boolean;
  streamingSupported: boolean;
  /** Whether the runtime supports the CONVERSATION_TURN_CANCEL protocol (the frontend hides the "Stop response" button when unsupported) */
  cancelSupported: boolean;
  /** Whether the runtime declares CONVERSATION_ACP_INTERACTION_V1 (the frontend offers no card interaction entry when unsupported) */
  acpInteractionSupported?: boolean;
  cliSessionRef: string | null;
  processingStatus: string | null;
  processingTurnId: number | null;
  lastTurnAt: string | null;
  gmtCreate: string;
  turns: ClarificationTurn[];
  turnsHasMore?: boolean;
  nextBeforeTurnId?: number | null;
  /** Populated only by the detail API: used to restore unresolved elicitation cards after a page refresh */
  pendingElicitations?: ClarificationElicitation[] | null;
  questionHistory?: ClarificationElicitation[] | null;
  questionHistoryPaged?: boolean;
  answerDeliveries?: ClarificationElicitation[] | null;
  /** Snapshot of slash commands cached by the last probe (returned by the detail API; may be absent). */
  availableCommands?: AcpSlashCommand[] | null;
}

export interface ClarificationElicitation {
  historyId?: number;
  contentHasMore?: boolean;
  answerId?: string | null;
  answerJson?: string | null;
  dispatchAttempt?: number | null;
  deliveryStatus?: 'SAVED' | 'RECEIVED' | 'WRITTEN' | 'UNAVAILABLE' | 'UNKNOWN' | null;
  requestId: string;
  turnId: number;
  mode: string | null;
  message: string | null;
  /** JSON string of the ACP requestedSchema; the frontend parses it and renders per JSON Schema */
  requestedSchema: string | null;
  status: string;
  gmtCreate: string;
}

export type ConversationContentDisplay =
  | { code: 'CANCELED' | 'EMPTY_OUTPUT' | 'QUESTION_EXPIRED'; args: Record<string, never> }
  | { code: 'REPLY_FAILED' | 'DISPATCH_REPLY_FAILED'; args: { detail: string } };
export type ConversationErrorDisplay =
  | { code: 'QUESTION_EXPIRED'; args: Record<string, never> }
  | { code: 'DISPATCH_FAILED' | 'EXECUTOR_COMPATIBILITY_FAILED'; args: { detail: string } }
  | { code: 'DELIVERY_ATTEMPTS_EXHAUSTED'; args: { attempts: number } };

export interface ClarificationAttachment {
  id: number;
  name: string;
  contentType: string;
  size: number;
  /** Bitmaps the server confirmed safe for inline preview by magic number; other attachments only get a download entry. */
  previewable: boolean;
  gmtCreate: string;
}

export interface ClarificationTurn {
  id: number;
  direction: string;
  content: string;
  contentHasMore?: boolean;
  status: string;
  error: string | null;
  display?: { content?: ConversationContentDisplay; error?: ConversationErrorDisplay };
  attachments?: ClarificationAttachment[] | null;
  gmtCreate: string;
}

export interface ClarificationTurnEvent {
  id: number;
  conversationId: number;
  turnId: number;
  dispatchAttempt: number;
  eventSeq: number;
  chunkIndex: number;
  chunkCount: number;
  eventType: string;
  payloadFragment: string;
  gmtCreate: string;
}

export type AcpPlanPriority = 'high' | 'medium' | 'low';
export type AcpPlanStatus = 'pending' | 'in_progress' | 'completed';

export interface AcpPlanEntry {
  content: string;
  priority: AcpPlanPriority;
  status: AcpPlanStatus;
}

export type AcpToolKind =
  | 'execute'
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'think'
  | 'fetch'
  | 'other';

export interface AcpToolLocation {
  path: string;
  line?: number;
}

export interface AcpToolDiff {
  path: string;
  oldText?: string | null;
  newText?: string;
}

export interface AcpSlashCommand {
  name: string;
  description?: string;
  input?: { hint?: string } | null;
}

export type AcpElicitationAction = 'accept' | 'decline' | 'cancel';

/**
 * All acp_* events and the enriched tool_use / tool_result share one data payload bag:
 * each event type fills only its own fields; the frontend reads them by eventType.
 */
export interface AcpEventData {
  entries?: AcpPlanEntry[];
  availableCommands?: AcpSlashCommand[];
  requestId?: string;
  mode?: string;
  message?: string;
  toolCallId?: string;
  requestedSchema?: unknown;
  action?: AcpElicitationAction;
  status?: string;
  content?: Record<string, unknown>;
  kind?: AcpToolKind;
  title?: string;
  locations?: AcpToolLocation[];
  diffs?: AcpToolDiff[];
  terminalOutput?: string;
}

export interface ProviderEventPayload {
  displayWindow?: EventContentWindow;
  type: string;
  content?: string;
  tool?: string;
  callId?: string;
  status?: string;
  sessionId?: string;
  turnId?: string;
  model?: string;
  input?: Record<string, unknown>;
  output?: string;
  durationMs?: number;
  errorCategory?: string;
  /** Large-event summary node: references the display index; the body is read in segments on demand. */
  eventId?: number;
  summary?: string;
  detailAvailable?: boolean;
  failed?: boolean;
  truncated?: boolean;
  deferred?: boolean;
  data?: AcpEventData | null;
}

export type EventDisplayPreparationStatus =
  | 'EMPTY' | 'PREPARING' | 'PARTIAL' | 'READY' | 'UNAVAILABLE' | 'DEFERRED';

export interface EventSummaryItem {
  projectionVersion?: string;
  revision?: number;
  contentWindow?: EventContentWindow;
  deferred?: boolean;
  eventId: number;
  eventType: string;
  dispatchAttempt: number;
  eventSeq: number;
  occurredAt: string | null;
  state: 'READY' | 'UNAVAILABLE';
  truncated: boolean;
  detailAvailable: boolean;
  summary: string | null;
  contentLength: number | null;
  totalSegments: number | null;
  payload: string | null;
}

export interface EventContentWindow {
  navigation?: boolean;
  key: string;
  first: number;
  last: number;
  total: number;
  evicted?: boolean;
}

export interface EventSummaryPage {
  items: EventSummaryItem[];
  nextCursor: number | null;
  hasMore: boolean;
  preparationStatus: EventDisplayPreparationStatus;
  projectionVersion: string;
  pendingCount: number;
  failedCount: number;
  retryAfterMs: number | null;
  /** The highest publicationSeq published for this turn; save it even when hasMore=false and use it as the basis for the next continuation read. */
  publicationWatermark?: number | null;
}

export interface EventContentSegment {
  eventId: number;
  content: string | null;
  segmentIndex: number;
  previousCursor: number | null;
  nextCursor: number | null;
  hasMore: boolean;
  projectionVersion: string;
  state: 'READY' | 'PREPARING' | 'UNAVAILABLE';
  retryAfterMs: number | null;
}

export interface ConversationRealtimeEvent {
  dispatchAttempt?: number;
  conversationId: number;
  turnId: number;
  eventSeq: number;
  eventType: string;
  payload: ProviderEventPayload | null;
}
