import { describe, expect, it } from 'vitest';
import {
  CLARIFY_AGENT_PARAM,
  CLARIFY_CONVERSATION_PARAM,
  CLARIFY_FULLSCREEN_PARAM,
  CLARIFY_FULLSCREEN_VALUE,
  CLARIFY_PANEL_PARAM,
  CLARIFY_PANEL_VALUE,
  isSameClarifyView,
  readClarifyView,
  writeClarifyView,
} from './clarifyView';

/** The clarification view lives in the URL so a refresh stays on the same page (work item 53035).
 *  This is a pure encode/decode layer; every restore behavior of the page/panel falls back on it, so each branch is pinned down one by one. */
describe('readClarifyView', () => {
  it('reads the progress view when the panel param is absent', () => {
    expect(readClarifyView(new URLSearchParams(''))).toEqual({
      mode: 'progress',
      fullscreen: false,
      agentId: null,
      conversationId: null,
    });
  });

  it('ignores stray fullscreen/agent params when the panel param is absent', () => {
    // A link with only fullscreen=1 and no panel=clarify (e.g. hand-assembled incorrectly) must not drag the page into clarification
    const view = readClarifyView(
      new URLSearchParams(`${CLARIFY_FULLSCREEN_PARAM}=${CLARIFY_FULLSCREEN_VALUE}&${CLARIFY_AGENT_PARAM}=42`),
    );
    expect(view.mode).toBe('progress');
    expect(view.fullscreen).toBe(false);
    expect(view.agentId).toBeNull();
  });

  it('reads a non-fullscreen clarify view', () => {
    const view = readClarifyView(new URLSearchParams(`${CLARIFY_PANEL_PARAM}=${CLARIFY_PANEL_VALUE}`));
    expect(view).toEqual({
      mode: 'clarify',
      fullscreen: false,
      agentId: null,
      conversationId: null,
    });
  });

  it('reads fullscreen only from the exact flag value', () => {
    expect(readClarifyView(new URLSearchParams('panel=clarify&fullscreen=1')).fullscreen).toBe(true);
    expect(readClarifyView(new URLSearchParams('panel=clarify&fullscreen=0')).fullscreen).toBe(false);
    expect(readClarifyView(new URLSearchParams('panel=clarify&fullscreen=true')).fullscreen).toBe(false);
    expect(readClarifyView(new URLSearchParams('panel=clarify&fullscreen=')).fullscreen).toBe(false);
  });

  it('reads positive integer agent and conversation ids', () => {
    const view = readClarifyView(new URLSearchParams('panel=clarify&agent=7&conversation=101'));
    expect(view.agentId).toBe(7);
    expect(view.conversationId).toBe(101);
  });

  it.each([
    ['empty value', ''],
    ['non-numeric', 'abc'],
    ['negative', '-3'],
    ['decimal', '1.5'],
    ['zero', '0'],
    ['beyond safe integer', '99999999999999999999'],
  ])('treats an invalid id (%s) as absent', (_label, raw) => {
    const view = readClarifyView(new URLSearchParams(`panel=clarify&agent=${raw}&conversation=${raw}`));
    expect(view.agentId).toBeNull();
    expect(view.conversationId).toBeNull();
  });

  it('does not treat an unrelated panel value as clarify', () => {
    expect(readClarifyView(new URLSearchParams('panel=progress')).mode).toBe('progress');
  });
});

