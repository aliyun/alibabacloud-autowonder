import { createContext, useContext } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { isFoldExpanded, setFoldExpanded } from './foldingState';

/**
 * Conversation scope for fold state: the same node identity (turnId/attempt/eventSeq) can appear in
 * different conversations; the scope keeps expanded state from leaking across conversations.
 * When absent, falls back to the process-wide node key.
 */
export const FoldScopeContext = createContext('');

interface PersistentFoldProps {
  foldKey: string;
  summary: ReactNode;
  summaryStyle?: CSSProperties;
  style?: CSSProperties;
  /** For fold blocks that reuse existing class-name styles (e.g. the timeline's aw-cl-step). */
  className?: string;
  children: ReactNode;
}

/** Native details loses its expanded state on unmount; restore it by foldKey on mount and write it back on toggle. */
export function PersistentFold({ foldKey, summary, summaryStyle, style, className, children }: PersistentFoldProps) {
  const scope = useContext(FoldScopeContext);
  const scopedKey = scope ? `${scope}:${foldKey}` : foldKey;
  return <details className={className} open={isFoldExpanded(scopedKey)} style={style}
    onToggle={event => setFoldExpanded(scopedKey, event.currentTarget.open)}>
    <summary style={summaryStyle}>{summary}</summary>
    {children}
  </details>;
}
