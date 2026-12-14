import { AnswerDeliveryStatus } from "./cards/AnswerDeliveryStatus";
import { i18n } from '@/shared/i18n';
import { formatDateTime } from '@/shared/i18n/format';
import { useTranslation } from 'react-i18next';
import { conversationNotice } from './conversationNotice';
import { AutoConversationQuestionHistory } from '@/shared/ui/AutoConversationQuestionHistory';
import { projectQuestionHistory, questionIdentity, withoutCoveredQuestions } from './answerHistory';
import { appendQuestionContext } from './continueQuestion';
import { AgentInitial } from '../components/SquadMembers';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import type { CSSProperties, DragEvent, ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, message, Select, Tag } from 'antd';
import {
  StopOutlined, PaperClipOutlined,
} from '@ant-design/icons';
import { AutoConversationTurnContent, ConversationTurnCopyButton } from '@/shared/ui/AutoConversationTurnContent';
import { useConversationTurnHistory } from '@/shared/ui/useConversationTurnHistory';
import { getSquadMembers } from '@/features/squad/api';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { ResizeHandle } from '@/shared/ui/ResizeHandle';
import { ApiError, ErrorCodes } from '@/shared/types/common';
import { useAuthStore } from '@/shared/auth/store';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import {
  DOCUMENT_UPLOAD_MESSAGES,
  documentsFromDataTransfer,
  transferContainsFiles,
} from '@/shared/lib/documentUpload';
import { SquadAgentSelector, findSquadIdForAgent } from './SquadAgentSelector';
import type { SquadAgentSelection } from './SquadAgentSelector';
import { ConversationEventView } from './ConversationEventView';
import { EventSyncStatus } from './EventSyncStatus';
import { ReplyingIndicator } from './ReplyingIndicator';
import { SlashCommandPicker, slashCommandQuery } from './SlashCommandPicker';
import { MarkdownComposer } from './MarkdownComposer';
import type { MarkdownComposerHandle } from './MarkdownComposer';
import { TurnDetailToggle } from './TurnDetailToggle';
import { PendingAttachments, SentAttachments } from './Attachments';
import {
  CLARIFICATION_ATTACHMENT_MAX_FILE_BYTES,
  createPendingAttachment,
  oversizeAttachments,
  releasePendingAttachment,
} from './attachmentUpload';
import type { PendingClarificationAttachment } from './attachmentUpload';
import { ElicitationWizard } from './cards/ElicitationWizard';
import type { ElicitationReply } from './cards/ElicitationCard';
import { CopyMessageButton } from './CopyMessageButton';
import { ArtifactPreviewDrawer } from './ArtifactPreviewDrawer';
import type { Artifact } from '@/shared/types/workitem';
import { agentBlockStyle, userBubbleStyle } from './theme';
import { useClarificationBrowserNotification } from './useClarificationBrowserNotification';
import {
  useClarificationConversations,
  useClarificationConversation,
  useLatestClarificationConversation,
  useCreateClarificationConversation,
  useSubmitClarificationTurn,
  useCancelClarificationTurn,
  useClarificationEvents,
  useReplyElicitation,
  useUploadClarificationAttachment,
  useDeleteClarificationAttachment,
  hasPersistedReplyForTurn,
  isOutboundTurnDirection,
  findPairedInboundTurnId,
  isClarificationReplyingStatus,
} from './hooks';
import {
  readClarificationPrefill,
  writeClarificationPrefill,
} from './prefill';
import {
  CLARIFICATION_SEND_MODE_KEY,
  CLARIFICATION_SEND_MODE_QUERY_KEY,
  DEFAULT_SEND_MODE,
  SEND_MODE_OPTIONS,
  parseSendMode,
} from './sendMode';
import type { SendMode } from './sendMode';
import { getMySetting, putMySetting } from '@/features/profile/userSettingApi';
import type { UserSetting } from '@/features/profile/userSettingApi';
import * as api from './api';
import type { ClarifyContext } from '../clarifyView';
import type { ClarificationElicitation, ClarificationTurn } from './types';
import './clarification.css';

export const CLARIFICATION_INPUT_MIN_HEIGHT = 32;
export const CLARIFICATION_INPUT_MAX_RATIO = 0.6;
/** Fallback height when the panel height is unknown (matches the minimum panel height of 50386) */
export const CLARIFICATION_PANEL_FALLBACK_HEIGHT = 280;
/** Default rows in auto mode: 6 rows of height by default to ensure enough input space (work item comment feedback) */
export const CLARIFICATION_INPUT_DEFAULT_ROWS = 6;
export function computeInputHeightMax(panelHeight: number): number {
  const safeHeight = Number.isFinite(panelHeight) && panelHeight > 0
    ? panelHeight
    : CLARIFICATION_PANEL_FALLBACK_HEIGHT;
  return Math.max(CLARIFICATION_INPUT_MIN_HEIGHT, Math.floor(safeHeight * CLARIFICATION_INPUT_MAX_RATIO));
}

/** Auto mode: 6 rows of height by default (feedback: the default input box is too small); manual mode: disable autoSize and let the fixed height take over */
export function clarificationInputAutoSize(inputHeight: number | null):
  { minRows: number; maxRows: number } | false {
  if (inputHeight == null) {
    return { minRows: CLARIFICATION_INPUT_DEFAULT_ROWS, maxRows: CLARIFICATION_INPUT_DEFAULT_ROWS };
  }
  return false;
}

/** Within this threshold of the bottom counts as "at the bottom", used for auto-follow / back-to-bottom decisions (R4) */
export const CLARIFICATION_BOTTOM_FOLLOW_THRESHOLD = 8;

/** How long a question card is kept after settlement to play its fade-out before unmounting (work item 56330); same length as the card fade-out animation. */
export const CLARIFICATION_CARD_DISMISS_MS = 160;

export function isNearScrollBottom(
  el: { scrollTop: number; clientHeight: number; scrollHeight: number },
  threshold: number = CLARIFICATION_BOTTOM_FOLLOW_THRESHOLD,
): boolean {
  return el.scrollTop + el.clientHeight >= el.scrollHeight - threshold;
}

const clarificationBootstrapPrompt = (workitemId: string) =>
  i18n.t('workitem:clarification.bootstrapPrompt', { workitemId });

const TIME_HM: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
const TIME_FULL_NUM: Intl.DateTimeFormatOptions = {
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
};
const TIME_FULL: Intl.DateTimeFormatOptions = {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
};

/** History load failure / degraded notice (work item 55411 defect 1): visible error + explicit retry entry,
 *  instead of rendering the failure as an empty "no history" state. The degraded state uses the warning color to distinguish it from a full-page failure. */
function ClarificationLoadError({ testId, description, tone = 'danger', onRetry }: {
  testId: string;
  description: string;
  tone?: 'danger' | 'warning';
  onRetry: () => void;
}) {
  const { t } = useTranslation('workitem');
  return (
    <div data-testid={testId} role="alert" className={`aw-cl-note ${tone === 'warning' ? 'warn' : 'error'}`}>
      <span className="ic"><AwStrokeIcon name={tone === 'warning' ? 'alert-t' : 'alert-c'} /></span>
      <span className="grow">{description}</span>
      <Button size="small" onClick={onRetry}>{t('clarification.retry')}</Button>
    </div>
  );
}

interface WorkitemClarificationPanelProps {
  workitemId: string;
  artifacts?: Artifact[];
  /** Fires each time the agent transitions from "unsettled" to "settled", so the outer layer can enter fullscreen automatically.
   *  May fire multiple times within one mount: URL restore settling and user re-selection both make the derived value pass through
   *  null and settle again; each is a real "selection". */
  onAgentConfirmed?: () => void;
  /** In fullscreen rendering the body, agent-picker page and input row fill the viewport horizontally, with only a small left/right margin from the outer padding. */
  fullscreen?: boolean;
  /** Agent restored from the URL: used together with the URL conversation; the identity settles via conversation details or the squad-members query,
   *  independent of whether the agent appears in delivery progress (work item 56281). */
  initialAgentId?: number | null;
  /** Conversation restored from the URL; once its details land, its owning agent is the authoritative restored identity. */
  initialConversationId?: number | null;
  /** Reported when the current agent/conversation changes so the outer layer can write it back to the URL for refresh restore.
   *  Only carries fields that have "settled": reporting null for a field whose restore has not settled yet
   *  would make the outer layer wipe its own restore source from the URL (CR53035-001). */
  onContextChange?: (context: Partial<ClarifyContext>) => void;
  /** Fullscreen merged header-row slot: the outer layer (RightPanel) puts "back/title" at the start of this panel's header row,
   *  merging it into the same row as "switch agent / conversation / new conversation", replacing the previous two stacked header rows. */
  headerPrefix?: ReactNode;
  /** Fullscreen merged header-row slot: trailing actions such as "exit fullscreen" hang at the end of the header row. */
  headerSuffix?: ReactNode;
}

