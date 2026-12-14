import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { COPY_FEEDBACK_MS, CopyMessageButton } from './CopyMessageButton';
import { copyTextToClipboard } from '@/shared/lib/clipboard';

// Follow the repo's existing pattern (shared/ui/CopyContentMenu.test.tsx): mock the library function
// instead of stubbing navigator.clipboard — the fallback branch is already covered by shared/lib/clipboard.test.ts.
vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn(),
}));

const copyMock = vi.mocked(copyTextToClipboard);

describe('CopyMessageButton', () => {
  beforeEach(() => {
    copyMock.mockReset();
    copyMock.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('copies the given text verbatim, including markdown fences and newlines', async () => {
    const text = 'The plan is as follows:\n\n```ts\nconst a = 1;\n```\n';
    render(<CopyMessageButton text={text} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));

    expect(copyMock).toHaveBeenCalledWith(text);
  });

  it('switches to a copied state and reverts after 1.5s', async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { container } = render(<CopyMessageButton text="Content" />);

    expect(screen.queryAllByRole('img')).toHaveLength(0);
    // Pin down the icon itself too, not just the accessible name: ✓ is the only success feedback (deliberately no
    // message toast), and hardcoding the icon to <CopyOutlined /> would still leave the whole suite green.
    expect(container.querySelector('[data-glyph="copy"]')).not.toBeNull();
    expect(container.querySelector('[data-glyph="check"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Copy' }));
    // findBy* hangs under fake clocks (testing-library only auto-advances timers when a jest global exists),
    // so explicitly flush the microtask queue once to land the awaited clipboard Promise.
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(container.querySelector('[data-glyph="check"]')).not.toBeNull();
    expect(container.querySelector('[data-glyph="copy"]')).toBeNull();

    // Pin the 1.5s boundary: no revert before it, revert exactly at it
    act(() => { vi.advanceTimersByTime(1499); });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(container.querySelector('[data-glyph="check"]')).not.toBeNull();

    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(container.querySelector('[data-glyph="copy"]')).not.toBeNull();
    expect(container.querySelector('[data-glyph="check"]')).toBeNull();
  });

  it('resets the 1.5s window on re-click instead of letting the first timer cut ✓ short', async () => {
    vi.useFakeTimers();
    // fireEvent instead of userEvent: the latter hovers first, dragging in antd Tooltip's internal timers.
    // Same as above: findBy* hangs under fake clocks, so use act to flush microtasks + synchronous getBy*.
    render(<CopyMessageButton text="Content" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    // 1000ms since the first click; the first timer has 500ms left
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.click(screen.getByRole('button', { name: 'Copied' }));
    await act(async () => {});
    expect(copyMock).toHaveBeenCalledTimes(2);

    // 2000ms since the first click (> 1500ms): if the second click had not cleared the old timer,
    // the old timer would retract the ✓ early at 1500ms and this would fail.
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

    // Revert only after a full 1.5s from the second click
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('reports failure and stays in the idle state when the clipboard write fails', async () => {
    copyMock.mockResolvedValue(false);
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => ({}) as never);
    render(<CopyMessageButton text="Content" />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));

    expect(errorSpy).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    errorSpy.mockRestore();
  });

  it('does not report success through antd message (the check icon is the feedback)', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => ({}) as never);
    render(<CopyMessageButton text="Content" />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy' }));

    // First pin down positively that "the copy really happened": asserting only that no success toast appeared
    // would leave this case falsely green if the click became a no-op (e.g. onClick removed).
    expect(copyMock).toHaveBeenCalledWith('Content');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(successSpy).not.toHaveBeenCalled();
    successSpy.mockRestore();
  });

  it('uses a custom idle label when provided', () => {
    render(<CopyMessageButton text="Content" label="Copy this message" />);

    expect(screen.getByRole('button', { name: 'Copy this message' })).toBeInTheDocument();
  });

  it('clears its timer on unmount so it never sets state afterwards', async () => {
    vi.useFakeTimers();
    // Use fireEvent instead of userEvent: the latter hovers first, dragging in antd Tooltip's internal timers.
    // Even so, antd Button's Wave effect still schedules its own timer on click, so we cannot assert
    // "no timers remain after unmount"; we can only recognize our own one by COPY_FEEDBACK_MS.
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const view = render(<CopyMessageButton text="Content" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await act(async () => {});
    // First prove the feedback timer was really scheduled, otherwise the "cleared" assertion below is vacuous
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    const feedbackTimerIndex = setSpy.mock.calls.findIndex(
      (args) => args[1] === COPY_FEEDBACK_MS,
    );
    expect(feedbackTimerIndex).toBeGreaterThanOrEqual(0);
    const feedbackTimerId = setSpy.mock.results[feedbackTimerIndex].value;

    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    view.unmount();

    // Unmount must clear it; otherwise it would setState on an unmounted component after 1.5s
    // (React 18 no longer warns about this, so a console.error assertion cannot catch it)
    expect(clearSpy).toHaveBeenCalledWith(feedbackTimerId);
    clearSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('schedules no timer at all when unmounted while the clipboard write is still pending', async () => {
    vi.useFakeTimers();
    // Unmount happens during the await: the cleanup function has already run, so the 1.5s timer scheduled
    // afterwards can never be cleared, and the previous case's clearTimeout assertion cannot catch it. The reachable
    // path is a post-termination ghost bubble (synthetic id: -1) being replaced by a persisted turn.
    let settleCopy: (ok: boolean) => void = () => {};
    copyMock.mockReturnValue(new Promise<boolean>((resolve) => { settleCopy = resolve; }));
    const setSpy = vi.spyOn(globalThis, 'setTimeout');
    const view = render(<CopyMessageButton text="Content" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    // First prove the click really reached the clipboard and just has not landed yet, otherwise the assertions below are vacuous
    expect(copyMock).toHaveBeenCalledWith('Content');
    const hasFeedbackTimer = () =>
      setSpy.mock.calls.some((args) => args[1] === COPY_FEEDBACK_MS);
    expect(hasFeedbackTimer()).toBe(false);

    view.unmount();
    settleCopy(true);
    await act(async () => {});

    expect(hasFeedbackTimer()).toBe(false);
    // Even if one really leaked, burn it here so it does not pollute later cases
    act(() => { vi.advanceTimersByTime(COPY_FEEDBACK_MS * 2); });
    setSpy.mockRestore();
  });
});
