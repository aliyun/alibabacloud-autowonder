import { afterEach, describe, it, expect, vi } from 'vitest';
import { isClarifyReminderSuppressed, suppressClarifyReminder } from './clarifyReminderPreference';

/** Keep in sync with the key inside clarifyReminderPreference.ts; follow WorkitemListPage.test.tsx's practice of
 *  writing the literal directly, to avoid exporting the storage key as public API just for tests. */
const KEY = 'autowonder.workitems.clarifyReminder';

describe('clarifyReminderPreference', () => {
  afterEach(() => {
    window.localStorage.removeItem(KEY);
    vi.restoreAllMocks();
  });

  it('is not suppressed before the user ever opts out', () => {
    expect(isClarifyReminderSuppressed()).toBe(false);
  });

  it('is suppressed after suppressClarifyReminder', () => {
    suppressClarifyReminder();

    expect(isClarifyReminderSuppressed()).toBe(true);
    expect(window.localStorage.getItem(KEY)).toBe('suppressed');
  });

  it('falls back to reminding when the stored value is not a known option', () => {
    window.localStorage.setItem(KEY, 'bogus');

    expect(isClarifyReminderSuppressed()).toBe(false);
  });

  it('treats the explicit remind value as not suppressed', () => {
    window.localStorage.setItem(KEY, 'remind');

    expect(isClarifyReminderSuppressed()).toBe(false);
  });

  it('degrades to reminding when reading throws, instead of breaking the detail page', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(isClarifyReminderSuppressed()).toBe(false);
  });

  it('swallows write failures silently', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(() => suppressClarifyReminder()).not.toThrow();
  });
});