describe('writeClarifyView', () => {
  it('adds the panel param when switching into clarify', () => {
    const next = writeClarifyView(new URLSearchParams(''), { mode: 'clarify' });
    expect(next.get(CLARIFY_PANEL_PARAM)).toBe(CLARIFY_PANEL_VALUE);
    expect(next.has(CLARIFY_FULLSCREEN_PARAM)).toBe(false);
  });

  it('keeps the current mode when the patch omits it', () => {
    const current = new URLSearchParams('panel=clarify&fullscreen=1');
    const next = writeClarifyView(current, { agentId: 7 });
    expect(next.get(CLARIFY_PANEL_PARAM)).toBe(CLARIFY_PANEL_VALUE);
    expect(next.get(CLARIFY_FULLSCREEN_PARAM)).toBe(CLARIFY_FULLSCREEN_VALUE);
    expect(next.get(CLARIFY_AGENT_PARAM)).toBe('7');
  });

  it('sets and clears the fullscreen flag', () => {
    const on = writeClarifyView(new URLSearchParams('panel=clarify'), { fullscreen: true });
    expect(on.get(CLARIFY_FULLSCREEN_PARAM)).toBe(CLARIFY_FULLSCREEN_VALUE);

    const off = writeClarifyView(on, { fullscreen: false });
    expect(off.has(CLARIFY_FULLSCREEN_PARAM)).toBe(false);
    // Leaving fullscreen must not close the panel as a side effect
    expect(off.get(CLARIFY_PANEL_PARAM)).toBe(CLARIFY_PANEL_VALUE);
  });

  it('clears fullscreen, agent and conversation when returning to progress', () => {
    const current = new URLSearchParams('panel=clarify&fullscreen=1&agent=7&conversation=101');
    const next = writeClarifyView(current, { mode: 'progress' });
    expect(next.toString()).toBe('');
  });

  it('clears fullscreen even when the patch asks for progress plus fullscreen', () => {
    // fullscreen is meaningless outside clarify mode; keeping it would make the next entry into clarify unexpectedly fullscreen
    const next = writeClarifyView(new URLSearchParams('panel=clarify'), {
      mode: 'progress',
      fullscreen: true,
    });
    expect(next.has(CLARIFY_FULLSCREEN_PARAM)).toBe(false);
    expect(next.has(CLARIFY_PANEL_PARAM)).toBe(false);
  });

  it('distinguishes an omitted id from an explicitly cleared one', () => {
    const current = new URLSearchParams('panel=clarify&agent=7&conversation=101');
    expect(writeClarifyView(current, {}).get(CLARIFY_AGENT_PARAM)).toBe('7');
    expect(writeClarifyView(current, { agentId: null }).has(CLARIFY_AGENT_PARAM)).toBe(false);
    expect(writeClarifyView(current, { agentId: null }).get(CLARIFY_CONVERSATION_PARAM)).toBe('101');
    expect(writeClarifyView(current, { conversationId: null }).has(CLARIFY_CONVERSATION_PARAM)).toBe(false);
  });

  it('preserves unrelated query params', () => {
    // AppLayout's workspaceId deep-link cleanup depends on these params still being present
    const current = new URLSearchParams('workspaceId=10002&tab=timeline');
    const next = writeClarifyView(current, { mode: 'clarify', fullscreen: true });
    expect(next.get('workspaceId')).toBe('10002');
    expect(next.get('tab')).toBe('timeline');

    const back = writeClarifyView(next, { mode: 'progress' });
    expect(back.get('workspaceId')).toBe('10002');
    expect(back.get('tab')).toBe('timeline');
    expect(back.has(CLARIFY_PANEL_PARAM)).toBe(false);
  });

  it('does not mutate the incoming params', () => {
    const current = new URLSearchParams('panel=clarify&agent=7');
    writeClarifyView(current, { mode: 'progress', conversationId: 3 });
    expect(current.toString()).toBe('panel=clarify&agent=7');
  });

  it('keeps a semantically identical view unchanged even when the key order differs', () => {
    // URLSearchParams.toString() is sensitive to key order (delete then set moves the key to the end);
    // the page decides whether to navigate via semantic dedup, so the invariant is on field comparison, not string comparison.
    const reordered = new URLSearchParams('conversation=101&agent=7&fullscreen=1&panel=clarify');
    const canonical = new URLSearchParams('panel=clarify&fullscreen=1&agent=7&conversation=101');
    expect(reordered.toString()).not.toBe(canonical.toString());

    const next = writeClarifyView(reordered, {
      mode: 'clarify',
      fullscreen: true,
      agentId: 7,
      conversationId: 101,
    });
    expect(isSameClarifyView(readClarifyView(next), readClarifyView(canonical))).toBe(true);
  });

  it('round-trips a full clarify view through read and write', () => {
    const written = writeClarifyView(new URLSearchParams(''), {
      mode: 'clarify',
      fullscreen: true,
      agentId: 42,
      conversationId: 101,
    });
    expect(readClarifyView(written)).toEqual({
      mode: 'clarify',
      fullscreen: true,
      agentId: 42,
      conversationId: 101,
    });
  });
});

/** The page relies on this to decide whether to navigate before writing back to the URL (CR feedback NB-2).
 *  Each of the four fields is pinned down: missing any comparison would let the URL drift from the view state. */
describe('isSameClarifyView', () => {
  const base = {
    mode: 'clarify' as const,
    fullscreen: true,
    agentId: 42,
    conversationId: 101,
  };

  it('treats an identical view as unchanged', () => {
    expect(isSameClarifyView(base, { ...base })).toBe(true);
  });

  it('detects a mode change', () => {
    expect(isSameClarifyView(base, { ...base, mode: 'progress' })).toBe(false);
  });

  it('detects a fullscreen change', () => {
    expect(isSameClarifyView(base, { ...base, fullscreen: false })).toBe(false);
  });

  it('detects an agent change, including clearing it', () => {
    expect(isSameClarifyView(base, { ...base, agentId: 7 })).toBe(false);
    expect(isSameClarifyView(base, { ...base, agentId: null })).toBe(false);
  });

  it('detects a conversation change, including clearing it', () => {
    expect(isSameClarifyView(base, { ...base, conversationId: 102 })).toBe(false);
    expect(isSameClarifyView(base, { ...base, conversationId: null })).toBe(false);
  });

  it('treats stray params on a non-clarify URL as the same progress view', () => {
    // The read phase already zeroes stray params in non-clarify state, so writing back need not navigate an extra time for them
    expect(isSameClarifyView(
      readClarifyView(new URLSearchParams('fullscreen=1&agent=42&conversation=101')),
      readClarifyView(new URLSearchParams('')),
    )).toBe(true);
  });
});
