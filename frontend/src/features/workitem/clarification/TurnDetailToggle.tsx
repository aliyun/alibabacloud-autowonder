import { useState } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { useTurnEvents } from './hooks';
import { questionIdentity } from './answerHistory';
import type { TimelineNode } from './timeline';
import { ConversationEventView } from './ConversationEventView';
import { EventSyncStatus } from './EventSyncStatus';

interface TurnDetailToggleProps {
  workitemId: number | string;
  conversationId: number;
  /** The OUT bubble's own turn id; used only to identify this entry. */
  turnId: number;
  /** Events are persisted per IN turn; on-demand loading must query with the paired IN turn id. */
  eventTurnId: number;
  coveredQuestionIds?: ReadonlySet<string>;
}

/**
 * Detail replay shows only the "process", not the "conclusion".
 *
 * The accumulated text events equal the turn.content persisted for this turn (see streamedText in hooks.ts),
 * and it is already rendered by the OUT bubble. Including it in the details would show the same reply twice
 * on screen. The exception is windowed history text (contentWindow), which is not in the bubble and must be kept.
 */
export function processNodesOf(timeline: readonly TimelineNode[]): TimelineNode[] {
  return timeline.filter(node => node.kind !== 'text' || !!node.contentWindow);
}

export function TurnDetailToggle({ workitemId, conversationId, turnId, eventTurnId,
  coveredQuestionIds }: TurnDetailToggleProps) {
  const { t } = useTranslation('workitem');
  const [open, setOpen] = useState(false);
  const feed = useTurnEvents(workitemId, conversationId, eventTurnId, open);
  const nodes = processNodesOf(feed.timeline).filter(node => !node.elicitation
    || !coveredQuestionIds?.has(questionIdentity(node.turnId, node.elicitation.requestId)));
  return <div style={{ marginTop: 4 }}>
    <Button type="link" size="small" data-testid={`turn-detail-toggle-${turnId}`}
      style={{ padding: 0, height: 'auto', fontSize: 13 }} onClick={() => setOpen(previous => !previous)}>
      {open ? t('clarification.hideDetails') : t('clarification.showDetails')}
    </Button>
    {open && <div data-testid={`turn-detail-${turnId}`} style={{ marginTop: 4 }}>
      <ConversationEventView nodes={nodes} isProcessing={false} foldScope={`clarification:${conversationId}`} />
      <EventSyncStatus preparationStatus={feed.preparationStatus} syncing={feed.syncing}
        error={feed.isError} onRetry={() => void feed.reload()} />
    </div>}
  </div>;
}
