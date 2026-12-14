import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommentInteractionCard } from './CommentInteractionCard';
import { getRuntimeLog } from '../api';
import type { TimelineItem } from '@/shared/types/workitem';

vi.mock('../api', () => ({ getRuntimeLog: vi.fn() }));
const interaction: NonNullable<TimelineItem['interactions']>[number] = {
  guidanceId: 9, dispatchId: 12, targetAgentId: 20, targetAgentName: 'npm release engineer', status: 'DELIVERED',
};
const start = '2026-09-19T00:00:00Z';
const snapshot = { changed: true, lastSeq: 2, events: [
  { seq: 1, eventType: 'agent.progress', eventTime: start, detail: { message: 'Using Read', interaction: true } },
  { seq: 2, eventType: 'agent.thinking', detail: { content: 'private reasoning must not appear' } },
] };
async function flush() { await act(async () => { await Promise.resolve(); }); }
describe('comment execution activity', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(start)); vi.mocked(getRuntimeLog).mockReset(); vi.mocked(getRuntimeLog).mockResolvedValue(snapshot as never); });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it('shows real activity, retains unchanged snapshots, and stops polling after completion', async () => {
    const { rerender, unmount } = render(<CommentInteractionCard interaction={interaction} createdAt={start} />);
    await flush();
    expect(screen.getAllByText('Using Read').length).toBeGreaterThan(0);
    expect(screen.queryByText(/private reasoning/)).not.toBeInTheDocument();
    vi.mocked(getRuntimeLog).mockResolvedValue({ changed: false, lastSeq: 2, events: [] } as never);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(getRuntimeLog).toHaveBeenLastCalledWith(12, 2, expect.any(AbortSignal));
    expect(screen.getAllByText('Using Read').length).toBeGreaterThan(0);
    rerender(<CommentInteractionCard interaction={{ ...interaction, status: 'APPLIED', replyContent: 'Published', repliedAt: start }} createdAt={start} />);
    await flush();
    const calls = vi.mocked(getRuntimeLog).mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(getRuntimeLog).toHaveBeenCalledTimes(calls);
    expect(screen.getByText('Published')).toBeInTheDocument();
    unmount();
  });

  it('displays actual provider error even when a reply is present, preserving lines and redacting credentials', async () => {
    const error = 'qoder response timeout after 30s\nprovider=qodercn exit code 1\nAuthorization: Bearer secret-test-token';
    render(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED', error, replyContent: 'Query not completed' }} createdAt={start} />);
    await flush();
    expect(screen.getByText('Reply failed')).toBeInTheDocument();
    expect(screen.getByTestId('comment-provider-error').textContent).toContain('qoder response timeout after 30s\nprovider=qodercn exit code 1');
    expect(screen.queryByText(/secret-test-token/)).not.toBeInTheDocument();
    expect(screen.getByText('Query not completed')).toBeInTheDocument();
  });

  it('fetches completed history only on request and never invents missing errors', async () => {
    const { rerender } = render(<CommentInteractionCard interaction={{ ...interaction, status: 'APPLIED', replyContent: 'Done' }} createdAt={start} />);
    expect(getRuntimeLog).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Expand execution records/ }));
    await flush();
    expect(getRuntimeLog).toHaveBeenCalledTimes(1);
    rerender(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED' }} createdAt={start} />);
    await flush();
    expect(screen.getByText(/No underlying error was received/)).toBeInTheDocument();
    expect(screen.queryByText(/qoder response timeout/)).not.toBeInTheDocument();
  });

  it('keeps reported provider diagnostics separate from a log loading failure', async () => {
    vi.mocked(getRuntimeLog).mockRejectedValue(new Error('HTTP 503'));
    render(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED', error: 'quota exceeded: qoder' }} createdAt={start} />);
    await flush();
    expect(screen.getByTestId('comment-provider-error')).toHaveTextContent('quota exceeded: qoder');
    expect(screen.getByText(/Execution records are temporarily unavailable/)).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(9000); });
    expect(getRuntimeLog).toHaveBeenCalledTimes(1);
  });

  it('supplements a generic error with the actual turn failure event', async () => {
    vi.mocked(getRuntimeLog).mockResolvedValue({ ...snapshot, events: [
      { eventType: 'session.failed', detail: { errorMessage: 'qodercn cli exited: insufficient credits' } },
    ] } as never);
    render(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED', error: 'Query failed' }} createdAt={start} />);
    await flush();
    expect(screen.getByTestId('comment-provider-error')).toHaveTextContent('qodercn cli exited: insufficient credits');
  });

  it('stops polling on a dispatch terminal event before the parent timeline catches up', async () => {
    vi.mocked(getRuntimeLog).mockResolvedValue({ ...snapshot, events: [
      { eventType: 'dispatch.failed', eventTime: start, detail: { error: 'qoder response timeout' } },
    ] } as never);
    render(<CommentInteractionCard interaction={interaction} createdAt={start} />);
    await flush();
    const calls = vi.mocked(getRuntimeLog).mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(getRuntimeLog).toHaveBeenCalledTimes(calls);
    expect(screen.getByText('Reply failed')).toBeInTheDocument();
  });

  it('reloads final diagnostics when an expanded inactive interaction becomes failed', async () => {
    const { rerender } = render(<CommentInteractionCard interaction={{ ...interaction, status: 'APPLIED', replyContent: 'Reply' }} createdAt={start} />);
    fireEvent.click(screen.getByRole('button', { name: /Expand execution records/ }));
    await flush();
    vi.mocked(getRuntimeLog).mockResolvedValue({ ...snapshot, events: [
      { eventType: 'session.failed', detail: { error: 'qoder response timeout' } },
    ] } as never);
    rerender(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED' }} createdAt={start} />);
    await flush();
    expect(screen.getByTestId('comment-provider-error')).toHaveTextContent('qoder response timeout');
  });

  it('aborts the active request on cancellation and preserves the reader scroll position', async () => {
    const { rerender } = render(<CommentInteractionCard interaction={interaction} createdAt={start} />);
    await flush();
    const viewport = screen.getByLabelText('Execution activity log');
    Object.defineProperties(viewport, { scrollHeight: { value: 600, configurable: true }, clientHeight: { value: 132, configurable: true } });
    viewport.scrollTop = 100;
    fireEvent.scroll(viewport);
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(viewport.scrollTop).toBe(100);
    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
    expect(viewport.scrollTop).toBe(600);
    const signal = vi.mocked(getRuntimeLog).mock.calls[0][2];
    rerender(<CommentInteractionCard interaction={{ ...interaction, status: 'CANCELED' }} createdAt={start} />);
    expect(signal?.aborted).toBe(true);
    const calls = vi.mocked(getRuntimeLog).mock.calls.length;
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(getRuntimeLog).toHaveBeenCalledTimes(calls);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  it('shows every failed round instead of only the final error text', async () => {
    const wrapped = 'workflow routing preflight failed: qoder semantic inactivity timeout after 10m0s';
    vi.mocked(getRuntimeLog).mockResolvedValue({ ...snapshot, events: [
      { eventType: 'llm.failed', eventTime: start, detail: { failureHistory: { rounds: [
        { attemptIndex: 1, phase: 'routing_preflight', provider: 'qoder', model: 'dmodel', status: 'failed',
          error: 'qoder turn failed: RESOURCE_LIMIT 10605 model_queued Queuing failed' },
      ] } } },
      { eventType: 'dispatch.failed', eventTime: start, detail: { error: wrapped, failureHistory: { rounds: [
        { attemptIndex: 1, phase: 'routing_preflight', provider: 'qoder', model: 'dmodel', status: 'failed',
          error: 'qoder turn failed: RESOURCE_LIMIT 10605 model_queued Queuing failed',
          diagnostics: [{ source: 'provider_log', code: '10605', subCode: 'model_queued',
            businessCode: 'RESOURCE_LIMIT', message: 'Queuing failed', occurrences: 2,
            requestId: 'f203f510-c793-4e82-b64d-18c879abb08c' }] },
        { attemptIndex: 2, phase: 'routing_preflight', provider: 'qoder', model: 'dmodel', status: 'failed',
          error: 'qoder semantic inactivity timeout after 10m0s' },
      ] } } },
    ] } as never);
    render(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED', error: wrapped }} createdAt={start} />);
    await flush();
    const panel = screen.getByTestId('comment-provider-error');
    expect(panel.tagName).toBe('SECTION');
    expect(within(panel).getByTestId('failure-history-summary')).toHaveTextContent(wrapped);
    expect(within(panel).getByText('2 failed rounds')).toBeInTheDocument();
    expect(within(panel).getByTestId('failure-history-round-error-1')).toHaveTextContent('RESOURCE_LIMIT 10605 model_queued Queuing failed');
    expect(within(panel).getByTestId('failure-history-round-error-2')).toHaveTextContent('semantic inactivity timeout after 10m0s');
    fireEvent.click(within(panel).getByRole('button', { name: 'Expand failure details of round 1' }));
    expect(within(panel).getByText('Repeated 2 times')).toBeInTheDocument();
  });

  it('degrades to the flat legacy error text when events carry no history', async () => {
    vi.mocked(getRuntimeLog).mockResolvedValue({ ...snapshot, events: [
      { eventType: 'dispatch.failed', eventTime: start, detail: { error: 'qoder response timeout' } },
    ] } as never);
    render(<CommentInteractionCard interaction={{ ...interaction, status: 'FAILED', error: 'Query failed' }} createdAt={start} />);
    await flush();
    const legacy = screen.getByTestId('comment-provider-error');
    expect(legacy.tagName).toBe('PRE');
    expect(legacy).toHaveTextContent('Query failed');
    expect(legacy).toHaveTextContent('qoder response timeout');
    expect(screen.queryByText('Failure history')).not.toBeInTheDocument();
  });

  it('keeps the ending state and the activity log until the executor confirms the stop', async () => {
    const { rerender } = render(<CommentInteractionCard interaction={interaction} createdAt={start} />);
    await flush();
    rerender(<CommentInteractionCard createdAt={start}
      interaction={{ ...interaction, status: 'CANCELED', executionStatus: 'PAUSING', cancelRequested: true }} />);
    await flush();

    expect(screen.getByText('Ending')).toBeInTheDocument();
    expect(screen.getByText('End requested; awaiting executor stop confirmation')).toBeInTheDocument();
    expect(screen.getByLabelText('Execution activity log')).toBeInTheDocument();
  });

  it('does not report an unconfirmed stop while a normal cancel only waits for the executor', async () => {
    render(<CommentInteractionCard createdAt={start}
      interaction={{ ...interaction, status: 'CANCELED', executionStatus: 'PAUSING',
        cancelRequested: true, stopPending: true }} />);
    await flush();

    expect(screen.getByText('Ending')).toBeInTheDocument();
    expect(screen.getByText('End requested; awaiting executor stop confirmation')).toBeInTheDocument();
    expect(screen.queryByText('Platform ended this execution; the executor stop is unconfirmed')).not.toBeInTheDocument();
  });

  it('surfaces an unconfirmed executor stop after the platform ends the interaction', async () => {
    render(<CommentInteractionCard createdAt={start} interaction={{ ...interaction, status: 'CANCELED',
      executionStatus: 'CANCELED', cancelRequested: true, stopPending: true }} />);
    await flush();

    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText('Platform ended this execution; the executor stop is unconfirmed')).toBeInTheDocument();
    expect(screen.queryByText('Ending')).not.toBeInTheDocument();
  });

  it('renders the interaction action slot supplied by the page', async () => {
    render(<CommentInteractionCard interaction={interaction} createdAt={start}
      actions={<button type="button">End this execution</button>} />);
    await flush();

    expect(screen.getByRole('button', { name: 'End this execution' })).toBeInTheDocument();
  });

  it('shows the ended and awaiting-sync copy when the interaction has neither reply nor execution status', async () => {
    render(<CommentInteractionCard interaction={{ ...interaction, status: 'APPLIED' }} createdAt={start} />);
    await flush();

    expect(screen.getByText('Waiting for reply sync')).toBeInTheDocument();
    expect(screen.getByText('Execution ended; waiting for reply sync')).toBeInTheDocument();
  });
});

describe('long reply whole-card collapse', () => {
  afterEach(() => { cleanup(); });

  it('folds a long replied interaction to the header row and restores it on toggle', () => {
    // jsdom has no layout and scrollHeight is always 0; stub the getter to simulate an over-height reply body.
    const heightSpy = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(600);
    const longReply = Array.from({ length: 60 }, (_, line) => `Reply body line ${line + 1}, long enough to exceed the height limit.`).join('\n\n');
    const { unmount } = render(<CommentInteractionCard
      interaction={{ ...interaction, status: 'APPLIED', replyContent: longReply, repliedAt: start }}
      createdAt={start} />);

    expect(screen.getByRole('button', { name: 'Expand reply' })).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.aw-comment-answer')).toBeNull();
    expect(screen.queryByText('Reply complete')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Expand reply' }));
    expect(screen.getByRole('button', { name: 'Collapse reply' })).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('.aw-comment-answer')).not.toBeNull();
    expect(screen.getByText('Reply complete')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse reply' }));
    expect(screen.getByRole('button', { name: 'Expand reply' })).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('.aw-comment-answer')).toBeNull();

    unmount();
    heightSpy.mockRestore();
  });

  it('keeps short replies unfolded without a fold control', () => {
    render(<CommentInteractionCard
      interaction={{ ...interaction, status: 'APPLIED', replyContent: 'Done', repliedAt: start }}
      createdAt={start} />);

    expect(screen.queryByRole('button', { name: 'Expand reply' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Collapse reply' })).not.toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
  });
});
