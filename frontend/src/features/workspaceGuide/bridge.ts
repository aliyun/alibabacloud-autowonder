import { useSyncExternalStore } from 'react';

/**
 * Bridge between the guide and Chief. They are independent components (Chief is mounted once globally in AppLayout);
 * this module-level channel passes open/expand/prefill requests and send results without mounting Chief twice,
 * and without simulating the guide flow via DOM clicks.
 */
export interface ChiefOpenRequest {
  seq: number;
  /** User entries (top bar, floating button, smart work item creation) mark user; the guide itself marks guide, and user requests are ignored during the guide. */
  source?: 'user' | 'guide';
  expanded: boolean;
  conversationId: number | null;
  clientMessageId: string | null;
  prefill: string | null;
  onPrefillResult?: (accepted: boolean) => void;
}

type OpenListener = (request: ChiefOpenRequest) => void;

let sequence = 0;
const openListeners = new Set<OpenListener>();
// Chief is mounted globally in AppLayout; on cold-start recovery to phase 1 the guide Host's effect may subscribe before it does,
// so queue when there is no subscriber yet and replay on the first subscription, otherwise the panel would never open.
let unclaimedOpens: ChiefOpenRequest[] = [];

export function openChiefPanel(request: Partial<Omit<ChiefOpenRequest, 'seq'>> = {}): void {
  const payload: ChiefOpenRequest = {
    seq: ++sequence,
    source: request.source,
    expanded: request.expanded ?? false,
    conversationId: request.conversationId ?? null,
    clientMessageId: request.clientMessageId ?? null,
    prefill: request.prefill ?? null,
    onPrefillResult: request.onPrefillResult,
  };
  if (openListeners.size === 0) {
    unclaimedOpens.push(payload);
    return;
  }
  openListeners.forEach(listener => listener(payload));
}

export function subscribeChiefOpenPanel(listener: OpenListener): () => void {
  openListeners.add(listener);
  if (unclaimedOpens.length) {
    const queued = unclaimedOpens;
    unclaimedOpens = [];
    queued.forEach(request => listener(request));
  }
  return () => { openListeners.delete(listener); };
}

const closeListeners = new Set<() => void>();

/** Collapse the preparation view when the configuration phase ends and phase 2 begins, leaving only the top entry as the target. */
export function closeChiefPanel(): void {
  closeListeners.forEach(listener => listener());
}

export function subscribeChiefClosePanel(listener: () => void): () => void {
  closeListeners.add(listener);
  return () => { closeListeners.delete(listener); };
}

const panelOpenListeners = new Set<() => void>();
let panelOpen = false;

/** While the panel is open the top-bar entry returns to a weak primary background (prototype section 35); it restores the ghost state after closing. */
export function publishChiefPanelOpen(open: boolean): void {
  if (panelOpen === open) return;
  panelOpen = open;
  panelOpenListeners.forEach(listener => listener());
}

export function useChiefPanelOpen(): boolean {
  return useSyncExternalStore(
    listener => { panelOpenListeners.add(listener); return () => { panelOpenListeners.delete(listener); }; },
    () => panelOpen,
    () => false,
  );
}

export type GuideNoticeKind = 'advance' | 'skip' | 'send' | 'reserve' | 'conflict';

export interface GuideRuntime {
  active: boolean;
  workspaceId: number | null;
  stage: number;
  substep: number;
  capabilityReady: boolean;
  /** Chief-side setup.ready; phase 1 can enter the initialization phase only when it is true. */
  ready: boolean;
  /** While PENDING, do not raise Chief or show the explainer strip; the panel stays closed too. */
  pending: boolean;
  notice: GuideNoticeKind | null;
  setupError: string | null;
  prefillBlocked: boolean;
}

const idleRuntime: GuideRuntime = {
  active: false,
  workspaceId: null,
  stage: 1,
  substep: 0,
  capabilityReady: false,
  ready: false,
  pending: false,
  notice: null,
  setupError: null,
  prefillBlocked: false,
};
let runtime: GuideRuntime = idleRuntime;
const runtimeListeners = new Set<() => void>();

export function publishGuideRuntime(next: Partial<GuideRuntime> | null): void {
  runtime = next === null ? idleRuntime : { ...runtime, ...next };
  runtimeListeners.forEach(listener => listener());
}

export function useGuideRuntime(): GuideRuntime {
  return useSyncExternalStore(
    listener => { runtimeListeners.add(listener); return () => { runtimeListeners.delete(listener); }; },
    () => runtime,
    () => idleRuntime,
  );
}

export type GuideEvent =
  | { type: 'setup-ready' }
  | { type: 'substep-completed' }
  | { type: 'setup-error'; substep: number; message: string | null }
  | { type: 'send-succeeded'; conversationId: number; clientMessageId: string }
  | { type: 'send-failed' };

const guideEventListeners = new Set<(event: GuideEvent) => void>();

export function emitGuideEvent(event: GuideEvent): void {
  guideEventListeners.forEach(listener => listener(event));
}

export function subscribeGuideEvents(listener: (event: GuideEvent) => void): () => void {
  guideEventListeners.add(listener);
  return () => { guideEventListeners.delete(listener); };
}

export interface PreparedSend {
  conversationId: number;
  clientMessageId: string;
}

type PrepareSend = (existingConversationId: number | null) => Promise<PreparedSend>;
let prepareSendImpl: PrepareSend | null = null;

/** Chief registers the send-preparation implementation: reuse/create the guide conversation and generate or reuse the dedup key. */
export function registerGuideSendPreparation(implementation: PrepareSend | null): void {
  prepareSendImpl = implementation;
}

export async function prepareGuideSend(existingConversationId: number | null): Promise<PreparedSend> {
  if (!prepareSendImpl) {
    throw new Error('Chief is not ready to prepare the initialization message');
  }
  return prepareSendImpl(existingConversationId);
}

/** Clear bridge state in tests and on workspace switches, so events or requests from the previous workspace do not leak into the new one. */
export function resetWorkspaceGuideBridge(): void {
  runtime = idleRuntime;
  runtimeListeners.forEach(listener => listener());
  prepareSendImpl = null;
  guideActionProvider = null;
  unclaimedOpens = [];
  openListeners.clear();
  closeListeners.clear();
  guideEventListeners.clear();
  panelOpen = false;
  panelOpenListeners.forEach(listener => listener());
}

export type GuideActionName = 'skip' | 'retry' | 'retryPrefill' | 'disable';
export type GuideActionHandlers = Partial<Record<GuideActionName, () => void>>;

let guideActionProvider: (() => GuideActionHandlers) | null = null;

/** The explainer strip renders inside the Chief panel; button actions are handed back to the guide Host for execution. */
export function registerGuideActions(provider: (() => GuideActionHandlers) | null): void {
  guideActionProvider = provider;
}

export function runGuideAction(name: GuideActionName): void {
  guideActionProvider?.()[name]?.();
}
