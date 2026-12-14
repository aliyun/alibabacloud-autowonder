import { i18n } from '@/shared/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UnifiedTimeline } from './UnifiedTimeline';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import type { Participant, TimelineItem } from '@/shared/types/workitem';

vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn(),
}));

const copyMock = vi.mocked(copyTextToClipboard);

const observers: { callback: IntersectionObserverCallback; targets: Set<Element> }[] = [];
beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal('IntersectionObserver', class {
    targets = new Set<Element>();
    constructor(callback: IntersectionObserverCallback) { observers.push({ callback, targets: this.targets }); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

function reachTimelineEnd() {
  const target = screen.getByTestId('timeline-load-more');
  act(() => {
    for (const observer of [...observers]) {
      if (observer.targets.has(target)) observer.callback([{ target, isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  });
}

function makeComment(overrides: Partial<TimelineItem>): TimelineItem {
  return {
    id: 1,
    type: 'comment',
    authorId: 10,
    authorName: 'Cai He',
    authorType: 'HUMAN',
    isAgent: false,
    content: 'Comment content',
    gmtCreate: '2026-08-07T07:00:00Z',
    ...overrides,
  };
}

describe('UnifiedTimeline copy entries', () => {
  beforeEach(() => {
    copyMock.mockReset();
    copyMock.mockResolvedValue(true);
  });

  it('copies only the clicked main comment, not other comments', async () => {
    render(
      <UnifiedTimeline
        items={[
          makeComment({ id: 1, content: 'First comment body' }),
          makeComment({ id: 2, content: 'Second comment body' }),
        ]}
      />,
    );

    const [firstCopy] = screen.getAllByRole('button', { name: 'Copy comment' });
    await userEvent.click(firstCopy);
    await userEvent.click(await screen.findByText('Copy original Markdown'));

    expect(copyMock).toHaveBeenCalledTimes(1);
    expect(copyMock).toHaveBeenCalledWith('First comment body');
  });

  it('copies only the clicked agent reply, not the parent comment', async () => {
    render(
      <UnifiedTimeline
        items={[
          makeComment({
            id: 1,
            content: 'Parent comment body',
            interactions: [{
              guidanceId: 9,
              targetAgentId: 40013,
              targetAgentName: 'Full-stack Dev',
              status: 'APPLIED',
              replyContent: 'Agent reply body',
              repliedAt: '2026-08-07T08:00:00Z',
            }],
          }),
        ]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Copy reply' }));
    await userEvent.click(await screen.findByText('Copy original Markdown'));

    expect(copyMock).toHaveBeenCalledTimes(1);
    expect(copyMock).toHaveBeenCalledWith('Agent reply body');
  });

  it('hides the copy entry for comments with empty content', () => {
    render(
      <UnifiedTimeline
        items={[makeComment({ id: 1, content: '   ' })]}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Copy comment' })).not.toBeInTheDocument();
  });
});

describe('UnifiedTimeline automatic server history', () => {
  it('loads history at the bottom even when nested replies leave fewer than 50 rows', () => {
    const loadMore = vi.fn();
    const items = Array.from({ length: 45 }, (_, id) => makeComment({ id }));
    render(<UnifiedTimeline items={items} hasMore onLoadMore={loadMore} />);
    expect(loadMore).not.toHaveBeenCalled();
    reachTimelineEnd();
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'View earlier records' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'View newer records' })).toBeNull();
  });

  it('retains every loaded row while loading more and after the final page', () => {
    const loadMore = vi.fn();
    const first = Array.from({ length: 50 }, (_, id) => makeComment({ id, content: `loaded-${id}` }));
    const { rerender } = render(<UnifiedTimeline items={first} hasMore onLoadMore={loadMore} />);
    rerender(<UnifiedTimeline items={first} hasMore loadingMore onLoadMore={loadMore} />);
    expect(screen.getAllByTestId('timeline-item')).toHaveLength(50);
    expect(screen.getByText('loaded-0')).toBeInTheDocument();
    reachTimelineEnd();
    expect(loadMore).not.toHaveBeenCalled();

    const all = [...first, makeComment({ id: 51, content: 'last-history' })];
    rerender(<UnifiedTimeline items={all} hasMore={false} onLoadMore={loadMore} />);
    expect(screen.getAllByTestId('timeline-item')).toHaveLength(51);
    expect(screen.getByText('loaded-0')).toBeInTheDocument();
    expect(screen.getByText('last-history')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-load-more')).toBeNull();
  });
});

describe('UnifiedTimeline null participant names', () => {
  it('renders comments without crashing when a participant name is null', () => {
    const participants: Participant[] = [
      {
        userId: 10000,
        targetType: 'HUMAN',
        name: 'Cai He',
        displayId: '10000',
        role: 'HUMAN',
        roleName: 'Human',
        isAgent: false,
        online: false,
      },
      {
        userId: 40013,
        targetType: 'AGENT',
        name: null as unknown as string,
        displayId: '40013',
        role: 'AGENT',
        roleName: 'Development squad member',
        isAgent: true,
        online: false,
      },
    ];

    render(
      <UnifiedTimeline
        items={[makeComment({ content: 'Please @Cai He confirm the conclusion' })]}
        participants={participants}
      />,
    );

    expect(screen.getByText('@Cai He')).toBeInTheDocument();
    expect(screen.getByText(/confirm the conclusion/)).toBeInTheDocument();
  });
});

describe('UnifiedTimeline batching and accessibility', () => {
  it('loads only one local batch when intersection and scroll events arrive together', () => {
    const root = document.createElement('div');
    root.style.overflowY = 'auto';
    Object.defineProperties(root, {
      scrollHeight: { value: 1000 }, clientHeight: { value: 200 }, scrollTop: { value: 800 },
    });
    render(<UnifiedTimeline items={Array.from({ length: 120 }, (_, id) => makeComment({ id }))} scrollContainerRef={{ current: root }} />);
    const target = screen.getByTestId('timeline-load-more');
    act(() => {
      for (const observer of [...observers]) {
        if (observer.targets.has(target)) observer.callback([{ target, isIntersecting: true } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      }
      root.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getAllByTestId('timeline-item')).toHaveLength(100);
  });
  // The backend unified-timeline returns gmtCreate DESC, id DESC; the array head is the newest comment.
  function makeManyComments(count: number): TimelineItem[] {
    return Array.from({ length: count }, (_, index) => makeComment({
      id: count - index,
      content: `Comment ${count - index}`,
    }));
  }

  it('renders only the newest 50 entries and loads earlier ones 50 at a time', async () => {
    render(<UnifiedTimeline items={makeManyComments(120)} />);

    const initialEntries = screen.getAllByTestId('timeline-item');
    expect(initialEntries).toHaveLength(50);
    expect(initialEntries[0]).toHaveTextContent('Comment 120');
    expect(initialEntries[49]).toHaveTextContent('Comment 71');
    expect(screen.queryByText('Comment 70')).not.toBeInTheDocument();
    expect(screen.queryByText('Comment 1')).not.toBeInTheDocument();

    reachTimelineEnd();

    const expandedEntries = screen.getAllByTestId('timeline-item');
    expect(expandedEntries).toHaveLength(100);
    expect(expandedEntries[0]).toHaveTextContent('Comment 120');
    expect(screen.getByText('Comment 21')).toBeInTheDocument();
    expect(screen.queryByText('Comment 20')).not.toBeInTheDocument();
    reachTimelineEnd();

    expect(screen.getAllByTestId('timeline-item')).toHaveLength(120);
    expect(screen.getByText('Comment 1')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-load-more')).not.toBeInTheDocument();
  });

  it('keeps the expanded window and shows a newly arrived comment at the head', async () => {
    const { rerender } = render(<UnifiedTimeline items={makeManyComments(120)} />);
    reachTimelineEnd();
    expect(screen.getAllByTestId('timeline-item')).toHaveLength(100);

    rerender(<UnifiedTimeline items={makeManyComments(121)} />);

    const entries = screen.getAllByTestId('timeline-item');
    expect(entries).toHaveLength(100);
    expect(entries[0]).toHaveTextContent('Comment 121');
    expect(screen.getByText('Comment 22')).toBeInTheDocument();
    expect(screen.queryByText('Comment 21')).not.toBeInTheDocument();
  });

  it('does not offer the load-earlier control for timelines within the first page', () => {
    render(<UnifiedTimeline items={makeManyComments(50)} />);

    expect(screen.getAllByTestId('timeline-item')).toHaveLength(50);
    expect(screen.getByText('Comment 50')).toBeInTheDocument();
    expect(screen.getByText('Comment 1')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-load-more')).not.toBeInTheDocument();
  });

  it('keeps timeline entries out of display locking for native accessibility updates', () => {
    render(<UnifiedTimeline items={makeManyComments(2)} />);

    for (const item of screen.getAllByTestId('timeline-item')) {
      const style = item.getAttribute('style') ?? '';
      // Chrome's AXBlockFlowData neighbor traversal can encounter detached text
      // fragments when changing inline content under content-visibility:auto.
      // The real-browser regression exercises the crash; this guards the CSS.
      expect(style).not.toContain('content-visibility');
      expect(style).not.toContain('contain-intrinsic-size');
    }
  });

  it('renders the automatic loading sentinel after the visible entries', () => {
    render(<UnifiedTimeline items={makeManyComments(120)} />);

    const entries = screen.getAllByTestId('timeline-item');
    const control = screen.getByTestId('timeline-load-more');
    expect(entries[entries.length - 1].compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('UnifiedTimeline segmented filter', () => {
  // Comment and system-event IDs come from different backend sequences; in real data the two ranges overlap (id 10011 exists as both types under one work item).
  function makeSystemItem(overrides: Partial<TimelineItem>): TimelineItem {
    return {
      id: 100,
      type: 'system',
      authorId: 10000,
      authorName: 'Cai He(10000)',
      authorType: 'HUMAN',
      isAgent: false,
      content: 'Work item status changed: verifying → closed (operator: Cai He(10000))',
      gmtCreate: '2026-08-07T07:00:00Z',
      ...overrides,
    };
  }

  const overlappingItems = [
    makeComment({ id: 3, content: 'Comment three' }),
    makeSystemItem({ id: 3 }),
    makeComment({ id: 2, content: 'Comment two' }),
    makeSystemItem({ id: 2 }),
    makeComment({ id: 1, content: 'Comment one' }),
  ];

  it('shows comment and event counts in the section head', () => {
    render(<UnifiedTimeline items={overlappingItems} />);

    expect(screen.getByText('3 comments · 2 events')).toBeInTheDocument();
    expect(screen.getAllByTestId('timeline-item')).toHaveLength(5);
  });

  it('subsets the list when switching between comments-only and events-only', async () => {
    render(<UnifiedTimeline items={overlappingItems} />);

    await userEvent.click(screen.getByText('Comments only'));
    let entries = screen.getAllByTestId('timeline-item');
    expect(entries).toHaveLength(3);
    expect(entries.every((entry) => entry.textContent?.includes('Comment'))).toBe(true);
    expect(screen.queryByText('Work item status changed')).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('Timeline only'));
    entries = screen.getAllByTestId('timeline-item');
    expect(entries).toHaveLength(2);
    expect(screen.queryByText('Comment three')).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('All'));
    expect(screen.getAllByTestId('timeline-item')).toHaveLength(5);
  });
});

describe('UnifiedTimeline long comment collapse', () => {
  it('clamps long comment bodies behind an expand toggle and collapses them back', async () => {
    // jsdom has no layout and scrollHeight is always 0; stub the getter to simulate an over-height body.
    const heightSpy = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(600);
    const longContent = Array.from({ length: 120 }, (_, line) => `Line ${line}: this is a very long comment body`).join('\n');
    const { unmount } = render(<UnifiedTimeline items={[makeComment({ id: 901, content: longContent })]} />);

    const expand = screen.getByRole('button', { name: 'Expand' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.aw-tlc-body--clamped')).not.toBeNull();

    await userEvent.click(expand);
    expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('.aw-tlc-body--clamped')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.aw-tlc-body--clamped')).not.toBeNull();

    unmount();
    heightSpy.mockRestore();
  });

  it('keeps short comments unclamped without a toggle', () => {
    render(<UnifiedTimeline items={[makeComment({ id: 902, content: 'Short comment body' })]} />);

    expect(screen.queryByRole('button', { name: 'Expand' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Collapse' })).not.toBeInTheDocument();
    expect(document.querySelector('.aw-tlc-body--clamped')).toBeNull();
  });
});

describe('UnifiedTimeline whole comment collapse', () => {
  const agentComment = makeComment({
    id: 903,
    authorId: 10004,
    authorName: 'Acceptance fix 06(10004)',
    authorType: 'AGENT',
    isAgent: true,
    content: 'The agent’s full reply body publishing the impact analysis',
    interactions: [{
      guidanceId: 9,
      targetAgentId: 40013,
      targetAgentName: 'Full-stack Dev',
      status: 'APPLIED',
      replyContent: 'Agent reply body',
      repliedAt: '2026-08-07T08:00:00Z',
    }],
  });

  it('folds the whole comment entry down to its header row', async () => {
    render(<UnifiedTimeline items={[agentComment]} />);

    expect(document.querySelector('.aw-tlc-body')).not.toBeNull();
    expect(screen.getByText('Agent reply body')).toBeInTheDocument();

    const fold = screen.getByRole('button', { name: 'Collapse comment' });
    expect(fold).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(fold);
    expect(document.querySelector('.aw-tlc-body')).toBeNull();
    expect(screen.queryByText('Agent reply body')).not.toBeInTheDocument();
    expect(screen.queryByText('The agent’s full reply body publishing the impact analysis')).not.toBeInTheDocument();
    expect(screen.getByText('Acceptance fix 06(10004)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand comment' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('restores the body and agent replies after unfolding', async () => {
    render(<UnifiedTimeline items={[agentComment]} />);

    await userEvent.click(screen.getByRole('button', { name: 'Collapse comment' }));
    await userEvent.click(screen.getByRole('button', { name: 'Expand comment' }));

    expect(document.querySelector('.aw-tlc-body')).not.toBeNull();
    expect(screen.getByText('Agent reply body')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse comment' })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('UnifiedTimeline operator display', () => {
  function makeSystemItem(overrides: Partial<TimelineItem>): TimelineItem {
    return {
      id: 100,
      type: 'system',
      authorId: 10000,
      authorName: 'Cai He(10000)',
      authorType: 'HUMAN',
      isAgent: false,
      content: 'Work item status changed: verifying → closed (operator: Cai He(10000))',
      gmtCreate: '2026-08-07T07:00:00Z',
      ...overrides,
    };
  }

  it('renders the operator on status change and assignment events', () => {
    render(
      <UnifiedTimeline
        items={[
          makeSystemItem({ id: 100 }),
          makeSystemItem({
            id: 101,
            authorId: 40015,
            authorName: 'AW QA engineer(40015)',
            authorType: 'AGENT',
            isAgent: true,
            content: 'Delivery owner changed: AW QA engineer(40015) → Cai He(10000) (operator: AW QA engineer(40015))',
          }),
        ]}
      />,
    );

    expect(screen.getByText('Work item status changed: verifying → closed (operator: Cai He(10000))')).toBeInTheDocument();
    expect(screen.getByText('Delivery owner changed: AW QA engineer(40015) → Cai He(10000) (operator: AW QA engineer(40015))')).toBeInTheDocument();
  });
});

it('updates cached finite system events and keeps legacy, unknown and authored same-looking content raw', async () => {
  const base = { type: 'system' as const, authorId: 10, authorName: 'Work item created', authorType: 'HUMAN', isAgent: false, gmtCreate: '2026-08-07T07:00:00Z' };
  const items: TimelineItem[] = [
    { ...base, id: 1, content: 'Work item created: <b>raw</b>', eventType: 'CREATE', toValDisplay: '<b>raw</b>' },
    { ...base, id: 2, content: 'Work item created', eventType: 'UNKNOWN' },
    { ...base, id: 3, content: 'Work item created' },
    { ...base, id: 4, type: 'comment', content: 'Work item created' },
  ];
  render(<UnifiedTimeline items={items} />);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Work item created: <b>raw</b>')).toBeInTheDocument();
  expect(screen.getAllByText('Work item created').length).toBeGreaterThanOrEqual(3);
  expect(document.querySelector('b')).toBeNull();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

it('renders fresh Aone source and raw operator parameters safely while legacy same-prefix content remains raw', async () => {
  const base = { id: 1, type: 'system' as const, authorId: null, authorName: null, authorType: 'SYSTEM', isAgent: false, content: 'Imported from Aone work item', gmtCreate: '2026-08-07T07:00:00Z', sourceProvider: 'AONE', sourceExternalWorkitemId: '<b>42</b>', sourceExternalUrl: 'https://aone.example/42' };
  render(<UnifiedTimeline items={[{ ...base, eventType: 'AONE_IMPORT' }, { ...base, id: 2, content: 'Imported from Aone work item raw legacy' }, { ...base, id: 3, eventType: 'STATUS_CHANGE', fromValDisplay: 'Work item created', toValDisplay: '<b>raw</b>', operatorDisplayName: 'Operator <b>raw</b>' }]} />);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByRole('link', { name: '<b>42</b>' })).toHaveAttribute('href', 'https://aone.example/42');
  // The localized import and the same-prefix raw legacy content now share English wording; both must render.
  expect(screen.getAllByText('Imported from Aone work item', { exact: false }).length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText('Imported from Aone work item raw legacy')).toBeInTheDocument();
  expect(screen.getByText('Work item status changed: Work item created → <b>raw</b> (operator: Operator <b>raw</b>)')).toBeInTheDocument();
  expect(document.querySelector('b')).toBeNull();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

it('switches held external fallback names and values without a new query or losing a draft, preserving authored collisions', async () => {
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { useUnifiedTimeline } = await import('../hooks');
  const { server } = await import('@/test/mocks/server');
  const { http, HttpResponse } = await import('msw');
  let requests = 0;
  const fallback = { provider: 'AONE', subjectId: '<b>123456789012345</b>', displayName: null };
  const raw = 'Aone user (staffId: <b>123456789012345</b>)';
  const items = [
    makeComment({ id: 601, authorName: raw, authorType: 'EXTERNAL', ...{ authorNameFallback: fallback } }),
    makeComment({ id: 602, authorName: raw, authorType: 'EXTERNAL' }),
    makeComment({ id: 603, authorName: '<b>authored</b>', authorType: 'EXTERNAL', ...{ authorNameFallback: { ...fallback, displayName: '<b>authored</b>' } } }),
    { ...makeComment({ id: 604 }), type: 'system' as const, eventType: 'EXTERNAL_BUSINESS_OWNER_CHANGE', fromValDisplay: raw, toValDisplay: raw, ...{ fromValNameFallback: fallback, toValNameFallback: fallback } },
  ];
  server.use(http.get('/api/workitems/601/unified-timeline/window', () => {
    requests += 1; return HttpResponse.json({ success: true, code: '0', message: '', data: items });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Held() { const { data = [] } = useUnifiedTimeline(601); return <><input aria-label="raw draft" defaultValue="draft" /><UnifiedTimeline items={data} /></>; }
  const view = render(<QueryClientProvider client={client}><Held /></QueryClientProvider>);
  await screen.findAllByText(raw);
  await userEvent.type(screen.getByRole('textbox', { name: 'raw draft' }), ' preserved');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  // The localized fallback and the raw authored name now share identical English; both rows render it.
  expect(screen.getAllByText('Aone user (staffId: <b>123456789012345</b>)')).toHaveLength(2);
  expect(screen.getByText('External business owner changed: Aone user (staffId: <b>123456789012345</b>) → Aone user (staffId: <b>123456789012345</b>)')).toBeInTheDocument();
  expect(screen.getAllByText(raw)).toHaveLength(2);
  expect(screen.getByText('<b>authored</b>')).toBeInTheDocument();
  expect(view.container.querySelector('b')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'raw draft' })).toHaveValue('draft preserved');
  expect(requests).toBe(1);
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getAllByText(raw)).toHaveLength(2);
  expect(requests).toBe(1);
  view.unmount(); client.clear();
});


it('renders interaction actions only when the page supplies the slot', () => {
  const item = makeComment({
    id: 801,
    content: 'Please check compatibility',
    interactions: [{
      guidanceId: 9, dispatchId: 91, targetAgentId: 40013, targetAgentName: 'AW Full-stack Dev',
      status: 'APPLIED', replyContent: 'Done',
    }],
  });

  const { rerender } = render(<UnifiedTimeline items={[item]} />);
  expect(screen.queryByRole('button', { name: 'End this execution' })).not.toBeInTheDocument();

  rerender(<UnifiedTimeline items={[item]} renderInteractionActions={() => <button type="button">End this execution</button>} />);
  expect(screen.getByRole('button', { name: 'End this execution' })).toBeInTheDocument();
});

it('renders the human transition note only for status changes that carry one', () => {
  const withNote = makeComment({
    id: 901, type: 'system', content: '', eventType: 'STATUS_CHANGE',
    fromValDisplay: 'In Development', toValDisplay: 'Released', operatorDisplayName: 'Cai He', note: 'Transitioned after confirming with the requester',
  });
  const withoutNote = makeComment({
    id: 902, type: 'system', content: '', eventType: 'STATUS_CHANGE',
    fromValDisplay: 'New', toValDisplay: 'In Development', operatorDisplayName: 'Cai He',
  });

  const { container, rerender } = render(<UnifiedTimeline items={[withNote]} />);
  expect(screen.getByText('Note: Transitioned after confirming with the requester')).toBeInTheDocument();

  rerender(<UnifiedTimeline items={[withoutNote]} />);
  expect(container.querySelector('.aw-tle-note')).toBeNull();

  rerender(<UnifiedTimeline items={[makeComment({ ...withNote, id: 903, note: '   ' })]} />);
  expect(container.querySelector('.aw-tle-note')).toBeNull();

  rerender(<UnifiedTimeline items={[makeComment({ id: 904, type: 'system', eventType: 'ASSIGN', content: 'ASSIGN: 1 -> 2', note: 'Should not be shown' })]} />);
  expect(container.querySelector('.aw-tle-note')).toBeNull();
});