export function WorkitemClarificationPanel({
  workitemId,
  artifacts = [],
  onAgentConfirmed,
  fullscreen,
  initialAgentId,
  initialConversationId,
  onContextChange,
  headerPrefix,
  headerSuffix,
}: WorkitemClarificationPanelProps) {
  const { t } = useTranslation('workitem');
  const [previewArtifact, setPreviewArtifact] = useState<Artifact | null>(null);

  // Clarification agent candidates always come from the "squad → members" selector: delivery progress is only execution history;
  // using it as the candidate source would make clarification agents of requirements without a bound SDLC disappear (work item 56281).
  const [selection, setSelection] = useState<SquadAgentSelection | null>(
    () => readClarificationPrefill(workitemId),
  );

  // Refresh restore: when the URL carries a conversation id, land directly on that conversation;
  // otherwise keep null and let the auto-selection logic below pick the most recent one.
  const [conversationId, setConversationId] = useState<number | null>(initialConversationId ?? null);
  const conversationIdRef = useRef<number | null>(conversationId);
  conversationIdRef.current = conversationId;
  // Identity guard for the create callback: when the callback lands, check that the agent at initiation is still the current agent;
  // a stale create result must not override the user's switch in between (fix requirement 2).
  const effectiveAgentIdRef = useRef<number | null>(null);
  // Initialize only once per conversation entry, so a user-cleared input is not refilled.
  const initializedInputRef = useRef<number | null>(null);
  const [inputValue, setInputValue] = useState('');
  // null = auto mode (default 6 rows of height); number = manual fixed height (pixels)
  const [inputHeight, setInputHeight] = useState<number | null>(null);
  // Pending attachments: uploaded to the server immediately (turn_id empty); bound to a turn only after a successful send.
  const [pendingAttachments, setPendingAttachments] = useState<PendingClarificationAttachment[]>([]);
  const pendingAttachmentsRef = useRef<PendingClarificationAttachment[]>(pendingAttachments);
  pendingAttachmentsRef.current = pendingAttachments;
  const uploadControllersRef = useRef(new Map<string, AbortController>());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  // Failed retries of the same draft reuse the clientMessageId: the server dedupes on it, so a timeout resend does not produce two messages.
  const sendAttemptRef = useRef<{ signature: string; clientMessageId: string } | null>(null);
  const accessCommand = useAccessCommand();
  const canWrite = useAuthStore(state => state.hasAccess('READ_WRITE'));

  /** Clear pending attachments: abort in-flight uploads and release local preview URLs. */
  const clearPendingAttachments = useCallback(() => {
    pendingAttachmentsRef.current.forEach(releasePendingAttachment);
    pendingAttachmentsRef.current = [];
    setPendingAttachments([]);
    uploadControllersRef.current.forEach((controller) => controller.abort());
    uploadControllersRef.current.clear();
    sendAttemptRef.current = null;
  }, []);

  useEffect(() => () => {
    pendingAttachmentsRef.current.forEach(releasePendingAttachment);
    uploadControllersRef.current.forEach((controller) => controller.abort());
  }, []);
  // Set of "submitting conversations": pending is tracked per conversation that initiated the submit, instead of reading the mutation's
  // isPending — the mutation observer is a panel-level singleton, and an unreturned POST from an old conversation would disable all
  // conversations (including the newly created target) together (work item 55851).
  const [pendingSubmitConversationIds, setPendingSubmitConversationIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  // Send-mode preference (FR-005~FR-010). The initial value is the default: pressing Enter before the preference request returns must already
  // have deterministic behavior; no jitter of "send by default first, then change the rule once the fetch returns".
  const [sendMode, setSendMode] = useState<SendMode>(DEFAULT_SEND_MODE);
  const sendModeSetting = useQuery({
    queryKey: CLARIFICATION_SEND_MODE_QUERY_KEY,
    queryFn: () => getMySetting(CLARIFICATION_SEND_MODE_KEY),
    staleTime: 5 * 60_000,
  });
  // Mirror of sendMode: when the save task settles asynchronously it must read "the value on screen right now";
  // the state in the closure is only a snapshot from when the save was initiated and cannot tell whether the failure is already stale.
  const sendModeRef = useRef<SendMode>(DEFAULT_SEND_MODE);
  // The last value confirmed persisted: when consecutive switches all fail, roll back to it rather than to
  // the previous optimistic choice that also failed to save (work item 55511: consecutive switches must not be overwritten by old failures).
  const savedSendModeRef = useRef<SendMode>(DEFAULT_SEND_MODE);
  // Whether the user has touched the send mode: during hydration, distinguishes "fill in the server value" from "do not override a local choice queued for persistence".
  const sendModeTouchedRef = useRef(false);
  // Save-task queue: PUTs run serially, only one request in flight at a time; the last task saves the final choice.
  const sendModeSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  // Hydrate only once, when the preference first settles (success or failure). Afterwards local state is the single source of truth;
  // otherwise a background refetch triggered by window refocus would overwrite the user's fresh choice with the stale server value.
  const sendModeHydratedRef = useRef(false);
  useEffect(() => {
    if (sendModeHydratedRef.current || sendModeSetting.isLoading) return;
    sendModeHydratedRef.current = true;
    // The user switched the send mode before hydration: the local choice is already in the save queue; the stale server value must not override it.
    if (sendModeTouchedRef.current) return;
    const hydrated = parseSendMode(sendModeSetting.data?.valueJson);
    setSendMode(hydrated);
    sendModeRef.current = hydrated;
    savedSendModeRef.current = hydrated;
  }, [sendModeSetting.isLoading, sendModeSetting.data]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputWrapRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<MarkdownComposerHandle | null>(null);
  // R4: pause auto-follow when the user scrolls up away from the bottom; resume once back at the bottom
  const [followBottom, setFollowBottom] = useState(true);
  const followBottomRef = useRef(true);
  // Programmatic-scroll flag: scrollTo triggered by follow / back-to-bottom dispatches scroll events;
  // while content keeps growing these events may briefly land at "not at bottom" positions, and letting them
  // participate in the decision would wrongly turn follow off so streaming replies stop auto-scrolling (work item issue 3).
  const programmaticScrollPendingRef = useRef(false);
  // Guards the auto-create effect: createMutation is a new object every
  // render (react-query v5), so without this set a persistent create failure
  // would re-trigger mutate on every effect run (request storm + toast spam).
  const autoCreateAttemptedRef = useRef(new Set<number>());

  // Refresh restore (URL context): the restore source only trusts the values read from the URL on the mount frame — the outer layer writes
  // the context reported by this panel back to the URL and feeds it back as props; following the live props would let the restore source wipe
  // itself before settling (CR53035-001). URL restore must not depend on whether the agent appears in delivery progress (work item 56281).
  const restoredAgentIdRef = useRef<number | null>(initialAgentId ?? null);
  const restoredConversationIdRef = useRef<number | null>(initialConversationId ?? null);
  // Once the user actively takes over agent selection (picks a member or clicks "switch agent"), the local choice is the single source of truth;
  // a late URL restore must not override it (restore priority: user choice > URL > local memory).
  const userSelectedAgentRef = useRef(false);

  // Conversation details precede identity derivation: the owner of the URL conversation is the most reliable restored identity — that conversation
  // has passed server-side permission/ownership checks and is more trustworthy than URL parameters. Lock once; do not follow later conversation changes.
  const conversation = useClarificationConversation(workitemId, conversationId);
  const urlConversationAgentIdRef = useRef<number | null>(null);
  if (urlConversationAgentIdRef.current == null
      && conversationId !== null
      && conversationId === restoredConversationIdRef.current
      && conversation.data != null) {
    urlConversationAgentIdRef.current = conversation.data.agentId;
  }
  const restoredAgentId = urlConversationAgentIdRef.current ?? restoredAgentIdRef.current;
  // The conversation owner is a ref locked during render; the derived conclusion must read it as a render value and include it in the memo deps:
  // it goes null→N on the frame where "the agent prop is unchanged and only the owner identity settles", with all other deps unchanged;
  // a memo that only reads the ref would return the cached "no restored identity", drop the valid conversation, fall back to local memory
  // and auto-select someone else's conversation (defect 2 A/B race).
  const urlConversationOwnerId = urlConversationAgentIdRef.current;

  // When the URL carries only the agent parameter (no conversation), use the "squad-members query" to confirm it is still selectable:
  // the candidate scope matches the selector; agents that cannot be resolved are not restored. The query result is also used after restore
  // to sync the local selection memory.
  const restoreSquadQuery = useQuery({
    queryKey: ['clarification', 'agent-squad', restoredAgentId],
    queryFn: () => findSquadIdForAgent(restoredAgentId as number),
    enabled: restoredAgentId != null && !userSelectedAgentRef.current,
    staleTime: 5 * 60_000,
  });

  // URL restored identity: pending = the restore source has not settled; identity = the settled result; both empty = no restorable URL identity.
  const urlRestore = useMemo((): { pending: boolean; identity: SquadAgentSelection | null } => {
    if (restoredAgentId == null || userSelectedAgentRef.current) {
      return { pending: false, identity: null };
    }
    if (urlConversationOwnerId != null) {
      // The conversation itself is the restore source: the identity holds directly. The squad relation is only used to sync local memory;
      // historical agents no longer in any selectable squad get no fabricated squad membership (squadId 0 is only a placeholder).
      return {
        pending: false,
        identity: { squadId: restoreSquadQuery.data ?? 0, agentId: urlConversationOwnerId },
      };
    }
    if (restoreSquadQuery.isSuccess) {
      return {
        pending: false,
        identity: restoreSquadQuery.data == null
          ? null
          : { squadId: restoreSquadQuery.data, agentId: restoredAgentId },
      };
    }
    // A failed query must not pin the panel in "restoring": fall back to local selection memory; the user can still pick manually.
    if (restoreSquadQuery.isError) {
      return { pending: false, identity: null };
    }
    return { pending: true, identity: null };
  }, [restoredAgentId, urlConversationOwnerId, restoreSquadQuery.data, restoreSquadQuery.isError,
    restoreSquadQuery.isSuccess]);

  // Effective agent identity: explicit user choice > valid URL context > local selection memory (work item 56281).
  const selectedAgentId = selection?.agentId && selection.agentId > 0 ? selection.agentId : null;
  const effectiveAgentId = userSelectedAgentRef.current
    ? selectedAgentId
    : urlRestore.identity?.agentId ?? selectedAgentId;
  effectiveAgentIdRef.current = effectiveAgentId;

  // Before the restored identity settles, effectiveAgentId may still be another agent from local memory (a different scope
  // than the restore target): in this window its conversation list cannot represent the restore target — validating the restored conversation
  // against it would misjudge a valid conversation as "nonexistent", and auto-selecting/auto-creating against it would pin the prefilled agent's
  // conversations onto the restore target (CR53035-002 A/B race). Every "system decides for the user" action must wait for the identity to settle;
  // manual user selection is not restricted.
  // The same unsettled state applies while the URL conversation's owner has not been resolved (details still loading): validating against the
  // local-memory list during this window would misjudge a valid conversation as nonexistent.
  const urlConversationUnsettled = restoredConversationIdRef.current != null
    && urlConversationAgentIdRef.current == null
    && conversationId === restoredConversationIdRef.current
    && conversation.isLoading;
  const agentRestorePending = !userSelectedAgentRef.current
    && (urlRestore.pending || urlConversationUnsettled);

  // Open the "most recent conversation" by default (work item 57463): the basis is upgraded from browser-local memory to a server record,
  // so switching browsers/members still lands directly in it. URL context takes priority; this query is skipped then.
  const restoredFromUrl = restoredAgentIdRef.current != null
    || restoredConversationIdRef.current != null;
  const latestQuery = useLatestClarificationConversation(workitemId, !restoredFromUrl);
  const serverResolvedRef = useRef(false);
  const serverResolvedConversationIdRef = useRef<number | null>(null);
  // Resolution window: no URL context and the user has not manually taken over selection. During it only the loading state is shown and the
  // picker page is not rendered, avoiding "flash the picker page then jump away" (FR-5). A hit only counts as finished after the settling effect
  // writes the identity into state; otherwise one extra frame of the picker page would render.
  const latestPending = !restoredFromUrl
    && !userSelectedAgentRef.current
    && (latestQuery.isLoading
      || (latestQuery.isSuccess && latestQuery.data != null && !serverResolvedRef.current));

  // On a hit, settle the identity and conversation; no record or a failed query silently falls back to the existing flow (FR-1/FR-6).
  // Placed before auto conversation selection: it writes conversationId first so auto-selection no longer races to take the first list item.
  // Settle only once per mount: when a refetch after /latest (window focus / cache invalidation) brings new data,
  // it must not push the conversation the user already re-picked from the dropdown back to the latest (CR N-1).
  useEffect(() => {
    if (serverResolvedRef.current) return;
    if (restoredFromUrl || userSelectedAgentRef.current) return;
    if (!latestQuery.isSuccess) return;
    const latest = latestQuery.data;
    if (!latest) return;
    serverResolvedRef.current = true;
    serverResolvedConversationIdRef.current = latest.id;
    // Squad membership is filled in asynchronously (see below); use 0 as a placeholder here so opening the conversation is not blocked.
    setSelection({ squadId: 0, agentId: latest.agentId });
    setConversationId(latest.id);
  }, [restoredFromUrl, latestQuery.isSuccess, latestQuery.data]);

  // The server conversation's squad membership is only used for the "switch agent" display and delivery prefill: keep the 0 placeholder when not found,
  // do not fabricate a prefill (consistent with the URL restore basis). Open the conversation as usual when the agent has been removed from all squads (FR-4).
  const serverSquadQuery = useQuery({
    queryKey: ['clarification', 'agent-squad', 'server', latestQuery.data?.agentId],
    queryFn: () => findSquadIdForAgent(latestQuery.data!.agentId),
    enabled: serverResolvedRef.current
      && !userSelectedAgentRef.current
      && latestQuery.data != null,
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    if (!serverResolvedRef.current || userSelectedAgentRef.current) return;
    const agentId = latestQuery.data?.agentId;
    const squadId = serverSquadQuery.data;
    if (agentId == null || squadId == null || squadId <= 0) return;
    setSelection((current) => (
      current && current.agentId === agentId && current.squadId === squadId
        ? current
        : { squadId, agentId }
    ));
    writeClarificationPrefill(workitemId, { squadId, agentId });
  }, [latestQuery.data?.agentId, serverSquadQuery.data, workitemId]);

  // All three selection paths (member pick / re-pick after "switch agent" / localStorage memory hit) converge on
  // this derived value; the memory-hit path has no click event, so watch the transition instead of attaching a handler.
  // Use useLayoutEffect: on a memory hit, useEffect would paint one non-fullscreen frame before switching, a visible flicker.
  // Do not confirm an unsettled identity: effectiveAgentId at this moment may only be local memory; confirming it would make the outer layer
  // enter fullscreen early, only to be replaced by the restore target afterwards.
  const agentConfirmedRef = useRef(false);
  useLayoutEffect(() => {
    if (agentRestorePending || effectiveAgentId == null) {
      agentConfirmedRef.current = false;
      return;
    }
    if (agentConfirmedRef.current) return;
    agentConfirmedRef.current = true;
    onAgentConfirmed?.();
  }, [effectiveAgentId, agentRestorePending, onAgentConfirmed]);

  // After the restore settles, write the effective identity back to local selection memory: future reopens no longer depend on the URL.
  // Write only when the agent really belongs to a selectable squad — do not fabricate a prefill for historical identities without squad membership.
  const restoredPrefillWrittenRef = useRef(false);
  useEffect(() => {
    const identity = urlRestore.identity;
    if (restoredPrefillWrittenRef.current || identity == null || identity.squadId <= 0) return;
    if (userSelectedAgentRef.current) return;
    restoredPrefillWrittenRef.current = true;
    writeClarificationPrefill(workitemId, { squadId: identity.squadId, agentId: identity.agentId });
  }, [urlRestore.identity, workitemId]);

  const conversations = useClarificationConversations(workitemId, effectiveAgentId);
  const createMutation = useCreateClarificationConversation(workitemId);
  const submitMutation = useSubmitClarificationTurn(workitemId, conversationId);
  const cancelMutation = useCancelClarificationTurn(workitemId, conversationId);
  const uploadAttachmentMutation = useUploadClarificationAttachment(workitemId, conversationId);
  const deleteAttachmentMutation = useDeleteClarificationAttachment(workitemId, conversationId);
  const {
    streamedEvents, streamedText, streamedTurnTerminated, resetStreamedEvents,
    timeline, availableCommands, streamedTurnId,
    preparationStatus, syncing, detailsError, reloadDetails,
  } = useClarificationEvents(
    workitemId,
    conversationId,
    conversation.data?.processingTurnId,
  );

  const convData = conversation.data;

  const isCreatingConversation = createMutation.isPending;
  const isConversationLoading = conversationId !== null && conversation.isLoading;
  // Three states for history details: loading / success (including genuinely no messages) / failure. Failure is further split into
  // no content yet (full-page error + sending disabled) and existing content (keep the content + degraded notice);
  // neither may be rendered as "no history" (work item 55411 defect 1).
  const conversationHistoryFailed = conversationId !== null
    && conversation.isError && convData == null;
  const conversationHistoryStale = conversationId !== null
    && conversation.isError && convData != null;
  const isProcessing = convData?.processingStatus === 'PROCESSING';
  // R1: queued (QUEUED) also counts as "reply not finished"; shares the same decision basis as the polling fallback
  const isReplying = isClarificationReplyingStatus(convData?.processingStatus);
  // Submitting is judged only by "the current conversation's own in-flight request": a switched-to/newly created conversation must be editable immediately;
  // an old conversation's POST landing only affects itself (work item 55851).
  const isSubmittingCurrentConversation = conversationId != null
    && pendingSubmitConversationIds.has(conversationId);
  const cancelSupported = convData?.cancelSupported === true;
  const acpInteractionSupported = convData?.acpInteractionSupported === true;
  // Using the logical expression directly as a dependency would change on every render, needlessly re-triggering the scroll-follow effect
  const turnHistory = useConversationTurnHistory({ base: `/api/workitems/${workitemId}/clarification-conversations/${conversationId}`, conversationId, snapshot: convData });
  const turns = turnHistory.turns;
  const { t: sharedT } = useTranslation('shared');
  const historyLatestLabel = sharedT('conversationContent.latest');

  // Whole-input-row disable basis: shared by the send gate and attachment select/upload/remove, so no entry stays usable during a reply.
  const composerDisabled = isSubmittingCurrentConversation || isCreatingConversation || isReplying
    || isConversationLoading || conversationHistoryFailed || agentRestorePending;
  const readyAttachments = pendingAttachments.filter((item) => !!item.attachment);
  // Attachments still uploading or failed to upload must not be sent with the message: better to block than to silently drop attachments.
  const hasBlockingAttachments = pendingAttachments.some((item) => !item.attachment);
  const canSendMessage = inputValue.trim().length > 0 || readyAttachments.length > 0;

  const addPendingFiles = useCallback((files: File[], info?: { containsDirectory?: boolean }) => {
    if (info?.containsDirectory) {
      message.error(DOCUMENT_UPLOAD_MESSAGES.directory);
      return;
    }
    if (files.length === 0) {
      message.error(DOCUMENT_UPLOAD_MESSAGES.noLocalFile);
      return;
    }
    const rejected = oversizeAttachments(files);
    if (rejected.length > 0) {
      // Per-file size limit: oversize files do not enter the upload queue; the remaining valid files are added as usual.
      message.error(t('clarification.attachmentTooLarge', {
        name: rejected[0].name,
        max: Math.round(CLARIFICATION_ATTACHMENT_MAX_FILE_BYTES / (1024 * 1024)),
      }));
    }
    const accepted = files.filter((file) => file.size <= CLARIFICATION_ATTACHMENT_MAX_FILE_BYTES);
    if (accepted.length === 0 || !conversationIdRef.current) return;
    const created = accepted.map(createPendingAttachment);
    setPendingAttachments((current) => [...current, ...created]);
    // Upload on selection: sending only carries attachmentIds, so a failed retry need not re-upload large files.
    for (const item of created) {
      const controller = new AbortController();
      uploadControllersRef.current.set(item.key, controller);
      void uploadAttachmentMutation.mutateAsync({ file: item.file, signal: controller.signal })
        .then((attachment) => {
          uploadControllersRef.current.delete(item.key);
          setPendingAttachments((current) => current.map((pending) => (
            pending.key === item.key ? { ...pending, attachment } : pending
          )));
        })
        .catch((error) => {
          uploadControllersRef.current.delete(item.key);
          if (controller.signal.aborted) return;
          setPendingAttachments((current) => current.map((pending) => (
            pending.key === item.key
              ? {
                ...pending,
                error: error instanceof ApiError && error.message
                  ? error.message
                  : t('clarification.attachmentUploadFailed'),
              }
              : pending
          )));
        });
    }
  }, [t, uploadAttachmentMutation]);

  const selectAttachmentFiles = useCallback((
    files: File[],
    info?: { containsDirectory?: boolean },
  ) => {
    if (composerDisabled) return;
    accessCommand('READ_WRITE', t('clarification.attachFile'), () => addPendingFiles(files, info));
  }, [accessCommand, addPendingFiles, composerDisabled, t]);

  const removePendingAttachment = useCallback((key: string) => {
    const target = pendingAttachmentsRef.current.find((item) => item.key === key);
    if (!target) return;
    uploadControllersRef.current.get(key)?.abort();
    uploadControllersRef.current.delete(key);
    if (!target.attachment) {
      // Not uploaded successfully (uploading/failed): local removal suffices; rows persisted but interrupted are covered by the server's 24h orphan cleanup.
      releasePendingAttachment(target);
      setPendingAttachments((current) => current.filter((item) => item.key !== key));
      return;
    }
    const attachmentId = target.attachment.id;
    accessCommand('READ_WRITE', t('clarification.attachmentRemoveAction'), () => {
      void deleteAttachmentMutation.mutateAsync(attachmentId)
        .then(() => {
          releasePendingAttachment(target);
          setPendingAttachments((current) => current.filter((item) => item.key !== key));
        })
        .catch((error) => {
          message.error(error instanceof ApiError && error.message
            ? error.message
            : t('clarification.attachmentDeleteFailed'));
        });
    });
  }, [accessCommand, deleteAttachmentMutation, t]);

  // Discard draft attachments when switching work item/conversation: they belong to the original conversation; sending them across conversations would mix contexts.
  const attachmentScopeRef = useRef({ workitemId, conversationId });
  useEffect(() => {
    const previous = attachmentScopeRef.current;
    if (previous.workitemId === workitemId && previous.conversationId === conversationId) return;
    attachmentScopeRef.current = { workitemId, conversationId };
    clearPendingAttachments();
  }, [workitemId, conversationId, clearPendingAttachments]);

  const handleComposerDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (composerDisabled || !transferContainsFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragActive(true);
  }, [composerDisabled]);

  const handleComposerDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!transferContainsFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = composerDisabled ? 'none' : 'copy';
  }, [composerDisabled]);

  const handleComposerDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!transferContainsFiles(event.dataTransfer)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragActive(false);
  }, []);

  const handleComposerDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!transferContainsFiles(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragActive(false);
    if (composerDisabled) return;
    const target = event.target as HTMLElement | null;
    // Drops inside the editor are already extracted by MarkdownComposer and reported via onFiles; skip here to prevent duplicate uploads.
    if (target?.closest('.ProseMirror')) return;
    const { files, containsDirectory } = documentsFromDataTransfer(event.dataTransfer);
    selectAttachmentFiles(files, { containsDirectory });
  }, [composerDisabled, selectAttachmentFiles]);

  const turnCountAtSubmitRef = useRef(turns.length);
  const prevIsProcessingRef = useRef(false);

  useEffect(() => {
    if (isSubmittingCurrentConversation) {
      turnCountAtSubmitRef.current = turns.length;
    }
  }, [isSubmittingCurrentConversation, turns.length]);

  useEffect(() => {
    if (prevIsProcessingRef.current && !isProcessing) {
      // processing just ended — turn count will be checked in render
    }
    prevIsProcessingRef.current = isProcessing;
  }, [isProcessing]);

  const hasPersistedStreamedReply = hasPersistedReplyForTurn(turns, streamedTurnId);
  const awaitingAgentReply = !!streamedText
    && !hasPersistedStreamedReply
    && (streamedTurnTerminated || (!isProcessing && turns.length === turnCountAtSubmitRef.current));
  const latestTurn = turns[turns.length - 1];
  const latestTurnIsAgentReply = !!latestTurn && isOutboundTurnDirection(latestTurn.direction);
  const showProcessingEvents = isProcessing && !streamedTurnTerminated && !latestTurnIsAgentReply;
  // Once the streamed reply is persisted with the same content, the accumulated stream events have served their purpose: reset immediately,
  // so the ghost streaming bubble disappears on the same frame as the persisted bubble; the next round accumulates from a clean state
  // (work item 50720 rework: without the reset, leftover cross-turn events would be concatenated again in later renders).
  // Use useLayoutEffect to finish before paint, avoiding a one-frame flicker with both persisted and streaming bubbles on screen.
  useLayoutEffect(() => {
    if (hasPersistedStreamedReply && !!streamedText) {
      resetStreamedEvents();
    }
  }, [hasPersistedStreamedReply, streamedText, resetStreamedEvents]);
  // R1: appears immediately after sending (including submitting/queued); disappears after any terminal event
  const showReplyingIndicator = !!conversationId
    && !streamedTurnTerminated
    && (isSubmittingCurrentConversation || isReplying);

  // The stream has given this turn's terminal state but details still sit at PROCESSING/QUEUED: silently auto-refresh the details (event-triggered
  // invalidation and the 3s polling will converge) without taking extra space in the message area. Do not open sending here: lifting the
  // concurrency gate before the server settles would cause duplicate submits (work item 55851).

  const queryClient = useQueryClient();
  const previousProcessingStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousProcessingStatusRef.current;
    const current = convData?.processingStatus ?? null;
    if (previous && isClarificationReplyingStatus(previous) && !isClarificationReplyingStatus(current)) {
      queryClient.invalidateQueries({ queryKey: ['workitem', workitemId, 'artifacts'] });
      queryClient.invalidateQueries({ queryKey: ['workitem', workitemId, 'requirement-documents'] });
    }
    previousProcessingStatusRef.current = current;
  }, [convData?.processingStatus, queryClient, workitemId]);

  const replyMutation = useReplyElicitation(workitemId, conversationId);
  const [replyingRequestId, setReplyingRequestId] = useState<string | null>(null);
  // When the backend has settled (cancel/expire/concurrency) but the resolved event is not persisted, the frontend timeline still treats the card as pending.
  // On a 409 CONFLICT from the submit, mark that requestId as settled and remove the card accordingly, so the user does not repeatedly 409 against a dead card and wedge the conversation.
  const [conflictedElicitationIds, setSettledElicitationIds] = useState<ReadonlySet<string>>(() => new Set());
  const questionScope = `${workitemId}:${conversationId}`;
  const questionScopeRef = useRef(questionScope); questionScopeRef.current = questionScope;
  const turnWindowKey = turns.map(turn => turn.id).join(',');
  const questionTurnIds = useMemo(() => new Set(turns.filter(turn => turn.direction === 'IN' || turn.direction === 'INBOUND')
    .map(turn => turn.id)), [turnWindowKey]);
  const [pagedQuestionIds, setPagedQuestionIds] = useState<{ scope: string; turns: ReadonlyMap<number, readonly string[]> }>(
    () => ({ scope: questionScope, turns: new Map() }));
  useEffect(() => { setSettledElicitationIds(new Set()); }, [questionScope]);
  useEffect(() => {
    setPagedQuestionIds(previous => {
      if (previous.scope !== questionScope) return { scope: questionScope, turns: new Map() };
      const retained = new Map([...previous.turns].filter(([turnId]) => questionTurnIds.has(turnId)));
      return retained.size === previous.turns.size ? previous : { scope: questionScope, turns: retained };
    });
  }, [questionScope, questionTurnIds]);
  const recordHistoricalQuestions = useCallback((turnId: number, ids: readonly string[]) => {
    if (questionScopeRef.current !== questionScope || !questionTurnIds.has(turnId)) return;
    setPagedQuestionIds(previous => {
      const retained = new Map(previous.scope === questionScope
        ? [...previous.turns].filter(([id]) => questionTurnIds.has(id)) : []);
      const current = retained.get(turnId);
      if (current?.length === ids.length && current.every((id, index) => id === ids[index])) return previous;
      // Each callback replaces one retained page; never accumulate visited questions.
      retained.set(turnId, [...ids]);
      return { scope: questionScope, turns: retained };
    });
  }, [questionScope, questionTurnIds]);
  const pagedQuestionIdentities = useMemo(() => pagedQuestionIds.scope === questionScope
    ? [...pagedQuestionIds.turns].filter(([turnId]) => questionTurnIds.has(turnId))
      .flatMap(([turnId, ids]) => ids.map(requestId => ({ turnId, requestId }))) : [],
  [pagedQuestionIds, questionScope, questionTurnIds]);
  const settledElicitationIds = useMemo(() => new Set([...conflictedElicitationIds,
    ...pagedQuestionIdentities.map(row => row.requestId)]), [conflictedElicitationIds, pagedQuestionIdentities]);

  const handleReplyElicitation = useCallback(
    (requestId: string, reply: ElicitationReply) => {
      if (!conversationId || replyMutation.isPending) return;
      setReplyingRequestId(requestId);
      replyMutation.mutate(
        { requestId, action: reply.action, content: reply.content },
        {
          onSettled: () => setReplyingRequestId(null),
          onError: (error) => {
            if (error instanceof ApiError && error.code === ErrorCodes.CONFLICT) {
              setSettledElicitationIds((prev) => new Set(prev).add(requestId));
              queryClient.invalidateQueries({
                queryKey: ['workitem', workitemId, 'clarification-conversation', conversationId],
              });
              message.info(i18n.t('workitem:clarification.questionExpired'));
              return;
            }
            // When the server rejects against the card schema (missing required answer, unknown field, type mismatch), show a readable reason;
            // the card stays answerable so the user can complete it and resubmit.
            if (error instanceof ApiError && error.code === ErrorCodes.PARAM_INVALID && error.message) {
              message.error(error.message);
              return;
            }
            message.error(i18n.t('workitem:clarification.answerFailed'));
          },
        },
      );
    },
    [conversationId, replyMutation, queryClient, workitemId],
  );

  const streamedRequestIds = useMemo(
    () => new Set(
      timeline
        .filter((node) => node.kind === 'elicitation')
        .map((node) => node.elicitation!.requestId),
    ),
    [timeline],
  );

  /** After a refresh the WS stream is gone, so unresolved cards can only be restored from conversation details; when the stream already has the same
   *  requestId, the stream wins — otherwise two identical cards would appear side by side. */
  const restoredElicitations = useMemo<ClarificationElicitation[]>(() => {
    if (!acpInteractionSupported) return [];
    return (convData?.pendingElicitations ?? [])
      .filter((card) => !streamedRequestIds.has(card.requestId));
  }, [acpInteractionSupported, convData?.pendingElicitations, streamedRequestIds]);

  /** The in-progress question docks at the input position for step-by-step answering: prefer pending nodes from the stream, otherwise the refresh-restored ones.
   *  Only one is shown at a time; keep the displayed question while it is still unanswered, so other questions restored in the background do not unmount the current draft.
   *  requestIds already settled by the backend (409) are always excluded — their resolved events may not be persisted, and the timeline would treat them as pending forever. */
  const deliveredRequestIds = useMemo(() => new Set([...(convData?.answerDeliveries ?? []), ...(convData?.questionHistory ?? [])].map(card => card.requestId)), [convData?.answerDeliveries, convData?.questionHistory]);
  const questionHistories = useMemo(() => new Map(turns.filter(turn => turn.direction === 'IN' || turn.direction === 'INBOUND')
    .map(turn => [turn.id, projectQuestionHistory(turn.id, convData?.questionHistory ?? convData?.answerDeliveries, timeline)])),
  [turns, convData?.questionHistory, convData?.answerDeliveries, timeline]);
  const allQuestionHistory = useMemo(() => [...questionHistories.values()].flat(), [questionHistories]);
  const coveredQuestionIds = useMemo(() => new Set([...allQuestionHistory, ...pagedQuestionIdentities,
    ...(convData?.answerDeliveries ?? []).filter(row => questionTurnIds.has(row.turnId))]
    .map(entry => questionIdentity(entry.turnId, entry.requestId))),
  [allQuestionHistory, pagedQuestionIdentities, convData?.answerDeliveries, questionTurnIds]);
  const currentQuestionTurnId = convData?.processingTurnId ?? [...turns].reverse().find(turn => turn.direction === 'IN' || turn.direction === 'INBOUND')?.id;
  const [heldRequestId, setHeldRequestId] = useState<string | null>(null);
  const activeElicitation = useMemo(() => {
    if (!acpInteractionSupported) return null;
    const streamed = timeline.filter(
      (node) => node.kind === 'elicitation' && node.elicitation
        && !node.elicitation.resolved
        && !settledElicitationIds.has(node.elicitation.requestId)
        && !deliveredRequestIds.has(node.elicitation.requestId),
    ).map((node) => ({
      requestId: node.elicitation!.requestId,
      message: node.elicitation!.message ?? undefined,
      schema: node.elicitation!.requestedSchema,
    }));
    const restored = restoredElicitations
      .filter((card) => !settledElicitationIds.has(card.requestId) && !deliveredRequestIds.has(card.requestId))
      .map((card) => ({
        requestId: card.requestId,
        message: card.message ?? undefined,
        schema: parseSchemaJson(card.requestedSchema),
      }));
    const pending = [...streamed, ...restored];
    return pending.find((card) => card.requestId === heldRequestId) ?? pending[0] ?? null;
  }, [acpInteractionSupported, timeline, restoredElicitations, settledElicitationIds, deliveredRequestIds, heldRequestId]);

  /** After a card settles, fade out before unmounting (work item 56330): at the settling instant keep the previous card for CLARIFICATION_CARD_DISMISS_MS,
   *  during which the input row does not appear early, avoiding "card and input both present"; swap immediately when a new set of cards arrives.
   *  Complete the handover during render (not in an effect); otherwise one frame of "card unmounted, input not back" would flash empty. */
  const activeElicitationId = activeElicitation?.requestId ?? null;
  const [heldElicitation, setHeldElicitation] = useState(activeElicitation);
  if (heldRequestId !== activeElicitationId) {
    setHeldRequestId(activeElicitationId);
    setHeldElicitation(activeElicitation ?? heldElicitation);
  }
  const displayedElicitation = activeElicitationId ? activeElicitation : heldElicitation;
  const dismissingElicitation = !activeElicitationId && !!heldElicitation;
  useEffect(() => {
    if (!dismissingElicitation) return undefined;
    const timer = window.setTimeout(() => setHeldElicitation(null), CLARIFICATION_CARD_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [dismissingElicitation]);

  // Only unanswered questions that "newly appear in an already-open panel" trigger a browser notification: old pending restored by refresh,
  // replays and settled questions are all blocked by the baseline/dedupe sets; the card's own render count does not participate.
  const browserNotificationResolvedRequestIds = useMemo(
    () => Array.from(new Set([...settledElicitationIds, ...deliveredRequestIds])),
    [settledElicitationIds, deliveredRequestIds],
  );
  const notificationWorkspaceId = useAuthStore(state => state.currentWorkspace?.id ?? null);
  const notificationUserId = useAuthStore(state => state.user?.id ?? null);
  const clarificationNotificationIdentity = useMemo(() => ({
    workspaceId: notificationWorkspaceId,
    userId: notificationUserId,
    workitemId,
    conversationId,
    agentId: effectiveAgentId ?? null,
  }), [notificationWorkspaceId, notificationUserId, workitemId, conversationId, effectiveAgentId]);
  useClarificationBrowserNotification({
    identity: clarificationNotificationIdentity,
    activeRequestId: activeElicitationId,
    initialPendingRequestIds: (convData?.pendingElicitations ?? []).map(card => card.requestId),
    snapshotReady: convData != null,
    resolvedRequestIds: browserNotificationResolvedRequestIds,
    // Browser notification clicks happen in a background tab; hand the URL contract straight to the browser to resolve.
    navigate: (path) => { window.location.assign(path); },
  });

  /** Slash-command candidates: live acp_commands (durable state) first, with the snapshot seed from conversation details as fallback,
   *  so typing `/` right after opening a conversation immediately has candidates without waiting for probe results over WS.
   *  null = not yet reported → use the seed; [] = the executor's authoritative "no commands" → the seed must not overwrite it again. */
  const seededCommands = convData?.availableCommands ?? [];
  const slashCommands = availableCommands ?? seededCommands;

  // The input is disabled during a reply; the browser drops focus from disabled elements and nobody returns it once enabled again,
  // forcing the user to click once before typing (work item 53305). Here we return focus to the input when "this round's reply in progress" ends.
  // The trigger basis excludes conversation loading and creation: on the panel's first conversation fetch the input also goes through
  // disabled→enabled, and counting it would steal focus when "opening a historical conversation whose reply finished long ago".
  // While a question card is pending the whole input row is replaced by ElicitationWizard and focus belongs to the card, so the card also counts as
  // "reply in progress"; focus is returned by this transition only after it settles and the input row reappears.
  // Cancel response (R3) goes through the same transition; no separate focus-return path is needed.
  // A fading-out card also counts as "reply in progress": focus is returned after it truly unmounts and the input row reappears.
  const replyInProgress = isSubmittingCurrentConversation || isReplying || !!displayedElicitation;
  const prevReplyInProgressRef = useRef(replyInProgress);
  useEffect(() => {
    const wasReplying = prevReplyInProgressRef.current;
    prevReplyInProgressRef.current = replyInProgress;
    if (wasReplying && !replyInProgress) {
      composerRef.current?.focus();
    }
  }, [replyInProgress]);

  // The input row only truly exists in the DOM when a conversation is selected, no question card is pending, and it is not disabled;
  // auto-focus must wait until all these conditions hold (FR-004).
  const inputRowFocusable = !!conversationId
    && !displayedElicitation
    && !isSubmittingCurrentConversation
    && !isCreatingConversation
    && !isReplying
    && !isConversationLoading;

  // "Panel entry" counter: mount is entry 0, and each switch into fullscreen counts again. RightPanel reuses the same instance for fullscreen
  // and non-fullscreen; switching fullscreen is only a prop change without remounting, so this counter is what covers FR-002.
  const [focusEpoch, setFocusEpoch] = useState(0);
  const prevFullscreenRef = useRef(fullscreen);
  useEffect(() => {
    const wasFullscreen = prevFullscreenRef.current;
    prevFullscreenRef.current = fullscreen;
    if (fullscreen && !wasFullscreen) setFocusEpoch((epoch) => epoch + 1);
  }, [fullscreen]);

  // Focus only once per epoch, so switching conversations (FR-003) and reply completion do not steal focus from here:
  // when the input row becomes usable again the epoch is unchanged and the effect returns immediately. The reply-completion return goes through the effect above.
  const focusedEpochRef = useRef(-1);
  useEffect(() => {
    if (focusedEpochRef.current === focusEpoch || !inputRowFocusable) return;
    focusedEpochRef.current = focusEpoch;
    // Defer focus until after paint: when the input row just appeared the layout is not stable yet, and focusing now would scroll the page once.
    const frame = requestAnimationFrame(() => {
      composerRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusEpoch, inputRowFocusable]);

  const slashQuery = slashCommandQuery(inputValue);

  const handleSelectionChange = useCallback(
    (next: SquadAgentSelection | null) => {
      resetStreamedEvents();
      setInputValue('');
      userSelectedAgentRef.current = true;
      setSelection(next);
      setConversationId(null);
      if (next && next.agentId > 0) {
        writeClarificationPrefill(workitemId, {
          squadId: next.squadId,
          agentId: next.agentId,
        });
      }
    },
    [workitemId, resetStreamedEvents],
  );

  const handleSelectConversation = useCallback((nextConversationId: number) => {
    if (nextConversationId === conversationIdRef.current) return;
    resetStreamedEvents();
    setConversationId(nextConversationId);
    setInputValue('');
  }, [resetStreamedEvents]);

  useEffect(() => {
    if (agentRestorePending || latestPending) return;
    if (!conversations.data || conversationId !== null) return;
    if (conversations.data.length > 0) {
      setConversationId(conversations.data[0].id);
      return;
    }
    if (!effectiveAgentId || createMutation.isPending) return;
    if (autoCreateAttemptedRef.current.has(effectiveAgentId)) return;
    autoCreateAttemptedRef.current.add(effectiveAgentId);
    const mutatedAgentId = effectiveAgentId;
    createMutation.mutate(mutatedAgentId, {
      onSuccess: (conv) => {
        // A stale create callback must not override the current selection: the user switched agents or manually picked a conversation during creation.
        if (effectiveAgentIdRef.current !== mutatedAgentId) return;
        if (conversationIdRef.current !== null) return;
        setConversationId(conv.id);
      },
      onError: () => {
        message.error(i18n.t('workitem:clarification.autoCreateFailed'));
      },
    });
  }, [conversations.data, conversationId, effectiveAgentId, createMutation, workitemId,
    agentRestorePending, latestPending]);

  // Fire one out-of-band command probe when opening a conversation: the snapshot in details only guarantees instant display; the commands may be long stale.
  // Probe only once per conversationId (re-renders / detail refetches / StrictMode double calls must not repeat it),
  // fire-and-forget: failures are silent, results come back via live acp_commands events, and the next open retries.
  const commandsProbedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!conversationId || commandsProbedRef.current === conversationId) return;
    if (!convData?.acpInteractionSupported) return; // probe only for ACP executors
    commandsProbedRef.current = conversationId;
    api.refreshClarificationCommands(workitemId, conversationId).catch(() => {});
  }, [conversationId, convData?.acpInteractionSupported, workitemId]);

  // Refresh restore (conversation): the URL may come from a bookmark or an old link; the conversation may be deleted or switched to another agent.
  // Validate once after the conversation list lands; clear it if invalid and let the auto-selection logic above take over,
  // otherwise a refresh would wedge on an empty conversation whose content can never be fetched.
  // Only trust the id read from the URL on the mount frame: the outer layer writes new conversations back to the URL as this panel reports them;
  // following the live prop would let a just-auto-created conversation be judged "nonexistent" by a not-yet-refreshed old list and cleared.
  // Validation must bind to the restore target's identity and its own list (defect 2): while the URL agent has not settled,
  // the current list belongs to the localStorage-prefilled agent, and judging "nonexistent" against it would permanently clear a valid conversation;
  // a failed list load likewise must not count as "nonexistent" — retry after success and do not mark as validated meanwhile.
  const restoredConversationCheckedRef = useRef(false);
  useEffect(() => {
    if (restoredConversationCheckedRef.current) return;
    const restoredId = restoredConversationIdRef.current;
    if (restoredId == null || conversationId !== restoredId) return;
    if (agentRestorePending) return;
    if (!conversations.data) return;
    restoredConversationCheckedRef.current = true;
    if (!conversations.data.some((item) => item.id === restoredId)) {
      setConversationId(null);
    }
  }, [conversations.data, conversationId, agentRestorePending]);

  // The server-resolved conversation may also be concurrently operated on between the two queries: validate once after the list lands;
  // clear it if absent and hand back to "take the first list item / auto-create", so a details 404 does not wedge the user on an empty conversation.
  const serverConversationCheckedRef = useRef(false);
  useEffect(() => {
    if (serverConversationCheckedRef.current) return;
    const resolvedId = serverResolvedConversationIdRef.current;
    if (resolvedId == null || conversationId !== resolvedId) return;
    if (!conversations.data) return;
    serverConversationCheckedRef.current = true;
    if (!conversations.data.some((item) => item.id === resolvedId)) {
      setConversationId(null);
    }
  }, [conversations.data, conversationId]);

  // Report the current context to the outer layer to write back to the URL. The first report must skip the frame where "neither is settled yet":
  // the agent/conversation in the URL were read just before this frame; reporting null would wipe the restore source itself.
  const hasReportedContextRef = useRef(false);
  useEffect(() => {
    if (!hasReportedContextRef.current && effectiveAgentId == null && conversationId == null) return;
    // Do not report before the latest-conversation result lands: null at this moment only means "not resolved yet"; writing it to the URL would pollute the restore source.
    if (latestPending) return;
    hasReportedContextRef.current = true;
    onContextChange?.(
      agentRestorePending ? { conversationId } : { agentId: effectiveAgentId, conversationId },
    );
  }, [effectiveAgentId, conversationId, onContextChange, agentRestorePending, latestPending]);

  const handleCreateConversation = useCallback(() => {
    const agentId = effectiveAgentId;
    if (!agentId) return;
    resetStreamedEvents();
    setInputValue('');
    createMutation.mutate(agentId, {
      onSuccess: (conv) => {
        setConversationId(conv.id);
      },
    });
  }, [effectiveAgentId, createMutation, resetStreamedEvents]);

  // inputValue is only a read condition for "whether it is currently empty" and must not become the effect's trigger:
  // otherwise clearing the input would stuff the bootstrap prompt in again.
  const inputValueRef = useRef(inputValue);
  inputValueRef.current = inputValue;

  useEffect(() => {
    initializedInputRef.current = null;
  }, [workitemId, conversationId]);

  useEffect(() => {
    if (!conversationId || initializedInputRef.current === conversationId
        || isConversationLoading || agentRestorePending || latestPending
        || !conversation.isSuccess || convData?.id !== conversationId) return;
    initializedInputRef.current = conversationId;
    if (turns.length === 0 && !inputValueRef.current.trim() && !isReplying) {
      setInputValue(clarificationBootstrapPrompt(workitemId));
    }
  }, [conversationId, turns.length, isConversationLoading, isReplying, workitemId,
    conversation.isSuccess, convData, agentRestorePending, latestPending]);

  const handleSend = useCallback(() => {
    const content = inputValue.trim();
    const submittedConversationId = conversationId;
    const currentAttachments = pendingAttachmentsRef.current;
    const attachmentIds = currentAttachments
      .map((item) => item.attachment?.id)
      .filter((id): id is number => id != null);
    // Attachments uploading or failed to upload must not be sent with the message: block instead of silently dropping attachments.
    if (currentAttachments.some((item) => !item.attachment)) {
      message.error(t('clarification.attachmentSendBlocked'));
      return;
    }
    if (!content && attachmentIds.length === 0) return;
    // R2: sending is forbidden during a reply, and when history loading failed / the restored identity has not settled:
    // the former must not converse blindly on unknown history (defect 1); in the latter, sending before conversation ownership
    // is validated could deliver the message into the wrong agent's conversation (defect 2).
    // Submitting only blocks the current conversation's own in-flight request: an old conversation's POST must not block a new one (work item 55851).
    if (!submittedConversationId || isSubmittingCurrentConversation || isReplying
      || isConversationLoading || conversationHistoryFailed || agentRestorePending) return;
    // Failed retries of the same draft reuse the clientMessageId: the server dedupes on it, so a timeout resend does not produce two messages.
    const signature = `${content}\u0000${attachmentIds.join(',')}`;
    let attempt = sendAttemptRef.current;
    if (!attempt || attempt.signature !== signature) {
      attempt = { signature, clientMessageId: api.createClientMessageId() };
      sendAttemptRef.current = attempt;
    }
    const { clientMessageId } = attempt;
    setInputValue('');
    // R4: resume bottom-follow when sending a message yourself
    turnHistory.returnLatest();
    followBottomRef.current = true;
    setFollowBottom(true);
    setPendingSubmitConversationIds((prev) => new Set(prev).add(submittedConversationId));
    // Settlement uses the promise returned by this very call: submits from multiple conversations can be in flight together, and per-call callbacks
    // on the mutation observer cannot map one-to-one to individual submits under concurrency; the promise is bound to this submit.
    void submitMutation.mutateAsync({ content, attachmentIds, clientMessageId })
      .then(() => {
        // Clear the attachment draft only on success: on failure the input and attachments must be kept intact for a direct retry.
        // A conversation switched away from during the submit has had its draft released by the scope switch; do not mistakenly clear the new conversation's attachments.
        if (conversationIdRef.current === submittedConversationId) clearPendingAttachments();
      })
      .catch(() => {
        if (conversationIdRef.current === submittedConversationId) {
          setInputValue((current) => current || content);
        }
        message.error(i18n.t('workitem:clarification.sendFailed'));
      })
      .finally(() => {
        setPendingSubmitConversationIds((prev) => {
          if (!prev.has(submittedConversationId)) return prev;
          const next = new Set(prev);
          next.delete(submittedConversationId);
          return next;
        });
      });
  }, [inputValue, conversationId, submitMutation, isSubmittingCurrentConversation, isReplying,
    isConversationLoading, conversationHistoryFailed, agentRestorePending,
    clearPendingAttachments, t, turnHistory.returnLatest]);

  const handleCancelReply = useCallback(() => {
    const turnId = convData?.processingTurnId;
    if (!conversationId || turnId == null || cancelMutation.isPending) return;
    cancelMutation.mutate(turnId, {
      onError: () => {
        message.error(i18n.t('workitem:clarification.stopFailed'));
      },
    });
  }, [conversationId, convData?.processingTurnId, cancelMutation]);

  // Switching send mode: apply optimistically first (key behavior and entry copy must match immediately), then persist the user-level preference serially.
  // Save tasks queue up and run one by one: only one PUT in flight at a time; on rapid consecutive switches the last task
  // saves the final choice, and PUTs completing out of order under concurrency cannot invert the UI and the persisted value (work item 55511 acceptance 2/5).
  const handleSendModeChange = useCallback((next: SendMode) => {
    const valueJson = JSON.stringify(next);
    sendModeRef.current = next;
    sendModeTouchedRef.current = true;
    setSendMode(next);
    queryClient.setQueryData<UserSetting>(
      CLARIFICATION_SEND_MODE_QUERY_KEY,
      { key: CLARIFICATION_SEND_MODE_KEY, valueJson },
    );
    sendModeSaveQueueRef.current = sendModeSaveQueueRef.current.then(async () => {
      try {
        await putMySetting(CLARIFICATION_SEND_MODE_KEY, valueJson);
        savedSendModeRef.current = next;
      } catch {
        // The user has already switched away when this fails: a stale failure — no rollback, no toast; a new task will persist the new choice
        if (sendModeRef.current !== next) return;
        // Roll back to the last successfully persisted value and sync the cache; otherwise the UI says "Enter to send" while Enter actually only inserts a newline
        const rollback = savedSendModeRef.current;
        sendModeRef.current = rollback;
        setSendMode(rollback);
        queryClient.setQueryData<UserSetting>(
          CLARIFICATION_SEND_MODE_QUERY_KEY,
          { key: CLARIFICATION_SEND_MODE_KEY, valueJson: JSON.stringify(rollback) },
        );
        message.error(i18n.t('workitem:clarification.sendModeFailed'));
      }
    });
  }, [queryClient]);

  // R4: auto-scroll only while following the bottom; pause follow after scrolling up away from the bottom.
  // Use instant scrolling (not smooth): while streaming content keeps growing, intermediate states of the smooth animation
  // trigger "not at bottom" scroll decisions, and once follow is wrongly turned off it never scrolls again.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof el.scrollTo !== 'function') return;
    if (!followBottomRef.current) return;
    programmaticScrollPendingRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
  }, [turns, streamedEvents]);

  const handleMessageScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    turnHistory.onScroll(el);
    const nearBottom = isNearScrollBottom(el);
    if (programmaticScrollPendingRef.current) {
      programmaticScrollPendingRef.current = false;
      // Programmatic scroll reached the bottom: keep follow on and do not let intermediate/bottom events repeatedly rewrite the state;
      // if it is no longer at the bottom by now (content just grew again), fall back to the normal decision.
      if (nearBottom) return;
    }
    followBottomRef.current = nearBottom;
    setFollowBottom(nearBottom);
  }, [turnHistory.onScroll]);

  const scrollToBottomAndFollow = useCallback(() => {
    turnHistory.returnLatest();
    followBottomRef.current = true;
    setFollowBottom(true);
    const el = scrollRef.current;
    if (el && typeof el.scrollTo === 'function') {
      programmaticScrollPendingRef.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, []);

  // The header's "executor online" shares its source with the picker page: the same squad-members query (shared cache key), no extra request.
  const headerSquadId = userSelectedAgentRef.current
    ? selection?.squadId ?? null
    : urlRestore.identity?.squadId ?? selection?.squadId ?? null;
  const headerMembers = useQuery({
    queryKey: ['squad-members', 'clarification', headerSquadId],
    queryFn: () => getSquadMembers(headerSquadId as number),
    enabled: headerSquadId != null && headerSquadId > 0 && effectiveAgentId != null,
  });
  const executorOnline = headerMembers.data?.find(m => m.agentId === effectiveAgentId)?.executorOnline;

  const needsAgentSelection = !effectiveAgentId;

  // In fullscreen the body, picker page and input row share one centered column (capped at 1080px): filling the whole screen
  // makes lines too long on wide displays and puts short replies too far from the input, scattering reading focus; 1080 is wider than the prototype's 800,
  // leaving enough horizontal room for tables and code blocks (work item 53035 complained that the 760 cap left most of an ultrawide screen empty).
  // minWidth: 0 lets flex children shrink; overflowWrap catches long links that do not wrap.
  // Must be computed before the picker early-return: switching agents / delivery progress landing both return to the picker page in fullscreen,
  // otherwise that screen would have a different width from the conversation screen.
  const fullscreenColumnStyle: CSSProperties = fullscreen
    ? {
      width: '100%', maxWidth: 1080, marginLeft: 'auto', marginRight: 'auto',
      minWidth: 0, overflowWrap: 'break-word',
    }
    : {};

  if (latestPending) {
    // Lightweight loading state before the latest-conversation result returns: keep only the header row (back/fullscreen still usable),
    // do not render the picker page, avoiding "flash the picker page then jump away".
    return (
      <div className={fullscreen ? 'aw-clarification-panel is-fullscreen' : 'aw-clarification-panel'}>
        <div data-testid="clarification-panel-header" className="aw-cl-head">
          <div className="aw-cl-head-row">
            {headerPrefix}
            {/* Keep a re-selection entry during the resolution window too: if the query is slow to return the user need not be pinned in the loading state;
                clicking takes over selection and late results no longer override it (AC-10). */}
            <Button
              type="text"
              className="aw-cl-ghost"
              icon={<AwStrokeIcon name="transfer" />}
              aria-label={t('clarification.switchAgent')}
              onClick={() => {
                userSelectedAgentRef.current = true;
                setSelection(null);
              }}
            >
              {t('clarification.switchAgent')}
            </Button>
            <span style={{ flex: '1 1 0%' }} />
            {headerSuffix}
          </div>
        </div>
        <div data-testid="clarification-latest-loading" />
      </div>
    );
  }

  if (needsAgentSelection) {
    return (
      <div className={fullscreen ? 'aw-clarification-panel is-fullscreen' : 'aw-clarification-panel'}>
        {/* Picker page header: the outer layer no longer renders a separate header row; the "back/fullscreen" slots are caught here,
            consistent with the conversation page; otherwise there would be no way back after entering the picker page. */}
        <div data-testid="clarification-panel-header" className="aw-cl-head">
          <div className="aw-cl-head-row">
            {headerPrefix}
            <span className="aw-cl-title">{t('detail.aiClarification')}</span>
            <span className="aw-cl-head-actions">{headerSuffix}</span>
          </div>
        </div>
        <div className="aw-cl-pick">
          <div data-testid="clarification-selection-column" className="aw-cl-pick-col" style={fullscreenColumnStyle}>
            <p className="aw-cl-pick-intro">{t('clarification.selectSquadAgent')}</p>
            <p className="aw-cl-pick-intro">{t('clarification.pickIntro', { id: workitemId })}</p>
            <SquadAgentSelector
              value={selection}
              onChange={handleSelectionChange}
            />
          </div>
        </div>
      </div>
    );
  }

  const displayName = convData?.agentName ?? t('clarification.agent');

  // The cap is computed dynamically on every render from the panel container's measured height: after the panel is resized by dragging (50386),
  // the parent size change triggers a re-render and the next drag automatically follows the new cap.
  const panelHeight = panelRef.current?.getBoundingClientRect().height || 0;
  const inputHeightMax = computeInputHeightMax(panelHeight);
  const manualInputHeight = inputHeight == null
    ? null
    : Math.min(inputHeight, inputHeightMax);

  const conversationItems = conversations.data ?? [];
  // "Recent" only trusts real conversation time: a newly created empty conversation with no messages must not pass its creation time off as recent activity.
  const conversationSelectOptions = conversationItems.map((item) => {
    const lastActive = formatDateTime(item.lastTurnAt ?? '', TIME_FULL_NUM);
    return {
      value: item.id,
      selectedLabel: (
        <span className="aw-cl-session-label">
          <span>{t('clarification.conversationNumber', { id: item.id })}</span>
          <span className="s">{t('clarification.lastActive', { date: lastActive })}</span>
        </span>
      ),
      label: (
        <span className="aw-cl-menu-item">
          <span className="t">{t('clarification.conversationNumber', { id: item.id })}</span>
          <span className="s">{t('clarification.lastActive', { date: lastActive })}</span>
          <span className="s">{t('clarification.createdAt', { date: formatDateTime(item.gmtCreate, TIME_FULL_NUM) })}</span>
        </span>
      ),
    };
  });

  const switchAgentButton = (
    <Button
      type="text"
      className="aw-cl-ghost"
      icon={<AwStrokeIcon name="transfer" />}
      aria-label={t('clarification.switchAgent')}
      title={t('clarification.switchAgent')}
      disabled={isCreatingConversation}
      onClick={() => {
        userSelectedAgentRef.current = true;
        setSelection(null);
      }}
    >
      {t('clarification.switchShort')}
    </Button>
  );

  return (
    <div ref={panelRef} className={fullscreen ? 'aw-clarification-panel is-fullscreen' : 'aw-clarification-panel'}>
      <div data-testid="clarification-panel-header" className="aw-cl-head">
        <div className="aw-cl-head-inner">
          <div className="aw-cl-head-row">
            {headerPrefix}
            <div className="aw-cl-who">
              <span className="aw-cl-av" aria-hidden="true"><AgentInitial name={convData?.agentName} /></span>
              <span className="nm" title={displayName}>{displayName}</span>
              {executorOnline !== undefined && (
                <span
                  className={executorOnline ? 'aw-cl-online' : 'aw-cl-online off'}
                  title={executorOnline ? t('clarification.executorOnline') : t('clarification.executorOffline')}
                >
                  <span className="dot" />
                  {executorOnline ? t('clarification.executorOnline') : t('clarification.executorOffline')}
                </span>
              )}
            </div>
            {!fullscreen && headerSuffix ? <div className="aw-cl-head-actions">{headerSuffix}</div> : null}
          </div>
          <div className="aw-cl-head-row">
            {switchAgentButton}
            <div className="aw-cl-session">
              <Select
                data-testid="clarification-conversation-select"
                aria-label={t('clarification.selectClarificationConversation')}
                size="small"
                value={conversationId ?? undefined}
                placeholder={t('clarification.selectConversation')}
                loading={conversations.isLoading}
                disabled={isCreatingConversation}
                onChange={handleSelectConversation}
                options={conversationSelectOptions}
                optionLabelProp="selectedLabel"
                popupMatchSelectWidth={false}
              />
            </div>
            <Button
              type="text"
              className="aw-cl-ghost"
              icon={<AwStrokeIcon name="plus" />}
              onClick={handleCreateConversation}
              loading={isCreatingConversation}
              disabled={isCreatingConversation}
            >
              {t('clarification.newConversation')}
            </Button>
            {fullscreen ? headerSuffix : null}
          </div>
        </div>
      </div>

      <div className="aw-cl-scroll-wrap">
        <div
          ref={scrollRef}
          data-testid="clarification-message-scroll"
          className="aw-cl-body"
          onScroll={handleMessageScroll}
        >
          {/* This column node must live inside the scroll container: the scrolling element is still the scrollRef layer;
              otherwise follow-bottom / back-to-bottom scroll measurements would land on a non-scrolling node. */}
          <div data-testid="clarification-content-column" className="aw-cl-column" style={fullscreenColumnStyle}>
            {!conversationId ? (
              conversations.isError ? (
                <ClarificationLoadError
                  testId="clarification-list-error"
                  description={t('clarification.listFailed')}
                  onRetry={() => { conversations.refetch(); }}
                />
              ) : (
                <div className="aw-cl-state"><strong>{t('clarification.noConversations')}</strong></div>
              )
            ) : conversationHistoryFailed ? (
              <ClarificationLoadError
                testId="clarification-history-error"
                description={t('clarification.historyFailed')}
                onRetry={() => { conversation.refetch(); }}
              />
            ) : (
              <>
                {conversationHistoryStale && (
                  <ClarificationLoadError
                    testId="clarification-history-stale-notice"
                    tone="warning"
                    description={t('clarification.historyStale')}
                    onRetry={() => { conversation.refetch(); }}
                  />
                )}
                {isConversationLoading && turns.length === 0 && (
                  <div data-testid="clarification-history-loading" className="aw-cl-state">
                    {t('clarification.loadingHistory')}
                  </div>
                )}
                {turns.length === 0 && conversation.isSuccess && !isConversationLoading
                  && !showReplyingIndicator && !showProcessingEvents && !awaitingAgentReply && (
                  <div className="aw-cl-state">
                    <span className="ic"><AwStrokeIcon name="msg" size={28} /></span>
                    <strong>{t('clarification.noHistory')}</strong>
                    {t('clarification.noHistoryHint', { name: displayName })}
                  </div>
                )}
                {turns.map((turn, index) => (
                  <div key={turn.id} data-turn-id={turn.id}>
                  <TurnBubble
                    turn={turn}
                    agentName={displayName}
                    workitemId={workitemId}
                    conversationId={conversationId}
                    artifacts={artifacts}
                    onArtifactClick={setPreviewArtifact}
                    detailToggle={
                      <OutboundTurnDetailToggle
                        workitemId={workitemId}
                        conversationId={conversationId}
                        turns={turns}
                        index={index}
                        coveredQuestionIds={coveredQuestionIds}
                      />
                    }
                  />
                  <AutoConversationQuestionHistory entries={questionHistories.get(turn.id) ?? []}
                    base={`/api/workitems/${workitemId}/clarification-conversations/${conversationId}`}
                    conversationId={conversationId!} turnId={turn.id}
                    paged={!!convData?.questionHistoryPaged && (turn.direction === 'IN' || turn.direction === 'INBOUND')}
                    onSettledQuestions={recordHistoricalQuestions}
                    refreshKey={[...(convData?.pendingElicitations ?? []), ...(convData?.answerDeliveries ?? [])].filter(card => card.turnId === turn.id).map(card => `${card.requestId}:${card.status}`).join('|')}
                    deliveryStatuses={convData?.answerDeliveries}
                    canContinue={canWrite && !composerDisabled && !displayedElicitation}
                    onContinue={entry => {
                      if (!canWrite || composerDisabled || displayedElicitation) return;
                      setInputValue(draft => appendQuestionContext(draft, turn.content, entry));
                      composerRef.current?.focus();
                    }} />
                  </div>
                ))}
                {turnHistory.browsingHistory && <Button onClick={scrollToBottomAndFollow}>{historyLatestLabel}</Button>}
                {showProcessingEvents && (
                  // The "waiting for reply" hint is handled solely by the ReplyingIndicator at the bottom, avoiding doubled animations.
                  // The streaming area and the finished TurnBubble share agentBlockStyle() and the same identity meta row,
                  // so font size / line height and vertical position do not jump when the reply lands (continuing the intent of f608cd4a4).
                  <div className="aw-cl-turn">
                    <div className="aw-cl-turn-meta">
                      <span className="aw-cl-av" aria-hidden="true"><AgentInitial name={convData?.agentName} /></span>
                      <strong>{displayName}</strong>
                    </div>
                    <div
                      data-testid="clarification-streaming-bubble"
                      style={agentBlockStyle()}
                    >
                      <ConversationEventView
                        nodes={withoutCoveredQuestions(timeline, allQuestionHistory)}
                        isProcessing={false}
                        artifacts={artifacts}
                        onArtifactClick={setPreviewArtifact}
                        foldScope={`clarification:${conversationId ?? 0}`}
                      />
                    </div>
                  </div>
                )}
                {awaitingAgentReply && (
                  <TurnBubble
                    turn={{ id: -1, direction: 'OUTBOUND' as const, content: streamedText, status: '', error: null, gmtCreate: '' }}
                    agentName={displayName}
                    workitemId={workitemId}
                    conversationId={conversationId}
                    artifacts={artifacts}
                    onArtifactClick={setPreviewArtifact}
                  />
                )}
                {streamedTurnId != null && (
                  <EventSyncStatus
                    preparationStatus={preparationStatus}
                    syncing={syncing}
                    error={detailsError}
                    onRetry={() => void reloadDetails()}
                  />
                )}
                {showReplyingIndicator && <ReplyingIndicator agentName={displayName} />}
              </>
            )}
          </div>
        </div>
        {!followBottom && conversationId ? (
          <Button
            className="aw-cl-tobottom"
            size="small"
            aria-label={t('clarification.bottom')}
            icon={<AwStrokeIcon name="down" />}
            onClick={scrollToBottomAndFollow}
          >
            {t('clarification.bottom')}
          </Button>
        ) : null}
      </div>

      <AnswerDeliveryStatus cards={convData?.answerDeliveries} currentTurnId={currentQuestionTurnId} />
      {conversationId ? (
        displayedElicitation ? (
          <ElicitationWizard
            key={displayedElicitation.requestId}
            requestId={displayedElicitation.requestId}
            message={displayedElicitation.message}
            schema={displayedElicitation.schema}
            submitting={replyingRequestId === displayedElicitation.requestId}
            fullscreen={fullscreen}
            collapsible
            dismissing={dismissingElicitation}
            onReply={(reply) => handleReplyElicitation(displayedElicitation.requestId, reply)}
          />
        ) : (
        <div className="aw-cl-foot">
          <div
            data-testid="clarification-composer"
            style={{
              ...fullscreenColumnStyle,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              position: 'relative',
            }}
            onDragEnter={handleComposerDragEnter}
            onDragOver={handleComposerDragOver}
            onDragLeave={handleComposerDragLeave}
            onDrop={handleComposerDrop}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              data-testid="clarification-file-input"
              style={{ display: 'none' }}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                // Clear first, then go through the async upload: selecting the same file twice in a row must trigger change each time.
                event.target.value = '';
                if (files.length > 0) selectAttachmentFiles(files);
              }}
            />
            <PendingAttachments
              attachments={pendingAttachments}
              disabled={composerDisabled}
              onRemove={removePendingAttachment}
            />
            <div className={composerDisabled ? 'aw-cl-input is-disabled' : 'aw-cl-input'}>
            <span className="aw-cl-grip" aria-hidden="true" />
            <div className="aw-cl-resize">
              <ResizeHandle
                direction="vertical"
                showIndicator={false}
                value={manualInputHeight ?? CLARIFICATION_INPUT_MIN_HEIGHT}
                measureValue={() =>
                  inputWrapRef.current?.getBoundingClientRect().height
                  || manualInputHeight
                  || CLARIFICATION_INPUT_MIN_HEIGHT}
                min={CLARIFICATION_INPUT_MIN_HEIGHT}
                max={inputHeightMax}
                measureMax={() => computeInputHeightMax(
                  panelRef.current?.getBoundingClientRect().height || 0,
                )}
                onChange={setInputHeight}
                onDoubleClick={() => setInputHeight(null)}
                aria-label={t('clarification.resizeInput')}
              />
            </div>
            <div ref={inputWrapRef} style={{ minWidth: 0, position: 'relative' }}>
              <SlashCommandPicker
                commands={slashCommands}
                query={slashQuery}
                onSelect={(command) => {
                  // ACP has no dedicated invoke method; selecting a command just sends `/name ` as plain text
                  setInputValue(`/${command.name} `);
                  composerRef.current?.focus();
                }}
              />
              <MarkdownComposer
                handleRef={composerRef}
                value={inputValue}
                onChange={setInputValue}
                onSendKey={handleSend}
                onFiles={selectAttachmentFiles}
                sendMode={sendMode}
                disabled={composerDisabled}
                placeholder={agentRestorePending ? t('clarification.restoring') : t('clarification.messagePlaceholder')}
                height={manualInputHeight}
                minHeight={72}
                maxHeight={inputHeightMax}
              />
            </div>
            {dragActive ? (
              <div className="aw-clarify-drag-overlay" data-testid="clarification-drag-overlay">
                <PaperClipOutlined style={{ marginRight: 8 }} />
                {t('clarification.attachmentDropHint')}
              </div>
            ) : null}
            <div
              data-testid="clarification-input-actions"
              className="aw-cl-input-row"
              style={{ width: '100%', flexDirection: 'row', justifyContent: 'space-between' }}
            >
              <div style={{ display: 'flex', flex: '1 1 auto', alignItems: 'center', gap: 4, minWidth: 0 }}>
                <Button
                  type="text"
                  className="aw-cl-icon-btn"
                  icon={<AwStrokeIcon name="paperclip" />}
                  aria-label={t('clarification.attachFile')}
                  title={t('clarification.attachFile')}
                  data-testid="clarification-attach"
                  disabled={composerDisabled}
                  onClick={() => fileInputRef.current?.click()}
                />
                <Select<SendMode>
                  size="small"
                  variant="borderless"
                  className="aw-cl-mode-select"
                  popupMatchSelectWidth={false}
                  value={sendMode}
                  onChange={handleSendModeChange}
                  options={SEND_MODE_OPTIONS.map(option => ({ value: option.value, label: option.label }))}
                  aria-label={t('clarification.sendMode')}
                  data-testid="clarification-send-mode-select"
                />
              </div>
              {showReplyingIndicator && cancelSupported && convData?.processingTurnId != null ? (
                <Button
                  size="small"
                  className="aw-cl-send"
                  danger
                  icon={<StopOutlined />}
                  onClick={handleCancelReply}
                  loading={cancelMutation.isPending}
                >
                  {t('clarification.stopResponse')}
                </Button>
              ) : (
                <Button
                  size="small"
                  className="aw-cl-send"
                  type="primary"
                  icon={<AwStrokeIcon name="send" />}
                  aria-label={t('clarification.sendMessage')}
                  onClick={handleSend}
                  loading={isSubmittingCurrentConversation}
                  disabled={composerDisabled || hasBlockingAttachments || !canSendMessage}
                >
                  {t('clarification.send')}
                </Button>
              )}
            </div>
            </div>
          </div>
        </div>
        )
      ) : null}
      {previewArtifact && (
        <ArtifactPreviewDrawer
          key={previewArtifact.id}
          artifact={previewArtifact}
          onClose={() => setPreviewArtifact(null)}
        />
      )}
    </div>
  );
}

