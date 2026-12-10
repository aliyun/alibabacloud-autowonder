import { useCallback, useEffect, useRef } from 'react';
import { i18n } from '@/shared/i18n';
import { showBrowserNotification } from '@/shared/notifications/browserNotification';
import { clarificationClaimKey } from '@/shared/notifications/browserNotificationClaim';
import { writeClarifyView } from '../clarifyView';

export interface ClarificationNotificationIdentity {
  workspaceId: number | null;
  userId: number | null;
  workitemId: string | number;
  conversationId: number | null;
  agentId: number | null;
}

export interface UseClarificationBrowserNotificationOptions {
  identity: ClarificationNotificationIdentity;
  /** The requestId of the pending question actually active on the current panel (the one visible after rendering). */
  activeRequestId: string | null;
  /** pendingElicitations from the conversation details; serves as the "old questions" baseline only after the first snapshot settles. */
  initialPendingRequestIds: string[];
  snapshotReady: boolean;
  /** requestIds that are settled/answered/delivered; no further reminders. */
  resolvedRequestIds: string[];
  navigate: (path: string) => void;
}

export interface ClarificationNotificationDeps {
  visibility?: () => DocumentVisibilityState;
  show?: typeof showBrowserNotification;
}

export function buildClarificationDeepLink(input: {
  workitemId: string | number;
  agentId: number | null;
  conversationId: number | null;
}): string {
  const params = writeClarifyView(new URLSearchParams(), {
    mode: 'clarify',
    agentId: input.agentId,
    conversationId: input.conversationId,
  });
  const query = params.toString();
  return query ? `/workitems/${input.workitemId}?${query}` : `/workitems/${input.workitemId}`;
}

/**
 * "Newly appearing" pending questions in an already-open clarification panel get a single generic browser
 * reminder, only while the tab is hidden. Old pendings restored on refresh, WS replays, StrictMode re-runs,
 * settled questions and questions already seen in the foreground are not reminded.
 */
export function useClarificationBrowserNotification(
  options: UseClarificationBrowserNotificationOptions,
  deps: ClarificationNotificationDeps = {},
) {
  const { identity, activeRequestId, initialPendingRequestIds, snapshotReady, resolvedRequestIds, navigate } = options;

  const identityRef = useRef(identity);
  identityRef.current = identity;
  const heldRef = useRef<Notification[]>([]);
  // One per conversation: old-question baseline + already-handled requestIds; neither gets reminded again.
  const baselineRef = useRef<{ conversationId: number; ids: Set<string> } | null>(null);
  const handledRef = useRef<Set<string>>(new Set());
  const identityKeyRef = useRef<string | null>(null);

  const closeHeld = useCallback(() => {
    heldRef.current.forEach((handle) => {
      try {
        handle.close();
      } catch {
        /* ignore */
      }
    });
    heldRef.current = [];
  }, []);

  // Rebuild the baseline and dedup set when the conversation identity changes; async tasks from the old conversation must not leak into the new one.
  // Compare the identity key instead of clearing unconditionally: StrictMode re-runs the effect once, and unconditional clearing would remind the same question twice.
  useEffect(() => {
    const key = [
      identity.workspaceId, identity.userId, identity.workitemId, identity.conversationId,
    ].join(':');
    if (identityKeyRef.current !== key) {
      identityKeyRef.current = key;
      closeHeld();
      handledRef.current = new Set();
      baselineRef.current = null;
    }
    return closeHeld;
  }, [closeHeld, identity.workspaceId, identity.userId, identity.workitemId, identity.conversationId]);

  useEffect(() => {
    if (identity.conversationId == null || !snapshotReady) return;
    const current = baselineRef.current;
    if (current && current.conversationId === identity.conversationId) return;
    // First conversation-detail snapshot settled: all pendings at this moment are old questions; do not trigger reminders.
    baselineRef.current = {
      conversationId: identity.conversationId,
      ids: new Set(initialPendingRequestIds),
    };
    handledRef.current = new Set();
  }, [identity.conversationId, initialPendingRequestIds, snapshotReady]);

  useEffect(() => {
    if (!activeRequestId) {
      // Question answered/expired/collapsed: close the system notifications held by this page together.
      closeHeld();
      return;
    }
    const baseline = baselineRef.current;
    const conversationId = identity.conversationId;
    if (conversationId == null || !baseline || baseline.conversationId !== conversationId) return;
    if (baseline.ids.has(activeRequestId)) return;
    if (resolvedRequestIds.includes(activeRequestId)) return;
    if (handledRef.current.has(activeRequestId)) return;

    const captured = identity;
    if (captured.workspaceId == null || captured.userId == null || captured.conversationId == null) {
      return;
    }

    // Record regardless of foreground or background: a question seen in the foreground is not re-sent after switching to background.
    handledRef.current.add(activeRequestId);

    const visibilityOf = deps.visibility
      ?? (() => (typeof document === 'undefined' ? 'visible' : document.visibilityState));
    if (visibilityOf() !== 'hidden') return;

    const captureIsCurrent = () => {
      const now = identityRef.current;
      return now.workspaceId === captured.workspaceId
        && now.userId === captured.userId
        && now.workitemId === captured.workitemId
        && now.conversationId === captured.conversationId;
    };

    const show = deps.show ?? showBrowserNotification;
    void show(
      {
        key: clarificationClaimKey(
          captured.workspaceId,
          captured.userId,
          captured.workitemId,
          captured.conversationId,
          activeRequestId,
        ),
        // Desktop gets only a generic hint; do not leak the AI question body or user content into system notifications.
        title: i18n.t('workitem:clarificationBrowserTitle', { id: captured.workitemId }),
        body: i18n.t('workitem:clarificationBrowserBody'),
        workspaceId: captured.workspaceId,
        userId: captured.userId,
        onClick: () => {
          if (!captureIsCurrent()) return;
          navigate(buildClarificationDeepLink({
            workitemId: captured.workitemId,
            agentId: captured.agentId,
            conversationId: captured.conversationId,
          }));
        },
      },
      { resolveIdentity: () => identityRef.current },
    ).then((handle) => {
      if (!handle) return;
      if (captureIsCurrent()) {
        heldRef.current.push(handle);
      } else {
        handle.close();
      }
    }).catch(() => {
      /* Display failure does not affect in-app behavior */
    });
  }, [activeRequestId, closeHeld, deps.show, deps.visibility, identity, navigate, resolvedRequestIds, snapshotReady]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        // Returning to the foreground only closes already-shown system notifications; no new in-page reminders.
        closeHeld();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [closeHeld]);
}
