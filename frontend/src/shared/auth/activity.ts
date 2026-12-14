/**
 * User-activity detection: a renewal counts as "foreground use" only when the page is
 * visible and there was recent real interaction. Periodic polling and auto-refresh on
 * hidden tabs or idle pages are always treated as background and do not extend the session.
 */
export const USER_ACTIVITY_WINDOW_MS = 5 * 60_000;

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

let lastActivityAt: number | null = null;
let trackingInstalled = false;

/** Records one user interaction (also lets tests set the activity time explicitly). */
export function markUserActivity(now: number = Date.now()): void {
  lastActivityAt = now;
}

export function hasRecentUserActivity(now: number = Date.now()): boolean {
  return lastActivityAt !== null && now - lastActivityAt <= USER_ACTIVITY_WINDOW_MS;
}

/** Foreground = page visible with recent user interaction; default (hidden/idle) is background. */
export function isUserActive(now: number = Date.now()): boolean {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
  return hasRecentUserActivity(now);
}

export function installUserActivityTracking(): void {
  if (trackingInstalled || typeof window === 'undefined') return;
  trackingInstalled = true;
  const onActivity = () => markUserActivity();
  for (const event of ACTIVITY_EVENTS) {
    window.addEventListener(event, onActivity, { capture: true, passive: true });
  }
}
