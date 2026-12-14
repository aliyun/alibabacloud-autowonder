import { describe, it, expect } from 'vitest';
import { buildTimeline } from './timeline';
import type { StreamedEvent } from './hooks';

const ev = (eventSeq: number, eventType: string, payload: unknown): StreamedEvent =>
  ({ turnId: 1, eventSeq, eventType, payload } as StreamedEvent);

describe('buildTimeline', () => {
  // F1: events may arrive out of order (chunk reassembly, reconnect catch-up); the timeline must sort by eventSeq.
  it('orders nodes by eventSeq regardless of arrival order', () => {
    const nodes = buildTimeline([
      ev(3, 'text', { content: 'c' }),
      ev(1, 'text', { content: 'a' }),
      ev(2, 'thinking', { content: 'b' }),
    ]);
    expect(nodes.map((n) => n.kind)).toEqual(['text', 'thinking', 'text']);
    expect(nodes[0].text).toBe('a');
    expect(nodes[2].text).toBe('c');
  });

  it('is a pure function: does not mutate the input array order', () => {
    const events = [ev(2, 'text', { content: 'b' }), ev(1, 'text', { content: 'a' })];
    buildTimeline(events);
    expect(events.map((e) => e.eventSeq)).toEqual([2, 1]);
  });

  // F2: chunks are token-level; without merging there would be hundreds or thousands of nodes.
  it('merges adjacent same-kind text chunks into one node', () => {
    const nodes = buildTimeline([
      ev(1, 'text', { content: 'Hello' }),
      ev(2, 'text', { content: ' world' }),
      ev(3, 'text', { content: '!' }),
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].text).toBe('Hello world!');
    expect(nodes[0].eventSeq).toBe(1);
  });

  it('drops empty text chunks instead of emitting blank nodes', () => {
    const nodes = buildTimeline([ev(1, 'text', { content: '' }), ev(2, 'text', null)]);
    expect(nodes).toHaveLength(0);
  });

  // F3: this is the core of the refactor — thinking and actions must interleave in real chronological order,
  // not "one blob of thinking + a pile of tools".
  it('interleaves thinking and tool nodes in real order', () => {
    const nodes = buildTimeline([
      ev(1, 'thinking', { content: 'let me look' }),
      ev(2, 'tool_use', { tool: 'Read', callId: 'c1' }),
      ev(3, 'thinking', { content: 'now I know' }),
      ev(4, 'tool_use', { tool: 'Bash', callId: 'c2' }),
    ]);
    expect(nodes.map((n) => n.kind)).toEqual(['thinking', 'tool', 'thinking', 'tool']);
  });

  // F4: tool_use and tool_result are two phases of the same call; they must merge
  // into one node with in-place status updates, otherwise the UI would show two records.
  it('merges tool_use and tool_result by callId', () => {
    const nodes = buildTimeline([
      ev(1, 'tool_use', { tool: 'Bash', callId: 'c1', input: { command: 'ls' } }),
      ev(2, 'tool_result', { tool: 'Bash', callId: 'c1', status: 'completed', output: 'ok' }),
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].kind).toBe('tool');
    expect(nodes[0].tool?.status).toBe('completed');
    expect(nodes[0].tool?.output).toBe('ok');
    expect(nodes[0].tool?.input).toContain('"command"');
  });

  it('marks a tool node as running until its result arrives', () => {
    const nodes = buildTimeline([ev(1, 'tool_use', { tool: 'Bash', callId: 'c1' })]);
    expect(nodes[0].tool?.status).toBe('running');
    expect(nodes[0].tool?.input).toBeUndefined();
  });

  // On reconnect the start frame may have already scrolled out of the window; a node must still be created when only the result frame arrives.
  it('creates a tool node from a result that has no preceding tool_use', () => {
    const nodes = buildTimeline([
      ev(9, 'tool_result', { tool: 'Edit', callId: 'lost', output: 'done' }),
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].kind).toBe('tool');
    expect(nodes[0].tool?.tool).toBe('Edit');
    expect(nodes[0].tool?.status).toBe('completed');
  });

  it('falls back to a per-event key when callId is missing', () => {
    const nodes = buildTimeline([
      ev(1, 'tool_use', { tool: 'A' }),
      ev(2, 'tool_use', { tool: 'B' }),
    ]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0].tool?.tool).toBe('A');
  });

  it('applies acp tool metadata on both use and result frames', () => {
    const nodes = buildTimeline([
      ev(1, 'tool_use', {
        tool: 'Edit',
        callId: 'c1',
        data: { kind: 'edit', title: 'Rewrite README', locations: [{ path: 'README.md', line: 3 }] },
      }),
      ev(2, 'tool_use', { tool: 'Edit', callId: 'c1', data: { title: 'Rewrite README.md' } }),
      ev(3, 'tool_result', {
        callId: 'c1',
        status: 'completed',
        data: {
          diffs: [{ path: 'README.md', oldText: 'a', newText: 'b' }],
          terminalOutput: '$ npm test',
        },
      }),
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].tool?.toolKind).toBe('edit');
    expect(nodes[0].tool?.title).toBe('Rewrite README.md');
    expect(nodes[0].tool?.locations?.[0].path).toBe('README.md');
    expect(nodes[0].tool?.diffs?.[0].newText).toBe('b');
    expect(nodes[0].tool?.terminalOutput).toBe('$ npm test');
  });

  // F7: plan has full-replacement semantics; keep only the latest snapshot.
  it('keeps only the latest plan snapshot', () => {
    const nodes = buildTimeline([
      ev(1, 'acp_plan', { data: { entries: [{ content: 'a', priority: 'medium', status: 'pending' }] } }),
      ev(2, 'acp_plan', { data: { entries: [{ content: 'a', priority: 'medium', status: 'completed' }] } }),
    ]);
    const plans = nodes.filter((n) => n.kind === 'plan');
    expect(plans).toHaveLength(1);
    expect(plans[0].plan?.entries[0].status).toBe('completed');
  });

  // The snapshot node updates in place on the timeline; a refresh must not make it jump to the end.
  it('updates the snapshot node in place', () => {
    const nodes = buildTimeline([
      ev(1, 'acp_plan', { data: { entries: [] } }),
      ev(2, 'text', { content: 'hi' }),
      ev(3, 'acp_plan', { data: { entries: [{ content: 'b', priority: 'high', status: 'pending' }] } }),
    ]);
    expect(nodes.map((n) => n.kind)).toEqual(['plan', 'text']);
    expect(nodes[0].plan?.entries).toHaveLength(1);
  });

  it('keeps only the latest available-commands snapshot', () => {
    const nodes = buildTimeline([
      ev(1, 'acp_commands', { data: { availableCommands: [{ name: 'quest' }] } }),
      ev(2, 'acp_commands', {
        data: { availableCommands: [{ name: 'quest', description: 'd', input: { hint: 'h' } }, { name: 'spec' }] },
      }),
    ]);
    const commands = nodes.filter((n) => n.kind === 'commands');
    expect(commands).toHaveLength(1);
    expect(commands[0].commands?.availableCommands.map((c) => c.name)).toEqual(['quest', 'spec']);
  });

  it('tolerates snapshot frames without data', () => {
    const nodes = buildTimeline([ev(1, 'acp_plan', {}), ev(2, 'acp_commands', {})]);
    expect(nodes[0].plan?.entries).toEqual([]);
    expect(nodes[1].commands?.availableCommands).toEqual([]);
  });

  // F15: a card's open and resolved frames merge into one node by requestId.
  it('merges elicitation open and resolved by requestId', () => {
    const nodes = buildTimeline([
      ev(1, 'acp_elicitation', { data: { requestId: 'r1', mode: 'form', message: 'pick', requestedSchema: {} } }),
      ev(2, 'acp_elicitation_resolved', { data: { requestId: 'r1', action: 'accept', content: { q0: 'A' } } }),
    ]);
    const cards = nodes.filter((n) => n.kind === 'elicitation');
    expect(cards).toHaveLength(1);
    expect(cards[0].elicitation?.action).toBe('accept');
    expect(cards[0].elicitation?.resolved).toBe(true);
    expect(cards[0].elicitation?.content).toEqual({ q0: 'A' });
    expect(cards[0].elicitation?.message).toBe('pick');
  });

  it('leaves an unanswered card unresolved', () => {
    const nodes = buildTimeline([
      ev(1, 'acp_elicitation', { data: { requestId: 'r1', mode: 'form', message: 'pick', toolCallId: 't1' } }),
    ]);
    expect(nodes[0].elicitation?.resolved).toBe(false);
    expect(nodes[0].elicitation?.toolCallId).toBe('t1');
  });

  // A reconnect catch-up may only get the resolved frame; the card must still appear on the timeline as resolved.
  it('creates a resolved card even when the open frame is missing', () => {
    const nodes = buildTimeline([
      ev(5, 'acp_elicitation_resolved', { data: { requestId: 'r9', action: 'decline' } }),
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].elicitation?.requestId).toBe('r9');
    expect(nodes[0].elicitation?.resolved).toBe(true);
    expect(nodes[0].elicitation?.action).toBe('decline');
  });

  it('re-applies a duplicated open frame without clearing resolution', () => {
    const nodes = buildTimeline([
      ev(1, 'acp_elicitation', { data: { requestId: 'r1', message: 'first' } }),
      ev(2, 'acp_elicitation_resolved', { data: { requestId: 'r1', action: 'accept', content: {} } }),
      ev(3, 'acp_elicitation', { data: { requestId: 'r1', message: 'second' } }),
    ]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].elicitation?.message).toBe('second');
    expect(nodes[0].elicitation?.resolved).toBe(true);
  });

  it('keeps status, error and log events as their own nodes', () => {
    const nodes = buildTimeline([
      ev(1, 'log', { content: 'starting' }),
      ev(2, 'error', { content: 'boom' }),
      ev(3, 'status', { status: 'completed' }),
      ev(4, 'error', { output: 'from output' }),
      ev(5, 'log', {}),
    ]);
    expect(nodes.map((n) => n.kind)).toEqual(['log', 'error', 'status', 'error', 'log']);
    expect(nodes[0].text).toBe('starting');
    expect(nodes[2].status).toBe('completed');
    expect(nodes[3].text).toBe('from output');
    expect(nodes[4].text).toBe('');
  });

  // F5: unknown event types must be kept as fallback nodes. Silently dropping them would make new Agent
  // capabilities "disappear" on the frontend, with nobody knowing what happened.
  it('keeps unknown event types as fallback nodes', () => {
    const nodes = buildTimeline([ev(1, 'acp_future_thing', { data: { x: 1 } })]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].kind).toBe('unknown');
    expect(nodes[0].raw).toBeDefined();
    expect(nodes[0].raw?.eventType).toBe('acp_future_thing');
    expect(nodes[0].raw?.payload).toEqual({ data: { x: 1 } });
  });

  it('gives every node a stable unique id', () => {
    const nodes = buildTimeline([
      ev(1, 'text', { content: 'a' }),
      ev(2, 'tool_use', { tool: 'Bash', callId: 'c1' }),
      ev(3, 'acp_plan', { data: { entries: [] } }),
      ev(4, 'acp_elicitation', { data: { requestId: 'r1' } }),
      ev(5, 'weird', null),
    ]);
    const ids = nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('returns an empty timeline for no events', () => {
    expect(buildTimeline([])).toEqual([]);
  });
});

