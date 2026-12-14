/**
 * Browser memory of the work item list view (kanban/table) preference.
 *
 * Same as the ownership filter preference (scope): written to localStorage immediately on toggle;
 * falls back to the default kanban view when there is no record, the record is invalid, or storage is unavailable.
 * The preference only applies within the current browser and site; it never enters routing or server-side state.
 */

export type WorkitemViewMode = 'kanban' | 'table';

const VIEW_STORAGE_KEY = 'autowonder.workitems.view';
const DEFAULT_VIEW: WorkitemViewMode = 'kanban';

export function readWorkitemViewPreference(): WorkitemViewMode {
  try {
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    if (stored === 'kanban' || stored === 'table') {
      return stored;
    }
  } catch {
    // Silently fall back to the default view when localStorage is unavailable (private mode/disabled)
  }
  return DEFAULT_VIEW;
}

export function writeWorkitemViewPreference(mode: WorkitemViewMode): void {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, mode);
  } catch {
    // When storage is unavailable the toggle itself still works; only the memory is dropped
  }
}
