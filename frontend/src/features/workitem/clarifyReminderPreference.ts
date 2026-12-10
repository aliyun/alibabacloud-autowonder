/**
 * Noise-reduction switch for the requirement clarification prompt before "Start delivery" (work item 54819).
 *
 * Scoped per user, not per work item: once "Remember my choice and do not remind me again" is checked, the prompt no longer pops up for any work item.
 * Stored in localStorage rather than the backend: this is a per-browser noise-reduction preference, following the same
 * approach as existing UI preferences in the repo (sidebar collapse, list scope, clarification squad/agent prefill).
 */
import { readViewPreference, writeViewPreference } from '@/shared/lib/viewPreference';

const CLARIFY_REMINDER_STORAGE_KEY = 'autowonder.workitems.clarifyReminder';
const CLARIFY_REMINDER_OPTIONS = ['remind', 'suppressed'] as const;
const REMIND = CLARIFY_REMINDER_OPTIONS[0];
const SUPPRESSED = CLARIFY_REMINDER_OPTIONS[1];

export function isClarifyReminderSuppressed(): boolean {
  return readViewPreference(
    CLARIFY_REMINDER_STORAGE_KEY,
    CLARIFY_REMINDER_OPTIONS,
    REMIND,
  ) === SUPPRESSED;
}

export function suppressClarifyReminder(): void {
  writeViewPreference(CLARIFY_REMINDER_STORAGE_KEY, SUPPRESSED);
}