/** Execution details semantically belong to this agent answer (OUT bubble), but events are persisted under the paired IN turn. */
function OutboundTurnDetailToggle({ workitemId, conversationId, turns, index, coveredQuestionIds }: {
  workitemId: string;
  conversationId: number;
  turns: ClarificationTurn[];
  index: number;
  coveredQuestionIds?: ReadonlySet<string>;
}) {
  const turn = turns[index];
  if (!isOutboundTurnDirection(turn.direction)) return null;
  // The "canceled" bubble is a server-added notification with no execution events of its own; the pairing logic skips CANCELED
  // IN turns, so attaching it would only point at another turn's details.
  if ((turn.status ?? '').toUpperCase() === 'CANCELED') return null;
  const eventTurnId = findPairedInboundTurnId(turns, index);
  if (eventTurnId == null) return null;
  return (
    <TurnDetailToggle
      workitemId={workitemId}
      conversationId={conversationId}
      turnId={turn.id}
      eventTurnId={eventTurnId}
      coveredQuestionIds={coveredQuestionIds}
    />
  );
}

function TurnBubble({
  turn, agentName, detailToggle, workitemId, conversationId, artifacts, onArtifactClick,
}: {
  turn: ClarificationTurn;
  agentName?: string;
  detailToggle?: ReactNode;
  workitemId: string;
  conversationId: number | null;
  artifacts: Artifact[];
  onArtifactClick: (artifact: Artifact) => void;
}) {
  const { t } = useTranslation('workitem');
  const isUser = turn.direction === 'IN' || turn.direction === 'INBOUND';
  const hasContent = !!turn.content && turn.content.trim().length > 0;

  const statusTag = turn.status === 'CANCELED' ? <Tag>{t('clarification.stopped')}</Tag> : null;

  const ownedContent = conversationNotice(turn.display?.content, 'content', t);
  const ownedError = conversationNotice(turn.display?.error, 'error', t);
  const errorText = turn.error ? (
    <div style={{ color: 'var(--aw-error-deep)', fontSize: 12, marginTop: 4 }}>
      {ownedError ?? turn.error}
    </div>
  ) : null;

  const timeLabel = turn.gmtCreate ? (
    <time title={formatDateTime(turn.gmtCreate, TIME_FULL)}>{formatDateTime(turn.gmtCreate, TIME_HM)}</time>
  ) : null;

  // When the content is empty (AI returned a placeholder) there is nothing to copy.
  // Give the two sides different accessible names: with dozens of messages on screen all named "copy",
  // screen-reader users navigating by button name could not tell which is which.
  const renderCopyAction = (label: string) => (hasContent ? (
    <span className="aw-clarify-msg-actions" style={{ flexShrink: 0 }}>
      {turn.contentHasMore ? <ConversationTurnCopyButton base={`/api/workitems/${workitemId}/clarification-conversations/${conversationId}`} conversationId={conversationId!} turn={turn} label={label} /> : <CopyMessageButton text={turn.content} label={label} />}
    </span>
  ) : null);

  if (isUser) {
    return (
      <div className="aw-clarify-msg aw-cl-turn user">
        {/* The input is already a Markdown editor, so user messages also render through MarkdownView
            (whiteSpace is set to normal inside MarkdownView and does not inherit the bubble's pre-wrap). */}
        <div data-testid="clarification-user-bubble" style={userBubbleStyle()}>
          {conversationId != null && turn.attachments && turn.attachments.length > 0 ? (
            <SentAttachments
              workitemId={workitemId}
              conversationId={conversationId}
              attachments={turn.attachments}
            />
          ) : null}
          {/* An attachment-only message has no text content: the attachment block is the whole message; do not render empty Markdown. */}
          {hasContent ? <AutoConversationTurnContent base={`/api/workitems/${workitemId}/clarification-conversations/${conversationId}`} conversationId={conversationId!} turn={turn} className="aw-clarify-md" /> : null}
          {errorText}
        </div>
        <div className="aw-cl-turn-meta">
          {statusTag}
          {timeLabel}
          {renderCopyAction(t('clarification.copyMyMessage'))}
        </div>
      </div>
    );
  }

  return (
    <div className="aw-clarify-msg aw-cl-turn">
      <div className="aw-cl-turn-meta">
        <span className="aw-cl-av"><AgentInitial name={agentName} /></span>
        <strong>{agentName || 'AI'}</strong>
        {timeLabel}
        {statusTag}
        {renderCopyAction(t('clarification.copyReply'))}
      </div>
      <div data-testid="clarification-agent-block" style={agentBlockStyle()}>
        {ownedContent != null
          ? <div style={{ whiteSpace: 'pre-wrap' }}>{ownedContent}</div>
          : hasContent
            ? (
              <AutoConversationTurnContent
                base={`/api/workitems/${workitemId}/clarification-conversations/${conversationId}`}
                conversationId={conversationId!}
                turn={turn}
                className="aw-clarify-md"
                artifacts={artifacts}
                onArtifactClick={onArtifactClick}
              />
            )
            : <span style={{ color: 'var(--aw-text-3)' }}>{t('clarification.noResponse')}</span>}
        {errorText}
        {detailToggle}
      </div>
    </div>
  );
}

/** requestedSchema is a JSON string passed through verbatim by the backend. If it cannot be parsed, hand the raw text to
 *  parseElicitationSchema so it degrades to a JSON text area instead of a blank screen. */
function parseSchemaJson(schema: string | null): unknown {
  if (!schema) return null;
  try {
    return JSON.parse(schema);
  } catch {
    return schema;
  }
}
