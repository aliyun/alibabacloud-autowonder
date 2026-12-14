import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventWindowBoundary, registerEventWindow } from './eventContentWindows';
import type { EventContentWindow } from './types';

/** jsdom has no layout or scrolling: drive IntersectionObserver and document scroll manually. */
function mockWindowObserver() {
  const callbacks: IntersectionObserverCallback[] = [];
  const original = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    constructor(callback: IntersectionObserverCallback) { callbacks.push(callback); }
    observe() {} disconnect() {}
  } as unknown as typeof IntersectionObserver;
  return {
    intersect: () => { for (const callback of callbacks) callback(
      [{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); },
    restore: () => { globalThis.IntersectionObserver = original; },
  };
}

const root = () => document.documentElement;

function historyWindow(first = 100, last = 200, total = 1000): EventContentWindow {
  return { key: 'history:1:2:earlier', first, last, total };
}

function scrollTo(top: number) {
  root().scrollTop = top;
  fireEvent.scroll(root());
}

describe('EventWindowBoundary reading intent', () => {
  const observers: { restore: () => void }[] = [];
  const unregister: (() => void)[] = [];
  const views: { unmount: () => void }[] = [];
  afterEach(() => {
    for (const view of views) view.unmount();
    for (const remove of unregister) remove();
    for (const observer of observers) observer.restore();
    views.length = 0; unregister.length = 0; observers.length = 0;
    root().scrollTop = 0;
    vi.restoreAllMocks();
  });

  function mount(restore: (first: number) => Promise<void>, contentWindow = historyWindow()) {
    const observer = mockWindowObserver();
    observers.push(observer);
    unregister.push(registerEventWindow(contentWindow.key, restore));
    const view = render(<EventWindowBoundary window={contentWindow} direction="earlier" />);
    views.push(view);
    act(() => { observer.intersect(); });
    return { observer, view };
  }

  it('ignores layout and scroll-anchoring changes without a reading input', async () => {
    const restore = vi.fn(async () => {});
    mount(restore);
    // Window replacement/height changes push scrollTop downward; the old implementation re-navigated on that basis.
    act(() => { scrollTo(300); scrollTo(120); scrollTo(40); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).not.toHaveBeenCalled();
  });

  it('keeps the evicted content window closed to programmatic scroll', async () => {
    const restore = vi.fn(async () => {});
    const observer = mockWindowObserver();
    observers.push(observer);
    unregister.push(registerEventWindow('event:1:2:9', restore));
    views.push(render(<EventWindowBoundary window={{ key: 'event:1:2:9', first: 0, last: 7, total: 40, evicted: true }}
      direction="restore" />));
    // The first content restore while visible stays automatic.
    act(() => { observer.intersect(); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
    // Subsequent layout scrolls must not trigger restore again.
    act(() => { scrollTo(200); scrollTo(400); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('still pages earlier history from a wheel gesture', async () => {
    const restore = vi.fn(async () => {});
    mount(restore);
    act(() => { scrollTo(300); fireEvent.wheel(root(), { deltaY: -100 }); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(92);
  });

  it('still pages earlier history from keyboard scrolling', async () => {
    const restore = vi.fn(async () => {});
    mount(restore);
    act(() => { scrollTo(400); fireEvent.keyDown(root(), { key: 'PageUp' }); scrollTo(300); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('still pages earlier history when the scrollbar is dragged', async () => {
    Object.defineProperty(root(), 'clientWidth', { configurable: true, value: 300 });
    const restore = vi.fn(async () => {});
    mount(restore);
    // A mouse-down in the content area (not on the scrollbar) is not reading intent; only dragging the scrollbar counts.
    act(() => { scrollTo(400); fireEvent.mouseDown(root(), { clientX: 100 }); scrollTo(260); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).not.toHaveBeenCalled();
    act(() => { fireEvent.mouseDown(root(), { clientX: 380 }); scrollTo(120); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('keeps paging during a scrollbar drag that outlives the input window', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    Object.defineProperty(root(), 'clientWidth', { configurable: true, value: 300 });
    const restore = vi.fn(async () => {});
    mount(restore);
    act(() => { scrollTo(400); fireEvent.mouseDown(root(), { clientX: 380 }); });
    // After the drag outlives the reading-intent window, mousemove renewals still let continued dragging page through history.
    now += 1_000;
    act(() => { fireEvent.mouseMove(root(), { buttons: 1 }); scrollTo(300); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
    // When the button is already released, mousemove produces no new reading intent.
    now += 1_000;
    act(() => { fireEvent.mouseMove(root(), { buttons: 0 }); scrollTo(200); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('still pages earlier history from a touch drag', async () => {
    const restore = vi.fn(async () => {});
    mount(restore);
    act(() => { scrollTo(400); fireEvent.touchStart(root()); scrollTo(150); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('navigates once per gesture and ignores the scroll churn its own batch causes', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let release: (() => void) | undefined;
    const restore = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    mount(restore);
    act(() => { scrollTo(400); fireEvent.wheel(root(), { deltaY: -100 }); });
    expect(restore).toHaveBeenCalledTimes(1);
    // Window content is replaced while a batch is in flight: the old implementation would re-arm again and cross-rewrite.
    act(() => { scrollTo(360); fireEvent.wheel(root(), { deltaY: -100 }); });
    await act(async () => { release?.(); await Promise.resolve(); await Promise.resolve(); });
    // After the batch ends, layout/anchoring scrolls are already beyond this reading gesture's intent window.
    now += 10_000;
    act(() => { scrollTo(700); scrollTo(250); scrollTo(150); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('does not re-arm on remount caused by a window boundary change', async () => {
    const restore = vi.fn(async () => {});
    const { observer, view } = mount(restore);
    act(() => { scrollTo(400); });
    // The window boundary remounts as the cursor changes: the new listener must not treat layout scroll as a reading action.
    view.rerender(<EventWindowBoundary window={historyWindow(92, 200)} direction="earlier" />);
    act(() => { observer.intersect(); scrollTo(300); scrollTo(120); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).not.toHaveBeenCalled();
    // After remounting, the real reading entry still works.
    act(() => { fireEvent.wheel(root(), { deltaY: -100 }); });
    await act(async () => { await Promise.resolve(); });
    expect(restore).toHaveBeenCalledTimes(1);
  });
});
