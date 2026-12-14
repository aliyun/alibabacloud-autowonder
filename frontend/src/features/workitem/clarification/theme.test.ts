import { describe, expect, it } from 'vitest';
import { CLARIFICATION_THEME, agentBlockStyle, userBubbleStyle } from './theme';

describe('clarification theme', () => {
  it('keeps agent replies flat: no background, border or padding', () => {
    // Core invariant of plan A: AI replies land directly on the white background, without a bubble.
    // If anyone adds a background color or border back, this test goes red.
    const style = agentBlockStyle();
    expect(style).not.toHaveProperty('backgroundColor');
    expect(style).not.toHaveProperty('border');
    expect(style).not.toHaveProperty('padding');
  });

  it('gives user bubbles a borderless tinted surface', () => {
    const style = userBubbleStyle();
    expect(style.backgroundColor).toBe(CLARIFICATION_THEME.userBubble);
    expect(style).not.toHaveProperty('border');
    expect(style.borderRadius).toBe(CLARIFICATION_THEME.radiusBubble);
  });

  it('never sets whiteSpace on either style', () => {
    // Inheriting pre-wrap would render newlines between markdown block elements as literal blank lines,
    // producing large line-gap whitespace; whiteSpace must be decided by the caller per content type.
    expect(userBubbleStyle()).not.toHaveProperty('whiteSpace');
    expect(agentBlockStyle()).not.toHaveProperty('whiteSpace');
  });

  it('uses the shared appearance tokens for every surface', () => {
    // Lock the shared appearance tokens so the clarification panel cannot regress to fixed light colors.
    expect(CLARIFICATION_THEME.surface).toBe('var(--aw-panel)');
    expect(CLARIFICATION_THEME.hairline).toBe('var(--aw-border)');
    expect(CLARIFICATION_THEME.controlBorder).toBe('var(--aw-border)');
    expect(CLARIFICATION_THEME.textPrimary).toBe('var(--aw-text)');
    expect(CLARIFICATION_THEME.textMuted).toBe('var(--aw-text-3)');
    expect(CLARIFICATION_THEME.userBubble).toBe('var(--aw-gray-bg)');
    expect(CLARIFICATION_THEME.codeSurface).toBe('var(--aw-raised)');
    expect(CLARIFICATION_THEME.codeBorder).toBe('var(--aw-border)');
    expect(CLARIFICATION_THEME.radiusBubble).toBe(8);
  });

  it('carries no fixed content width token', () => {
    // The fullscreen centered-column cap (1080px) lives only in the panel's fullscreenColumnStyle, not in theme tokens;
    // the former contentMaxWidth: 760 left most of ultra-wide screens horizontally empty (Work item 53035) — pin its removal.
    expect(CLARIFICATION_THEME).not.toHaveProperty('contentMaxWidth');
    expect(Object.keys(CLARIFICATION_THEME).some((key) => /width/i.test(key))).toBe(false);
  });
});