describe('buildTimeline cross-turn merging', () => {
  const evt = (turnId: number, eventSeq: number, eventType: string, payload: unknown) =>
    ({ turnId, eventSeq, eventType, payload } as StreamedEvent);

  // eventSeq restarts from 1 each turn; sorting purely by eventSeq would interleave events from different turns.
  it('orders by (turnId, eventSeq) so turns never interleave', () => {
    const nodes = buildTimeline([
      evt(2, 1, 'text', { content: 'Second round speaks first' }),
      evt(1, 2, 'text', { content: 'First round speaks later' }),
      evt(1, 1, 'thinking', { content: 'First round thinks first' }),
    ]);
    expect(nodes.map((n) => [n.turnId, n.text])).toEqual([
      [1, 'First round thinks first'],
      [1, 'First round speaks later'],
      [2, 'Second round speaks first'],
    ]);
  });

  it('never merges text chunks that belong to different turns', () => {
    const nodes = buildTimeline([
      evt(1, 1, 'text', { content: 'First-round answer' }),
      evt(2, 1, 'text', { content: 'Second-round answer' }),
    ]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0].text).toBe('First-round answer');
    expect(nodes[1].text).toBe('Second-round answer');
  });

  // callId is generated independently per turn by the executor; a cross-turn id collision would stack two tool calls into one node.
  it('keeps same-callId tool calls of different turns as separate nodes', () => {
    const nodes = buildTimeline([
      evt(1, 1, 'tool_use', { tool: 'Bash', callId: 'call_1' }),
      evt(1, 2, 'tool_result', { tool: 'Bash', callId: 'call_1', status: 'completed', output: 'First-round output' }),
      evt(2, 1, 'tool_use', { tool: 'Read', callId: 'call_1' }),
    ]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0].tool?.output).toBe('First-round output');
    expect(nodes[1].tool?.tool).toBe('Read');
    expect(nodes[1].tool?.output).toBeUndefined();
  });

  it('keeps same-requestId elicitations of different turns as separate cards', () => {
    const nodes = buildTimeline([
      evt(1, 1, 'acp_elicitation', { data: { requestId: 'req-1', message: 'First-round question' } }),
      evt(1, 2, 'acp_elicitation_resolved', { data: { requestId: 'req-1', action: 'accept' } }),
      evt(2, 1, 'acp_elicitation', { data: { requestId: 'req-1', message: 'Second-round question' } }),
    ]);
    expect(nodes).toHaveLength(2);
    expect(nodes[0].elicitation?.resolved).toBe(true);
    expect(nodes[1].elicitation?.message).toBe('Second-round question');
    expect(nodes[1].elicitation?.resolved).toBe(false);
  });

  it('keeps one plan and commands snapshot per turn', () => {
    const nodes = buildTimeline([
      evt(1, 1, 'acp_plan', { data: { entries: [{ content: 'A', priority: 'low', status: 'pending' }] } }),
      evt(1, 2, 'acp_plan', { data: { entries: [{ content: 'A', priority: 'low', status: 'completed' }] } }),
      evt(2, 1, 'acp_plan', { data: { entries: [{ content: 'B', priority: 'low', status: 'pending' }] } }),
      evt(1, 3, 'acp_commands', { data: { availableCommands: [{ name: 'quest' }] } }),
      evt(2, 2, 'acp_commands', { data: { availableCommands: [{ name: 'commit' }] } }),
    ]);
    const plans = nodes.filter((n) => n.kind === 'plan');
    const commands = nodes.filter((n) => n.kind === 'commands');
    expect(plans).toHaveLength(2);
    expect(plans[0].plan?.entries[0].status).toBe('completed');
    expect(plans[1].plan?.entries[0].content).toBe('B');
    expect(commands).toHaveLength(2);
    expect(commands[1].commands?.availableCommands[0].name).toBe('commit');
  });
});

