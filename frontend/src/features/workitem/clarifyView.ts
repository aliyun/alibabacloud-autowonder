/**
 * URL encoding/decoding of the requirement clarification view state.
 *
 * The clarification view (progress/clarify, fullscreen, current agent, current conversation) previously
 * lived only in React in-memory state and was lost on every browser refresh, bouncing the user back to
 * the work item progress context. Putting these values into the query parameters of `/workitems/:id`
 * lets both refreshes and shared links land on the same screen.
 *
 * These are pure functions that never touch the router, so malformed parameters (negative, non-numeric,
 * out of range) can be kept outside the components.
 */

export type ClarifyPanelMode = 'progress' | 'clarify';

/** Agent and conversation are context internal to the clarification panel; they are delivered as a pair on restore. */
export interface ClarifyContext {
  agentId: number | null;
  conversationId: number | null;
}

export interface ClarifyView extends ClarifyContext {
  mode: ClarifyPanelMode;
  fullscreen: boolean;
}

export const CLARIFY_PANEL_PARAM = 'panel';
export const CLARIFY_PANEL_VALUE = 'clarify';
export const CLARIFY_FULLSCREEN_PARAM = 'fullscreen';
export const CLARIFY_FULLSCREEN_VALUE = '1';
export const CLARIFY_AGENT_PARAM = 'agent';
export const CLARIFY_CONVERSATION_PARAM = 'conversation';

const PROGRESS_VIEW: ClarifyView = {
  mode: 'progress',
  fullscreen: false,
  agentId: null,
  conversationId: null,
};

function readPositiveInt(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function readClarifyView(search: URLSearchParams): ClarifyView {
  // Outside clarify mode, fullscreen/agent/conversation are meaningless, so zero them out directly:
  // hand-edited URLs or leftover parameters from old links must not put the page into a self-contradictory state.
  if (search.get(CLARIFY_PANEL_PARAM) !== CLARIFY_PANEL_VALUE) {
    return { ...PROGRESS_VIEW };
  }
  return {
    mode: 'clarify',
    fullscreen: search.get(CLARIFY_FULLSCREEN_PARAM) === CLARIFY_FULLSCREEN_VALUE,
    agentId: readPositiveInt(search.get(CLARIFY_AGENT_PARAM)),
    conversationId: readPositiveInt(search.get(CLARIFY_CONVERSATION_PARAM)),
  };
}

/** URLSearchParams.toString() is sensitive to key order (delete then set moves the key to the end);
 *  deduping with it would treat semantically equivalent writes that merely reordered keys as changes,
 *  triggering one extra replace navigation. Comparing the four clarification-view fields one by one
 *  before writing back is the semantic dedup. */
export function isSameClarifyView(left: ClarifyView, right: ClarifyView): boolean {
  return (
    left.mode === right.mode
    && left.fullscreen === right.fullscreen
    && left.agentId === right.agentId
    && left.conversationId === right.conversationId
  );
}

export function writeClarifyView(
  search: URLSearchParams,
  patch: Partial<ClarifyView>,
): URLSearchParams {
  const next = new URLSearchParams(search);
  const current = readClarifyView(next);
  const merged: ClarifyView = {
    mode: patch.mode ?? current.mode,
    fullscreen: patch.fullscreen ?? current.fullscreen,
    agentId: patch.agentId !== undefined ? patch.agentId : current.agentId,
    conversationId: patch.conversationId !== undefined
      ? patch.conversationId
      : current.conversationId,
  };
  // Returning to progress means there is no "clarification view" to speak of: clear fullscreen and the
  // conversation context together, otherwise the next entry into clarification would be hijacked by the
  // previous round's stale parameters.
  if (merged.mode === 'progress') {
    merged.fullscreen = false;
    merged.agentId = null;
    merged.conversationId = null;
  }

  setOrDelete(next, CLARIFY_PANEL_PARAM, merged.mode === 'clarify' ? CLARIFY_PANEL_VALUE : null);
  setOrDelete(next, CLARIFY_FULLSCREEN_PARAM, merged.fullscreen ? CLARIFY_FULLSCREEN_VALUE : null);
  setOrDelete(next, CLARIFY_AGENT_PARAM, merged.agentId == null ? null : String(merged.agentId));
  setOrDelete(
    next,
    CLARIFY_CONVERSATION_PARAM,
    merged.conversationId == null ? null : String(merged.conversationId),
  );
  return next;
}

function setOrDelete(params: URLSearchParams, key: string, value: string | null): void {
  if (value == null) {
    params.delete(key);
    return;
  }
  params.set(key, value);
}
