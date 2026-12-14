import { i18n } from '@/shared/i18n';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ReplyingIndicator,
  CLARIFICATION_REPLYING_TEXTS,
  REPLYING_INDICATOR_ROTATE_INTERVAL_MS,
  REPLYING_INDICATOR_STYLES,
  pickNextReplyingIndicator,
} from './ReplyingIndicator';

describe('pickNextReplyingIndicator', () => {
  it('returns current when there are no candidates', () => {
    expect(pickNextReplyingIndicator('a', [], () => 0)).toBe('a');
  });

  it('returns the only candidate even when it equals current', () => {
    expect(pickNextReplyingIndicator('a', ['a'], () => 0)).toBe('a');
  });

  it('never returns the current value when alternatives exist', () => {
    for (let pick = 0; pick < CLARIFICATION_REPLYING_TEXTS.length; pick += 1) {
      const current = CLARIFICATION_REPLYING_TEXTS[0];
      const next = pickNextReplyingIndicator(current, CLARIFICATION_REPLYING_TEXTS, () => pick);
      expect(next).not.toBe(current);
      expect(CLARIFICATION_REPLYING_TEXTS).toContain(next);
    }
  });

  it('rotates deterministically with an injected pick', () => {
    expect(pickNextReplyingIndicator('dots', REPLYING_INDICATOR_STYLES, () => 0)).toBe('spinner');
    expect(pickNextReplyingIndicator('spinner', REPLYING_INDICATOR_STYLES, () => 0)).toBe('dots');
    expect(pickNextReplyingIndicator('cursor', REPLYING_INDICATOR_STYLES, () => 1)).toBe('spinner');
  });
});

describe('ReplyingIndicator', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders the agent name prefix before the status text', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { getByTestId } = render(<ReplyingIndicator agentName="AW Clarification" />);
    expect(getByTestId('clarification-replying-indicator').textContent)
      .toContain(`AW Clarification ${CLARIFICATION_REPLYING_TEXTS[0]}`);
  });

  it('renders without an agent name', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { getByTestId } = render(<ReplyingIndicator />);
    expect(getByTestId('clarification-replying-indicator').textContent)
      .toContain(CLARIFICATION_REPLYING_TEXTS[0]);
  });

  it('rotates style and text every interval without repeating consecutively', () => {
    vi.useFakeTimers();
    // Each rotation tick consumes Math.random twice, for style then text;
    // this sequence lands the copy on index 0 -> 4 -> 3 -> 0 -> 4 -> 2 -> 4, covering 4 distinct texts without consecutive repeats.
    vi.spyOn(Math, 'random')
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0).mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0).mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0).mockReturnValueOnce(0.1)
      .mockReturnValueOnce(0).mockReturnValueOnce(0.5)
      .mockReturnValueOnce(0).mockReturnValueOnce(0.3)
      .mockReturnValueOnce(0).mockReturnValueOnce(0.5)
      .mockReturnValue(0);
    const { getByTestId } = render(<ReplyingIndicator agentName="AW Clarification" />);

    const initial = getByTestId('clarification-replying-indicator').textContent ?? '';
    expect(initial).toContain(CLARIFICATION_REPLYING_TEXTS[0]);

    const seen = new Set<string>([CLARIFICATION_REPLYING_TEXTS[0]]);
    let previous = CLARIFICATION_REPLYING_TEXTS[0];
    for (let i = 0; i < 6; i += 1) {
      act(() => {
        vi.advanceTimersByTime(REPLYING_INDICATOR_ROTATE_INTERVAL_MS);
      });
      const text = getByTestId('clarification-replying-indicator').textContent ?? '';
      const current = CLARIFICATION_REPLYING_TEXTS.find((t) => text.includes(t));
      expect(current).toBeDefined();
      // No consecutive repeats
      expect(current).not.toBe(previous);
      previous = current!;
      seen.add(current!);
    }
    // Multiple rotations covered multiple texts
    expect(seen.size).toBeGreaterThan(2);
  });

  it('keeps the prototype dots while the rotated style value changes', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { getByTestId } = render(<ReplyingIndicator agentName="AW Clarification" />);
    const row = getByTestId('clarification-replying-indicator');
    expect(row).toHaveClass('aw-cl-replying');
    expect(row).toHaveAttribute('data-indicator-style', 'dots');

    // pick is always 0: one rotation pushes the style from dots to spinner, so this is deterministic.
    act(() => {
      vi.advanceTimersByTime(REPLYING_INDICATOR_ROTATE_INTERVAL_MS);
    });

    // The style value still rotates, but visually it stays the prototype's three dots
    expect(row).toHaveAttribute('data-indicator-style', 'spinner');
    const dots = row.querySelector('.dots[aria-hidden]');
    expect(dots).not.toBeNull();
    expect(dots!.children).toHaveLength(3);
  });
});


it('switches the current replying state immediately while preserving an HTML-like agent name', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const name = '<b>My agent</b>';
  const view = render(<ReplyingIndicator agentName={name} />);
  const row = view.getByTestId('clarification-replying-indicator');
  const before = row.textContent;
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(row).toHaveTextContent(`${name} Thinking…`);
  expect(row.querySelector('b')).toBeNull();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(row.textContent).toBe(before);
  vi.restoreAllMocks();
});
