/**
 * Pure state machine for the brief bottom-right reminders. All timestamps are injected via events,
 * so timing rules can be asserted with a virtual clock and do not depend on whether the browser
 * throttles background timers.
 */

export const REMINDER_TTL_MS = 60_000;
export const REMINDER_MAX_ITEMS = 100;

export interface ReminderItem {
  notificationId: number;
  expiresAt: number;
}

export interface ReminderQueueState {
  /** Newest first. */
  items: ReminderItem[];
  expanded: boolean;
  /** Time of the last user interaction while expanded; null while collapsed. */
  lastInteractionAt: number | null;
}

export type ReminderQueueEvent =
  | { type: 'received'; notificationId: number; now: number }
  | { type: 'expand'; now: number }
  | { type: 'interact'; now: number }
  | { type: 'collapse'; now: number }
  | { type: 'dismiss'; notificationId: number; now: number }
  | { type: 'dismissAll' }
  | { type: 'tick'; now: number }
  | { type: 'clear' };

export function createReminderQueueState(): ReminderQueueState {
  return { items: [], expanded: false, lastInteractionAt: null };
}

function withFreshExpiry(state: ReminderQueueState, now: number): ReminderQueueState {
  return {
    items: state.items.map((item) => ({ ...item, expiresAt: now + REMINDER_TTL_MS })),
    expanded: false,
    lastInteractionAt: null,
  };
}

export function reduceReminderQueue(
  state: ReminderQueueState,
  event: ReminderQueueEvent,
): ReminderQueueState {
  switch (event.type) {
    case 'received': {
      // Replays of the same ID (reconnect, StrictMode) are enqueued only once.
      if (state.items.some((item) => item.notificationId === event.notificationId)) {
        return state;
      }
      const items = [
        { notificationId: event.notificationId, expiresAt: event.now + REMINDER_TTL_MS },
        ...state.items,
      ].slice(0, REMINDER_MAX_ITEMS);
      return { ...state, items };
    }
    case 'expand':
      if (!state.items.length) return state;
      return { ...state, expanded: true, lastInteractionAt: event.now };
    case 'interact':
      if (!state.expanded) return state;
      return { ...state, lastInteractionAt: event.now };
    case 'collapse':
      if (!state.items.length) {
        return { ...state, expanded: false, lastInteractionAt: null };
      }
      return withFreshExpiry(state, event.now);
    case 'dismiss': {
      const items = state.items.filter((item) => item.notificationId !== event.notificationId);
      if (items.length === state.items.length) return state;
      if (!items.length) return createReminderQueueState();
      if (state.expanded && items.length < 2) {
        return withFreshExpiry({ ...state, items }, event.now);
      }
      return { ...state, items };
    }
    case 'dismissAll':
    case 'clear':
      return createReminderQueueState();
    case 'tick': {
      if (!state.items.length) return state;
      if (state.expanded) {
        // Removal is paused while expanded; collapse only after 60 seconds of inactivity, renewing all expiries on collapse.
        if (state.lastInteractionAt == null) return state;
        if (event.now - state.lastInteractionAt < REMINDER_TTL_MS) return state;
        return withFreshExpiry(state, event.now);
      }
      const items = state.items.filter((item) => item.expiresAt > event.now);
      if (items.length === state.items.length) return state;
      return { ...state, items };
    }
    default:
      return state;
  }
}

/** Collapsed state uses the earliest expiry; expanded state uses the idle deadline. Used for the countdown display. */
export function reminderRemainingMs(state: ReminderQueueState, now: number): number {
  if (!state.items.length) return 0;
  if (state.expanded) {
    if (state.lastInteractionAt == null) return REMINDER_TTL_MS;
    return Math.max(0, state.lastInteractionAt + REMINDER_TTL_MS - now);
  }
  const earliest = Math.min(...state.items.map((item) => item.expiresAt));
  return Math.max(0, earliest - now);
}
