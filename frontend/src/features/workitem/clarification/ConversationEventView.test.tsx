import { renderToStaticMarkup } from 'react-dom/server';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { ConversationEventView } from './ConversationEventView';
import { buildTimeline } from './timeline';
import { clearFoldState, isFoldExpanded } from './foldingState';
import type { StreamedEvent } from './hooks';

/** The view only receives timeline nodes; merging is computed once by the hook. Tests build nodes through the event-stream entry point. */
const nodesOf = (events: StreamedEvent[]) => buildTimeline(events);

function event(eventType: string, content: string): StreamedEvent {
  return {
    turnId: 1,
    eventSeq: 1,
    eventType,
    payload: { type: eventType, content },
    receivedAt: Date.now(),
  };
}

describe('ConversationEventView', () => {
  afterEach(() => { clearFoldState(); });

  it('keeps an expanded process fold open after it leaves and re-enters the rendered window', () => {
    const observers = new Set<Observer>();
    const original = globalThis.IntersectionObserver;
    class Observer {
      targets = new Set<Element>();
      constructor(public callback: IntersectionObserverCallback) { observers.add(this); }
      observe(target: Element) { this.targets.add(target); }
      disconnect() { observers.delete(this); }
    }
    globalThis.IntersectionObserver = Observer as unknown as typeof IntersectionObserver;
    const intersect = (target: Element) => {
      for (const observer of observers) if (observer.targets.has(target)) observer.callback(
        [{ target, isIntersecting: true } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
    };
    const nodes = Array.from({ length: 250 }, (_, index) => ({
      id: `thinking-1-0-${index}`, turnId: 1, eventSeq: index, kind: 'thinking' as const, text: `Thinking ${index}`,
    }));
    const foldOf = (container: HTMLElement) => container.querySelector<HTMLDetailsElement>(
      '[data-event-body="thinking-1-0-249"] details');
    const view = render(<ConversationEventView nodes={nodes} isProcessing={false} />);
    let remounted: ReturnType<typeof render> | undefined;
    let mounted = true;
    try {
      expect(foldOf(view.container)).toBeTruthy();
      foldOf(view.container)!.open = true;
      fireEvent(foldOf(view.container)!, new Event('toggle'));
      expect(isFoldExpanded('thinking-1-0-249')).toBe(true);

      // Scrolling up moves the node out of the 200-node virtual window: the DOM unmounts, but state is kept per node identity.
      act(() => { intersect(screen.getByTestId('events-window-earlier')); });
      expect(foldOf(view.container)).toBeNull();

      // Stays expanded when remounted (scrolled back into the window / virtualization rebuild).
      view.unmount(); mounted = false;
      remounted = render(<ConversationEventView nodes={nodes} isProcessing={false} />);
      expect(foldOf(remounted.container)!.open).toBe(true);
    } finally {
      if (mounted) view.unmount();
      remounted?.unmount();
      globalThis.IntersectionObserver = original;
    }
  });

  it('scopes fold state to the conversation so identical node ids do not leak', () => {
    const nodes = [{ id: 'thinking-1-0-3', turnId: 1, eventSeq: 3, kind: 'thinking' as const, text: 'Thinking' }];
    const foldOf = (container: HTMLElement) => container.querySelector<HTMLDetailsElement>(
      '[data-event-body="thinking-1-0-3"] details')!;
    const first = render(<ConversationEventView nodes={nodes} isProcessing={false} foldScope="clarification:1" />);
    const second = render(<ConversationEventView nodes={nodes} isProcessing={false} foldScope="clarification:2" />);
    try {
      foldOf(first.container).open = true;
      fireEvent(foldOf(first.container), new Event('toggle'));
      expect(isFoldExpanded('clarification:1:thinking-1-0-3')).toBe(true);
      expect(foldOf(second.container).open).toBe(false);
    } finally { second.unmount(); first.unmount(); }
  });

  it('renders nothing for a thinking node without text', () => {
    const { container } = render(<ConversationEventView
      nodes={[{ id: 'thinking-1-0-9', turnId: 1, eventSeq: 9, kind: 'thinking' }]}
      isProcessing={false} />);
    expect(container.textContent).toBe('');
  });

  it('keeps a two-megabyte reply in a Unicode-safe text viewport and restores its beginning automatically', () => {
    const source = 'EARLIEST 🦊\n' + 'x'.repeat(2 * 1024 * 1024) + '\nLATEST 🦊';
    const observers = new Set<Observer>();
    const original = globalThis.IntersectionObserver;
    class Observer {
      targets = new Set<Element>();
      constructor(public callback: IntersectionObserverCallback) { observers.add(this); }
      observe(target: Element) { this.targets.add(target); }
      disconnect() { observers.delete(this); }
    }
    globalThis.IntersectionObserver = Observer as unknown as typeof IntersectionObserver;
    const view = render(<ConversationEventView nodes={nodesOf([event('text', source)])} isProcessing />);
    try {
      const body = () => view.container.querySelector('[data-text-window-body]')
        ?? view.container.querySelector('.aw-clarify-md');
      expect(body()!.textContent!.length).toBeLessThanOrEqual(64 * 1024);
      expect(body()!.textContent).toContain('LATEST 🦊');
      for (let step = 0; step < 36 && !body()!.textContent!.includes('EARLIEST 🦊'); step++) {
        const target = screen.getByTestId('content-window-earlier');
        act(() => {
          for (const observer of observers) if (observer.targets.has(target)) observer.callback(
            [{ target, isIntersecting: true, boundingClientRect: target.getBoundingClientRect(),
              intersectionRect: target.getBoundingClientRect(), intersectionRatio: 1, rootBounds: null, time: 0 }],
            observer as unknown as IntersectionObserver);
          fireEvent.wheel(screen.getByTestId('text-window-scroll'), { deltaY: -600 });
        });
        expect(body()!.textContent!.length).toBeLessThanOrEqual(64 * 1024);
      }
      expect(body()!.textContent).toContain('EARLIEST 🦊');
      expect(body()!.textContent).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    } finally { view.unmount(); globalThis.IntersectionObserver = original; }
  }, 15000);
  it('keeps at most 200 event bodies mounted for a long conversation', () => {
    const nodes = Array.from({ length: 250 }, (_, index) => ({
      id: `log-${index}`, turnId: 1, eventSeq: index, kind: 'log' as const, text: `line-${index}`,
    }));
    const { container } = render(<ConversationEventView nodes={nodes} isProcessing={false} />);
    expect(container.querySelectorAll('[data-event-body]')).toHaveLength(200);
    expect(screen.queryByText('line-0')).not.toBeInTheDocument();
    expect(screen.getByText('line-249')).toBeInTheDocument();
  });
  it('stops the processing spinner once reply text starts streaming', () => {
    const view = render(
      <ConversationEventView nodes={nodesOf([event('text', 'Please choose an option')])} isProcessing />,
    );

    expect(screen.getByText('Please choose an option')).toBeInTheDocument();
    expect(view.container.querySelector('.ant-spin')).toBeNull();
  });

  it('keeps the processing spinner while only thinking is available', () => {
    const view = render(
      <ConversationEventView nodes={nodesOf([event('thinking', 'Reading the work item')])} isProcessing />,
    );

    expect(view.container.querySelector('.ant-spin')).not.toBeNull();
  });

  it('renders streamed thinking and reply text as markdown', () => {
    render(
      <ConversationEventView
        nodes={nodesOf([
          event('thinking', '**Reading** `workitem`'),
          { ...event('text', '**Requirement goal**: complete clarification'), eventSeq: 2 },
        ])}
        isProcessing
      />,
    );

    expect(screen.getByText('Reading').tagName).toBe('STRONG');
    expect(screen.getByText('workitem').tagName).toBe('CODE');
    expect(screen.getByText('Requirement goal').tagName).toBe('STRONG');
  });

  it('opens only artifact paths that match reported workitem artifacts', () => {
    const artifact = {
      id: 9, workitemId: 100, dispatchId: 3, name: 'docs-100/demo.html',
      type: 'DELIVERABLE', size: 100, gmtCreate: '2026-01-01T00:00:00',
    };
    const onArtifactClick = vi.fn();
    render(
      <ConversationEventView
        nodes={nodesOf([event('text', 'See `docs-100/demo.html`; do not open `local-only/demo.html`')])}
        isProcessing={false}
        artifacts={[artifact]}
        onArtifactClick={onArtifactClick}
      />,
    );

    const link = screen.getByRole('button', { name: 'Open artifact docs-100/demo.html' });
    fireEvent.click(link);
    expect(onArtifactClick).toHaveBeenCalledWith(artifact);
    expect(screen.queryByRole('button', { name: 'Open artifact local-only/demo.html' })).not.toBeInTheDocument();
  });

  it('scopes markdown to the clarification stylesheet class', () => {
    const view = render(
      <ConversationEventView nodes={nodesOf([event('text', '**Option**')])} isProcessing={false} />,
    );

    // jsdom does not load external CSS, so we can only verify the scoping class is attached;
    // the actual pre/code styling is checked in the browser
    expect(view.container.querySelector('.aw-clarify-md')).not.toBeNull();
  });

  it('uses the theme code surface token for thinking and log blocks', () => {
    const view = renderToStaticMarkup(
      <ConversationEventView
        nodes={nodesOf([
          event('thinking', 'Reading the work item'),
          { ...event('log', 'One log line'), eventSeq: 2 },
        ])}
        isProcessing={false}
      />,
    );

    // The code surface is handled by the .aw-cl-pre / .aw-cl-step-body styles; any inline background that remains can only be a theme token.
    expect(view).toContain('aw-cl-step-body');
    expect(view).toContain('aw-cl-pre');
    const surfaces = [...view.matchAll(/background-color:([^;"]+)/g)].map(match => match[1]);
    expect(surfaces.every(color => color === 'var(--aw-raised)')).toBe(true);
  });

  /**
   * The same invariant must cover the node renderers added by ACP; otherwise it only constrains the two
   * blocks that existed before ACP, and new components could quietly regress to the old gray background.
   *
   * The diff add/remove backgrounds are deliberately out of the assertion scope: those are semantic colors (red = deletion, green = addition), not theme colors.
   */
  it('holds the code surface token across the ACP node renderers', () => {
    const view = renderToStaticMarkup(
      <ConversationEventView
        nodes={nodesOf([
          raw(1, 'acp_plan', {
            type: 'acp_plan',
            data: { entries: [{ content: 'Confirm the tech choice', priority: 'medium', status: 'pending' }] },
          }),
          raw(2, 'tool_use', {
            type: 'tool_use', tool: 'Bash', callId: 'c1',
            data: { kind: 'execute', title: 'Run tests', rawInput: 'npm test' },
          }),
          raw(3, 'acp_something_new', { type: 'acp_something_new', content: 'Fallback' }),
        ])}
        isProcessing={false}
      />,
    );

    expect(view).toContain('aw-cl-plan');
    expect(view).toContain('aw-cl-pre');
    const surfaces = [...view.matchAll(/background-color:([^;"]+)/g)].map(match => match[1]);
    expect(surfaces.every(color => color === 'var(--aw-raised)')).toBe(true);
  });
});

function raw(eventSeq: number, eventType: string, payload: unknown): StreamedEvent {
  return { turnId: 1, eventSeq, eventType, payload: payload as never, receivedAt: Date.now() };
}

describe('ConversationEventView timeline rendering', () => {
  // Before the refactor, events accumulated by type (one blob of thinking + a pile of tools), erasing the real chronology.
  it('renders nodes in eventSeq order, interleaving thinking and tool calls', () => {
    const view = render(
      <ConversationEventView
        nodes={nodesOf([
          raw(2, 'tool_use', { type: 'tool_use', tool: 'Bash', callId: 'c1', data: { kind: 'execute', title: 'Run tests' } }),
          raw(1, 'thinking', { type: 'thinking', content: 'Take a look first' }),
          raw(3, 'text', { type: 'text', content: 'Conclusion' }),
        ])}
        isProcessing={false}
      />,
    );

    const order = Array.from(view.container.querySelectorAll('summary, [data-testid^="tool-call-"], p'))
      .map((el) => el.textContent);
    expect(order[0]).toBe('Thinking process');
    expect(view.container.textContent).toContain('Run tests');
    expect(view.container.textContent).toContain('Conclusion');
  });

  it('renders an acp_plan snapshot as the checklist card', () => {
    render(
      <ConversationEventView
        nodes={nodesOf([raw(1, 'acp_plan', {
          type: 'acp_plan',
          data: { entries: [{ content: 'Confirm the tech stack choice', priority: 'medium', status: 'in_progress' }] },
        })])}
        isProcessing={false}
      />,
    );
    expect(screen.getByTestId('plan-entry-in_progress-0')).toBeInTheDocument();
    expect(screen.getByText('Confirm the tech stack choice')).toBeInTheDocument();
  });

  // F5: unknown eventType goes through the fallback instead of being silently dropped.
  it('falls back to a raw dump for an event type it has never seen', () => {
    render(
      <ConversationEventView
        nodes={nodesOf([raw(1, 'acp_something_new', { type: 'acp_something_new', content: 'Future capability' })])}
        isProcessing={false}
      />,
    );
    expect(screen.getByText('Unrecognized event: acp_something_new')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-unknown-raw').textContent).toContain('Future capability');
  });

  it('renders nothing when there are no nodes and nothing is processing', () => {
    const { container } = render(<ConversationEventView nodes={[]} isProcessing={false} />);
    expect(container.textContent).toBe('');
  });

  it('shows the waiting spinner before the first event arrives', () => {
    const view = render(<ConversationEventView nodes={[]} isProcessing />);
    expect(screen.getByText('Waiting for AI response...')).toBeInTheDocument();
    expect(view.container.querySelector('.ant-spin')).not.toBeNull();
  });

  it('renders a pending elicitation as nothing (the floating wizard handles it)', () => {
    const { container } = render(
      <ConversationEventView
        nodes={nodesOf([raw(1, 'acp_elicitation', {
          type: 'acp_elicitation',
          data: { requestId: 'req-9', message: 'Pick one', requestedSchema: { type: 'object', properties: { q0: { type: 'string' } } } },
        })])}
        isProcessing={false}
      />,
    );
    expect(container.textContent).toBe('');
  });
});
