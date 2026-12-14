import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'antd';
import type { EventContentWindow } from './types';

export const EVENT_WINDOW_SEGMENTS = 8;
/** Only same-direction scrolling within this interval after real reading input counts as reading intent. */
const READ_INTENT_MS = 400;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Spacebar']);
const restorers = new Map<string, (first: number) => Promise<void>>();

export function registerEventWindow(key: string, restore: (first: number) => Promise<void>) {
  restorers.set(key, restore);
  return () => { if (restorers.get(key) === restore) restorers.delete(key); };
}

export function EventWindowLatest({ window }: { window: EventContentWindow }) {
  const { t } = useTranslation('workitem');
  return <Button size="small" onClick={() => { void restorers.get(window.key)?.(0); }}>
    {t('clarification.latestEvents')}
  </Button>;
}

export function EventWindowBoundary({ window, direction }: {
  window: EventContentWindow; direction: 'earlier' | 'later' | 'restore';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cursor = direction === 'earlier' ? Math.max(0, window.first - EVENT_WINDOW_SEGMENTS)
    : direction === 'later' ? window.last + 1 : window.first;
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    let intersecting = false;
    let armed = direction === 'restore';
    let intentUntil = 0;
    const markIntent = () => { intentUntil = Date.now() + READ_INTENT_MS; };
    const restore = () => {
      if (!active || !intersecting || !armed) return;
      active = false; armed = false; intentUntil = 0;
      const pending = restorers.get(window.key)?.(cursor);
      void Promise.resolve(pending).finally(() => {
        // One reading gesture navigates only once: layout scrolling caused by the batch itself must not re-arm.
        armed = false; active = true;
      });
    };
    let scroller: HTMLElement | null = node.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const target = scroller ?? document.documentElement;
    let lastTop = target.scrollTop;
    const scroll = () => {
      const next = target.scrollTop;
      const moved = direction === 'earlier' ? next < lastTop : next > lastTop;
      lastTop = next;
      // Window replacement, content height changes and browser scroll anchoring also produce scroll events;
      // only same-direction scrolling immediately following real input (wheel, keyboard, scrollbar drag, touch)
      // represents reading intent.
      if (!moved || Date.now() > intentUntil) return;
      armed = true; restore();
    };
    const wheel = (event: WheelEvent) => {
      if (direction === 'earlier' ? event.deltaY < 0 : event.deltaY > 0) { markIntent(); armed = true; }
      restore();
    };
    const keydown = (event: KeyboardEvent) => { if (SCROLL_KEYS.has(event.key)) markIntent(); };
    // Scrollbar dragging only presses down on the scrollbar; mousemove/touchmove keep firing during the drag.
    const press = (event: MouseEvent) => {
      const rect = target.getBoundingClientRect();
      if (event.clientX - rect.left > target.clientWidth) markIntent();
    };
    const drag = (event: MouseEvent) => { if (event.buttons) markIntent(); };
    const touch = () => markIntent();
    const observer = new IntersectionObserver(entries => {
      intersecting = entries.some(entry => entry.isIntersecting); restore();
    }, { rootMargin: '32px' });
    observer.observe(node);
    target.addEventListener('scroll', scroll, { passive: true });
    target.addEventListener('wheel', wheel, { passive: true });
    target.addEventListener('keydown', keydown);
    target.addEventListener('mousedown', press);
    target.addEventListener('mousemove', drag);
    target.addEventListener('touchstart', touch, { passive: true });
    target.addEventListener('touchmove', touch, { passive: true });
    return () => { observer.disconnect(); target.removeEventListener('scroll', scroll);
      target.removeEventListener('wheel', wheel); target.removeEventListener('keydown', keydown);
      target.removeEventListener('mousedown', press); target.removeEventListener('mousemove', drag);
      target.removeEventListener('touchstart', touch); target.removeEventListener('touchmove', touch); };
  }, [cursor, direction, window.key]);
  return <div ref={ref} data-testid={`content-window-${direction}`} style={{ minHeight: 20 }} />;
}
