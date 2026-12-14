/**
 * Single entry point for browser (system) notifications. Constructed only when the tab is
 * hidden + permission granted + environment supported + identity still matches, and the
 * cross-tab claim succeeds; any failure simply returns null and must not affect business or in-app alerts.
 */
import { claimBrowserNotification } from './browserNotificationClaim';

export type BrowserNotificationPermission = 'default' | 'granted' | 'denied' | 'unsupported';

export interface NotificationIdentity {
  workspaceId: number | null;
  userId: number | null;
}

export interface BrowserNotificationDeps {
  permission?: () => BrowserNotificationPermission;
  visibility?: () => DocumentVisibilityState;
  claim?: (key: string, now: number) => Promise<boolean>;
  construct?: (title: string, options: NotificationOptions) => Notification;
  resolveIdentity?: () => NotificationIdentity | null;
  now?: () => number;
  focus?: () => void;
}

export interface ShowBrowserNotificationInput {
  key: string;
  title: string;
  body: string;
  workspaceId: number;
  userId: number;
  onClick: () => void;
}

function notificationApi(): typeof Notification | null {
  if (typeof window === 'undefined' || !('Notification' in window)) return null;
  const api = (window as Window & { Notification?: typeof Notification }).Notification;
  return api ?? null;
}

function normalizePermission(value: unknown): BrowserNotificationPermission {
  if (value === 'granted' || value === 'denied') return value;
  return 'default';
}

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  const api = notificationApi();
  if (!api) return 'unsupported';
  return normalizePermission(api.permission);
}

/** Must be triggered by an explicit user click: browsers only accept permission requests inside a gesture. */
export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  const api = notificationApi();
  if (!api) return 'unsupported';
  try {
    const result = await api.requestPermission();
    return normalizePermission(result ?? getBrowserNotificationPermission());
  } catch {
    // Some browsers throw in insecure contexts; fall back to the current real permission without blocking business.
    return getBrowserNotificationPermission();
  }
}

export async function showBrowserNotification(
  input: ShowBrowserNotificationInput,
  deps: BrowserNotificationDeps = {},
): Promise<Notification | null> {
  const permissionOf = deps.permission ?? getBrowserNotificationPermission;
  if (permissionOf() !== 'granted') return null;

  const visibilityOf = deps.visibility
    ?? (() => (typeof document === 'undefined' ? 'visible' : document.visibilityState));
  if (visibilityOf() !== 'hidden') return null;

  if (!input.key || input.workspaceId <= 0 || input.userId <= 0) return null;

  // If the account or workspace was switched while waiting, the alert must not leak onto the new identity.
  if (deps.resolveIdentity) {
    const identity = deps.resolveIdentity();
    if (!identity
      || identity.workspaceId !== input.workspaceId
      || identity.userId !== input.userId) {
      return null;
    }
  }

  const claim = deps.claim ?? ((key: string, now: number) => claimBrowserNotification(key, now));
  let claimed = false;
  try {
    claimed = await claim(input.key, (deps.now ?? Date.now)());
  } catch {
    return null;
  }
  if (!claimed) return null;

  try {
    const construct = deps.construct
      ?? ((title: string, options: NotificationOptions) => new Notification(title, options));
    const notification = construct(input.title, { body: input.body });
    notification.onclick = () => {
      try {
        (deps.focus ?? (() => window.focus()))();
      } catch {
        /* Continue navigation even if focusing fails */
      }
      input.onClick();
    };
    return notification;
  } catch {
    // Silently skip when constructing the notification throws (permission revoked, platform restrictions); in-app alerts keep working.
    return null;
  }
}
