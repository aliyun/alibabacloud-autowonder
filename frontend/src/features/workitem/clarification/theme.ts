import type { CSSProperties } from 'react';

/** The clarification panel reuses the site-wide appearance tokens, keeping flat replies and bubble dimensions. */
export const CLARIFICATION_THEME = {
  surface: 'var(--aw-panel)',
  hairline: 'var(--aw-border)',
  controlBorder: 'var(--aw-border)',
  userBubble: 'var(--aw-gray-bg)',
  codeSurface: 'var(--aw-raised)',
  codeBorder: 'var(--aw-border)',
  textPrimary: 'var(--aw-text)',
  textSecondary: 'var(--aw-text-2)',
  textMuted: 'var(--aw-text-3)',
  radiusBubble: 8,
  radiusBlock: 8,
  radiusControl: 6,
} as const;

/** User message bubble: gray background, no border, radius 8, right-aligned.
 *  No whiteSpace — content renders through MarkdownView, which controls it internally per markdown semantics. */
export function userBubbleStyle(): CSSProperties {
  return {
    padding: '8px 12px',
    borderRadius: CLARIFICATION_THEME.radiusBubble,
    backgroundColor: CLARIFICATION_THEME.userBubble,
    fontSize: 13,
    lineHeight: '22px',
    overflowWrap: 'anywhere',
  };
}

/** AI reply: laid flat on the white background — no background color, no border, no padding.
 *  Streaming and completed states share this function so rendering stays consistent during and after the reply. */
export function agentBlockStyle(): CSSProperties {
  return {
    fontSize: 13,
    lineHeight: '22px',
    color: CLARIFICATION_THEME.textPrimary,
  };
}