describe('dispatch attempt isolation', () => {
  it('does not merge different attempts sharing tool ids or sequence numbers', () => {
    const events = [
      { ...ev(1, 'tool_use', { callId: 'same', tool: 'first' }), dispatchAttempt: 1 },
      { ...ev(1, 'tool_use', { callId: 'same', tool: 'second' }), dispatchAttempt: 2 },
    ];
    const nodes = buildTimeline(events);
    expect(nodes.map(n => n.tool?.tool)).toEqual(['first', 'second']);
    expect(new Set(nodes.map(n => n.id)).size).toBe(2);
  });
});

describe('bounded display summary nodes', () => {
  it('renders a deterministic summary node instead of dropping a large event', () => {
    const nodes = buildTimeline([
      { turnId: 1, eventSeq: 1, dispatchAttempt: 1, eventType: 'event_summary',
        payload: { type: 'event_summary', eventId: 42, summary: 'Long output summary', detailAvailable: true,
          truncated: true, failed: false } },
      { turnId: 1, eventSeq: 2, dispatchAttempt: 1, eventType: 'event_summary',
        payload: { type: 'event_summary', eventId: 43, summary: '', failed: true } },
    ]);
    expect(nodes.map(n => n.kind)).toEqual(['displaySummary', 'displaySummary']);
    expect(nodes[0].display).toEqual({ eventId: 42, summary: 'Long output summary', failed: false, truncated: true, deferred: false });
    expect(nodes[1].display?.failed).toBe(true);
  });
});
