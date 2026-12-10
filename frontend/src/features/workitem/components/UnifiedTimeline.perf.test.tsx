import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { UnifiedTimeline } from './UnifiedTimeline';
import type { TimelineItem } from '@/shared/types/workitem';

// Performance comparison switch: off by default; run it alone with VITE_AW_TIMELINE_PERF=1 during delivery self-testing.
// The same file can be copied into a baseline worktree to obtain before/after data.
const perfEnabled = import.meta.env.VITE_AW_TIMELINE_PERF === '1';

function makeItems(count: number): TimelineItem[] {
  // Consistent with the backend: newest first.
  return Array.from({ length: count }, (_, index) => ({
    id: count - index,
    type: 'comment',
    authorId: 10,
    authorName: 'Cai He',
    authorType: 'HUMAN',
    isAgent: false,
    content: `Comment ${count - index}: **Key point** and [link](https://example.com/${count - index})`,
    gmtCreate: '2026-08-07T07:00:00Z',
  }));
}

describe.runIf(perfEnabled)('UnifiedTimeline 120-comment performance evidence', () => {
  it('reports mount cost and parent re-render cost with stable timeline props', () => {
    const items = makeItems(120);
    let bump: () => void = () => undefined;

    function Harness() {
      const [tick, setTick] = useState(0);
      bump = () => setTick((current) => current + 1);
      return (
        <div>
          <span data-testid="tick">{tick}</span>
          <UnifiedTimeline items={items} />
        </div>
      );
    }

    const mountStart = performance.now();
    const view = render(<Harness />);
    const mountMs = performance.now() - mountStart;
    const renderedComments = view.container.querySelectorAll('.aw-markdown').length;

    const rerenderStart = performance.now();
    for (let index = 0; index < 10; index += 1) {
      act(() => { bump(); });
    }
    const rerenderMs = performance.now() - rerenderStart;

    console.log(
      `[timeline-perf] items=120 mount=${mountMs.toFixed(1)}ms rerender10=${rerenderMs.toFixed(1)}ms renderedComments=${renderedComments}`,
    );
    expect(screen.getByTestId('tick')).toHaveTextContent('10');
    expect(renderedComments).toBe(50);
    expect(rerenderMs).toBeLessThan(500);
  });
});
