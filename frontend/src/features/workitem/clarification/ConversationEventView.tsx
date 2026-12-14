import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { Typography, Spin } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import type { TimelineNode } from './timeline';
import { renderTimelineNode } from './eventRegistry';
import type { Artifact } from '@/shared/types/workitem';
import { EventWindowBoundary, EventWindowLatest } from './eventContentWindows';
import { FoldScopeContext } from './PersistentFold';

interface ConversationEventViewProps {
  /** The timeline is produced by useClarificationEvents; this component only renders it and does not merge again. */
  nodes: TimelineNode[];
  isProcessing: boolean;
  artifacts?: Artifact[];
  onArtifactClick?: (artifact: Artifact) => void;
  onOpenEventContent?: (eventId: number, summary: string) => void;
  /** Fold-state scope (entry + conversation) so identically named nodes in different conversations don't share expanded state. */
  foldScope?: string;
}

export function ConversationEventView({
  nodes, isProcessing, artifacts, onArtifactClick, onOpenEventContent, foldScope,
}: ConversationEventViewProps) {
  const { t } = useTranslation('workitem');
  // null means follow the tail: the window advances as new nodes arrive, without comparing against the old length (which lags and stalls under async commits).
  const [windowEnd, setWindowEnd] = useState<number | null>(null);
  const earlier = useRef<HTMLDivElement>(null);
  const later = useRef<HTMLDivElement>(null);
  const end = windowEnd == null ? nodes.length : Math.min(nodes.length, Math.max(200, windowEnd));
  const start = Math.max(0, end - 200);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const length = nodes.length;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (entry.target === earlier.current) setWindowEnd(previous => Math.max(200, Math.min(length, previous ?? length) - 100));
        if (entry.target === later.current) setWindowEnd(previous => {
          const next = Math.min(length, previous ?? length) + 100;
          return next >= length ? null : next;
        });
      }
    }, { rootMargin: '100px' });
    if (earlier.current) observer.observe(earlier.current);
    if (later.current) observer.observe(later.current);
    return () => observer.disconnect();
  }, [start, end, nodes.length]);
  const hasReplyText = nodes.some((node) => node.kind === 'text' && !!node.text);
  const latest = nodes.find(node => node.contentWindow?.navigation)?.contentWindow;

  if (nodes.length === 0 && isProcessing) {
    return (
      <div style={{ padding: 16, textAlign: 'center' }}>
        <Spin indicator={<LoadingOutlined />} />
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
          {t('clarification.waiting')}
        </Typography.Text>
      </div>
    );
  }

  if (nodes.length === 0) {
    return null;
  }

  return (
    <FoldScopeContext.Provider value={foldScope ?? ''}>
    <div style={{ padding: '8px 0' }}>
      {latest && <div style={{ position: 'sticky', top: 0, zIndex: 1 }}><EventWindowLatest window={latest} /></div>}
      {start > 0 && <><div aria-hidden style={{ height: start * 48, overflowAnchor: 'none' }} /><div ref={earlier} data-testid="events-window-earlier" style={{ height: 1, overflowAnchor: 'none' }} /></>}
      {nodes.slice(start, end).map((node) => (
        <div key={node.id} data-event-body={node.id} data-content-first={node.contentWindow?.first}
          data-content-last={node.contentWindow?.last}>
          {node.contentWindow && !node.contentWindow.navigation && (node.contentWindow.first > 0 || node.contentWindow.evicted) &&
            <EventWindowBoundary window={node.contentWindow} direction={node.contentWindow.evicted ? 'restore' : 'earlier'} />}
          {renderTimelineNode(node, (artifacts && onArtifactClick) || onOpenEventContent
            ? {
              artifacts: artifacts ?? [],
              onArtifactClick: onArtifactClick ?? (() => undefined),
              onOpenEventContent,
            }
            : undefined)}
          {node.contentWindow && !node.contentWindow.navigation && node.contentWindow.last + 1 < node.contentWindow.total &&
            <EventWindowBoundary window={node.contentWindow} direction="later" />}
        </div>
      ))}
      {end < nodes.length && <><div ref={later} style={{ height: 1, overflowAnchor: 'none' }} /><div aria-hidden style={{ height: (nodes.length - end) * 48, overflowAnchor: 'none' }} /></>}
      {isProcessing && !hasReplyText && (
        <Spin indicator={<LoadingOutlined />} style={{ marginTop: 8 }} />
      )}
    </div>
    </FoldScopeContext.Provider>
  );
}
