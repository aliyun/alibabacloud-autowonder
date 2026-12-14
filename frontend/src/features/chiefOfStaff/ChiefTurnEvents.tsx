import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { ConversationEventView } from '@/features/workitem/clarification/ConversationEventView';
import { AutoConversationQuestionHistory } from '@/shared/ui/AutoConversationQuestionHistory';
import { projectQuestionHistory, withoutCoveredQuestions, type QuestionHistoryEntry } from '@/features/workitem/clarification/answerHistory';
import type { ClarificationElicitation } from '@/features/workitem/clarification/types';
import { EventSyncStatus } from '@/features/workitem/clarification/EventSyncStatus';
import { createEventDisplaySource } from '@/features/workitem/clarification/eventDisplay';
import { useEventSummaryFeed } from '@/features/workitem/clarification/useEventSummaryFeed';
import { useEventViewport } from '@/features/workitem/clarification/useEventViewport';

export function ChiefTurnEvents({ conversationId, turnId, processing, onContentChange, questionHistory, questionHistoryPaged, questionRefreshKey, answerDeliveries, onContinue, canContinue, onSettledQuestions }: {
  onSettledQuestions?: (conversationId: number, turnId: number, requestIds: readonly string[]) => void;
  questionHistory?: ClarificationElicitation[] | null;
  questionHistoryPaged?: boolean;
  questionRefreshKey?: string;
  answerDeliveries?: ClarificationElicitation[] | null;
  onContinue?: (entry: QuestionHistoryEntry) => void;
  canContinue?: boolean;
  onContentChange?: () => void;
  scope: readonly unknown[]; conversationId: number; turnId: number; processing: boolean;
}) {
  const { t } = useTranslation('workitem');
  const viewport = useEventViewport();
  // Historical tool details are collapsed by default and only fetched when opened; while running, the live process is expanded, and it collapses immediately with the status when the run completes.
  // When the turn status changes, discard the manual choice so a selection from the previous state does not leave the completed process expanded.
  const [manual, setManual] = useState<'open' | 'closed' | null>(null);
  const [runState, setRunState] = useState(processing);
  if (runState !== processing) { setRunState(processing); setManual(null); }
  const open = manual === null ? processing : manual === 'open';
  const source = useMemo(
    () => createEventDisplaySource(`/api/platform/conversations/${conversationId}`),
    [conversationId],
  );
  // The displayed process is not trimmed or replaced wholesale by the 1000-event window; in the completed state, read everything at once before rendering.
  const feed = useEventSummaryFeed({
    source, conversationId, turnId, enabled: open, processing,
    keepAllEvents: true, atomicHistory: !processing,
  });
  const nodes = useMemo(() => {
    const attempt = feed.timeline.reduce((max, node) => Math.max(max, node.dispatchAttempt ?? 0), 0);
    return feed.timeline.filter(node => node.kind !== 'thinking'
      && (node.kind !== 'text' || !!node.contentWindow || (processing && (node.dispatchAttempt ?? 0) === attempt)));
  }, [feed.timeline, processing]);
  const history = useMemo(() => projectQuestionHistory(turnId, questionHistory, nodes), [turnId, questionHistory, nodes]);
  const settledRequestIds = useMemo(() => nodes.filter(node => node.elicitation?.resolved)
    .map(node => node.elicitation!.requestId), [nodes]);
  // Do not fetch events while collapsed: settlement decisions rely on the question-history pagination conclusion; take the union of both so writing back an empty set does not re-release the cards.
  const questionSettled = useRef<readonly string[]>([]);
  const recordQuestions = useCallback((id: number, ids: readonly string[]) => {
    if (id === turnId) questionSettled.current = ids;
    onSettledQuestions?.(conversationId, id, [...new Set([...settledRequestIds, ...ids])]);
  }, [conversationId, onSettledQuestions, settledRequestIds, turnId]);
  useEffect(() => { onSettledQuestions?.(conversationId, turnId,
    [...new Set([...questionSettled.current, ...settledRequestIds])]); },
    [conversationId, turnId, settledRequestIds, onSettledQuestions]);
  useLayoutEffect(() => { onContentChange?.(); }, [nodes, history, onContentChange]);
  return <div ref={viewport.ref} style={{ minHeight: processing ? 1 : viewport.height }}>
    <AutoConversationQuestionHistory base={`/api/platform/conversations/${conversationId}`} conversationId={conversationId}
      turnId={turnId} paged={!!questionHistoryPaged} enabled={viewport.visible || processing}
      refreshKey={questionRefreshKey} deliveryStatuses={answerDeliveries}
      entries={history} onContinue={onContinue} canContinue={canContinue} onSettledQuestions={recordQuestions} />
    <div style={{ marginTop: 4 }}>
      <Button type="link" size="small" data-testid={`chief-turn-detail-toggle-${turnId}`}
        style={{ padding: 0, height: 'auto', fontSize: 13 }}
        onClick={() => setManual(open ? 'closed' : 'open')}>
        {open ? t('clarification.hideDetails') : t('clarification.showDetails')}
      </Button>
      {open && <div data-testid={`chief-turn-detail-${turnId}`} style={{ marginTop: 4 }}>
        <ConversationEventView
          nodes={withoutCoveredQuestions(nodes, history)}
          isProcessing={false}
          foldScope={`chief:${conversationId}`}
        />
        <EventSyncStatus
          preparationStatus={feed.preparationStatus}
          syncing={feed.syncing}
          error={feed.error}
          onRetry={() => void feed.reload()}
        />
      </div>}
    </div>
  </div>;
}
