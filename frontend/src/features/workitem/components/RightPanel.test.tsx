import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { RightPanel } from './RightPanel';
import { useAuthStore } from '@/shared/auth/store';

vi.mock('../clarification/WorkitemClarificationPanel', () => ({
  WorkitemClarificationPanel: ({
    onAgentConfirmed,
    fullscreen,
    initialAgentId,
    initialConversationId,
    onContextChange,
    headerPrefix,
    headerSuffix,
  }: {
    onAgentConfirmed?: () => void;
    fullscreen?: boolean;
    initialAgentId?: number | null;
    initialConversationId?: number | null;
    onContextChange?: (context: {
      agentId?: number | null;
      conversationId?: number | null;
    }) => void;
    headerPrefix?: ReactNode;
    headerSuffix?: ReactNode;
  }) => (
    <div
      data-testid="clarification-panel-stub"
      data-fullscreen={fullscreen ? 'true' : 'false'}
      data-initial-agent={initialAgentId == null ? '' : String(initialAgentId)}
      data-initial-conversation={initialConversationId == null ? '' : String(initialConversationId)}
    >
      {headerPrefix}
      {headerSuffix}
      <button type="button" onClick={() => onAgentConfirmed?.()}>stub-confirm-agent</button>
      <button type="button" onClick={() => onContextChange?.({ agentId: 42, conversationId: 101 })}>
        stub-report-context
      </button>
    </div>
  ),
}));

// jsdom has no PointerEvent constructor and fireEvent.pointer* loses coordinates; derive pointer events from MouseEvent
function firePointer(type: 'pointerdown' | 'pointermove' | 'pointerup', target: HTMLElement, coords: { clientX?: number; clientY?: number } = {}) {
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, ...coords }));
}

function renderPanel(props: Partial<Parameters<typeof RightPanel>[0]> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return { queryClient, ...render(
    <MemoryRouter><QueryClientProvider client={queryClient}>
      <RightPanel
        workitemId="1"
        participants={[]}
        steps={[]}
        artifacts={[]}
        {...props}
      />
    </QueryClientProvider></MemoryRouter>,
  ) };
}

async function enterClarifyMode() {
  await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));
  const box = await screen.findByTestId('clarify-resize-box');
  vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({ width: 400, height: 500 } as DOMRect);
  vi.spyOn(box.parentElement!, 'getBoundingClientRect').mockReturnValue({ height: 900 } as DOMRect);
  return box;
}

describe('RightPanel resize handles', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = vi.fn();
    }
  });

  it('does not render resize handles in progress mode', () => {
    renderPanel();

    expect(screen.getByRole('button', { name: /AI clarification/ })).toBeInTheDocument();
    expect(screen.queryByTestId('resize-handle-horizontal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('resize-handle-vertical')).not.toBeInTheDocument();
  });

  it('renders only the height resize handle in clarify mode; the width handle lives at page container level', async () => {
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));

    expect(await screen.findByTestId('clarification-panel-stub')).toBeInTheDocument();
    expect(screen.queryByTestId('resize-handle-horizontal')).not.toBeInTheDocument();
    expect(screen.getByTestId('resize-handle-vertical')).toBeInTheDocument();
    // Bottom-anchored: when shrinking, the bottom edge stays put and the top edge moves down
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('margin-top: auto');
  });

  it('adjusts and clamps the clarify panel height while dragging the top-edge handle', async () => {
    renderPanel();
    const box = await enterClarifyMode();

    const heightHandle = screen.getByTestId('resize-handle-vertical');
    firePointer('pointerdown', heightHandle, { clientX: 100, clientY: 300 });
    firePointer('pointermove', heightHandle, { clientX: 100, clientY: 100 });
    // Drag up 200px: 500 + 200, without exceeding the content area's full height of 900px
    expect(box.style.height).toBe('700px');
    firePointer('pointermove', heightHandle, { clientX: 100, clientY: 800 });
    // Dragging out of range clamps to the 280px minimum
    expect(box.style.height).toBe('280px');
    firePointer('pointerup', heightHandle, { clientX: 100, clientY: 800 });
  });

  it('restores default size after returning to progress mode and re-entering clarify', async () => {
    const onModeChange = vi.fn();
    renderPanel({ onModeChange });
    const box = await enterClarifyMode();

    const heightHandle = screen.getByTestId('resize-handle-vertical');
    firePointer('pointerdown', heightHandle, { clientX: 100, clientY: 300 });
    firePointer('pointermove', heightHandle, { clientX: 100, clientY: 100 });
    expect(box.style.height).toBe('700px');
    firePointer('pointerup', heightHandle, { clientX: 100, clientY: 100 });
    expect(onModeChange).toHaveBeenLastCalledWith('clarify');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByTestId('resize-handle-vertical')).not.toBeInTheDocument();
    expect(screen.queryByTestId('clarify-resize-box')).not.toBeInTheDocument();
    expect(onModeChange).toHaveBeenLastCalledWith('progress');

    await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));
    const reopened = await screen.findByTestId('clarify-resize-box');
    expect(reopened.style.width).toBe('100%');
    expect(reopened.style.height).toBe('100%');
  });

  it('paints the clarify container on the theme surface in both docked and fullscreen layouts', async () => {
    renderPanel();
    const box = await enterClarifyMode();

    // SSR preserves CSS variables before jsdom's CSSOM drops them.
    for (const initialFullscreen of [false, true]) {
      const client = new QueryClient();
      const html = renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={client}>
        <RightPanel workitemId="1" participants={[]} steps={[]} artifacts={[]} initialMode="clarify" initialFullscreen={initialFullscreen} />
      </QueryClientProvider></MemoryRouter>);
      const container = html.match(/<div[^>]*data-testid="clarify-resize-box"[^>]*>/)?.[0];
      expect(container).toContain('background-color:var(--aw-panel)');
      expect(container).toContain(`position:${initialFullscreen ? 'fixed' : 'relative'}`);
      client.clear();
    }
    expect(box).toHaveStyle({ position: 'relative' });

    await userEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle({
      position: 'fixed',
    });
  });
});

it('replaces recovery diagnostics rather than accumulating them while switching executions and refreshing data', async () => {
  const progress = { steps: [], agents: [{ agentId: 41, agentName: 'RD', status: 'paused' as const, durationMs: null, steps: [] }],
    executions: [301, 302].map(dispatchId => ({ dispatchId, agentId: 41,
      agentName: 'RD', executorName: null, status: 'PAUSED', startedAt: null, durationMs: null })) };
  let reads = 0;
  server.use(http.get('/api/dispatches/:dispatchId/runtime-trace/events/window', () => HttpResponse.json({ success: true, code: '0', data: { events: [], changed: false } })),
  http.get('/api/workitems/1/recovery', () => { reads++; return HttpResponse.json({ success: true, code: '0', data: {
    closed: false, restarts: [], executions: [301, 302].map(dispatchId => ({ dispatchId, agentId: 41,
      attempt: 6, status: 'PAUSED', error: `recovery-${dispatchId}`, recovery: {} })),
  } }); }));
  const timeline = [301, 302].map(dispatchId => ({ id: dispatchId, type: 'system' as const,
    authorId: null, authorName: null, authorType: 'SYSTEM', isAgent: false, content: '', gmtCreate: '2026-10-21T04:00:00Z',
    executionControl: { action: 'PAUSE', phase: 'CONFIRMED', dispatchId },
  }));
  const { queryClient } = renderPanel({ progress, timeline });
  await userEvent.click(screen.getAllByTestId('delivery-agent-row')[0]);
  const workbench = await screen.findByTestId('delivery-workbench');
  await waitFor(() => expect(within(workbench).getByText('recovery-302')).toBeVisible());
  // Each group shows only the most recent run by default; earlier executions must be expanded first (the expanded state persists after returning to the current execution)
  await userEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
  for (let i = 0; i < 3; i++) {
    await userEvent.click(within(workbench).getByRole('button', { name: /Dispatch 301/ }));
    await waitFor(() => expect(within(workbench).getByText('recovery-301')).toBeVisible());
    expect(within(workbench).queryByText('recovery-302')).not.toBeInTheDocument();
    await userEvent.click(within(workbench).getByRole('button', { name: 'Return to current execution' }));
    await waitFor(() => expect(within(workbench).getByText('recovery-302')).toBeVisible());
    expect(within(workbench).queryByText('recovery-301')).not.toBeInTheDocument();
    await userEvent.click(within(workbench).getByRole('tab', { name: 'Control history' }));
    expect(within(workbench).getByTestId('execution-control-timeline-302')).toBeVisible();
    expect(within(workbench).queryByTestId('execution-control-timeline-301')).not.toBeInTheDocument();
    await act(() => queryClient.invalidateQueries({ queryKey: ['workitem-recovery', '1'] }));
    expect(within(workbench).getAllByText('recovery-302')).toHaveLength(1);
  }
  expect(reads).toBeGreaterThanOrEqual(4);
});

describe('RightPanel clarify fullscreen', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = vi.fn();
    }
  });

  it('uses platform button styles and merges the fullscreen title into the panel header row', async () => {
    renderPanel();
    await enterClarifyMode();

    const backButton = screen.getByRole('button', { name: 'Back' });
    const fullscreenButton = screen.getByRole('button', { name: 'Fullscreen' });
    // 05d: the header "Back/Fullscreen" buttons are unified as platform text icon buttons (type="text" + aw-cl-icon-btn), without text
    expect(backButton).toHaveClass('ant-btn-text', 'aw-cl-icon-btn', 'aw-cl-back');
    expect(fullscreenButton).toHaveClass('ant-btn-text', 'aw-cl-icon-btn');
    expect(backButton).toHaveTextContent('');
    expect(fullscreenButton).toHaveTextContent('');

    await userEvent.click(fullscreenButton);
    const box = screen.getByTestId('clarify-resize-box');
    expect(box).toHaveStyle({ position: 'fixed', zIndex: 1000 });
    expect(screen.queryByTestId('resize-handle-vertical')).not.toBeInTheDocument();

    // In fullscreen the outer separate header row is no longer rendered and the title is hidden: "Back/Exit fullscreen" merge into the panel header row
    expect(screen.queryByText('Requirement clarification')).not.toBeInTheDocument();
    const exitFullscreenButton = screen.getByRole('button', { name: 'Exit fullscreen' });
    expect(exitFullscreenButton.parentElement).toBe(screen.getByTestId('clarification-panel-stub'));
    expect(exitFullscreenButton).toHaveClass('ant-btn-text', 'aw-cl-icon-btn');
    expect(exitFullscreenButton).toHaveTextContent('');
    await userEvent.click(exitFullscreenButton);
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');
    expect(screen.getByTestId('resize-handle-vertical')).toBeInTheDocument();
    expect(screen.queryByText('Requirement clarification')).not.toBeInTheDocument();
  });

  it('exits fullscreen with the Escape key', async () => {
    renderPanel();
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');

    fireEvent.keyDown(window, { key: 'Escape' });
    const box = screen.getByTestId('clarify-resize-box');
    expect(box).toHaveStyle('position: relative');
    expect(screen.getByTestId('resize-handle-vertical')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
  });

  it('resets fullscreen state after returning to progress mode and re-entering clarify', async () => {
    renderPanel();
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));
    const reopened = await screen.findByTestId('clarify-resize-box');
    expect(reopened).toHaveStyle('position: relative');
    expect(screen.getByTestId('resize-handle-vertical')).toBeInTheDocument();
  });

  it('enters fullscreen automatically once the panel reports a confirmed agent', async () => {
    renderPanel();
    await enterClarifyMode();

    // Before picking an agent it is the normal right panel
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));

    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle({ position: 'fixed', zIndex: 1000 });
    expect(screen.queryByTestId('resize-handle-vertical')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeInTheDocument();

    // Re-reporting (e.g. picking an agent again after "switch agent") should idempotently keep fullscreen instead of switching away
    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');
  });

  it('still allows exiting fullscreen after it was entered automatically', async () => {
    renderPanel();
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');
  });

  it('does not re-enter fullscreen when the panel re-reports a confirmed agent after the user pressed Escape', async () => {
    renderPanel();
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');

    // The user deliberately exited fullscreen and wants the narrow panel back
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');

    // Re-picking the agent (or the URL restore settling) makes the panel's derived identity pass through null once and be re-established;
    // the internal guard resets and reports again; at that point the user must not be yanked back into the fullscreen they just deliberately exited
    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');
    expect(screen.getByTestId('resize-handle-vertical')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeInTheDocument();
  });

  it('forgets the deliberate exit after leaving and re-entering clarify mode', async () => {
    renderPanel();
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));
    const reopened = await screen.findByTestId('clarify-resize-box');
    expect(reopened).toHaveStyle('position: relative');

    // The exit intent is only valid within this clarification session; re-entering should auto-fullscreen again
    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');
  });

  it('still enters fullscreen when the user clicks the toggle after a deliberate Escape exit', async () => {
    renderPanel();
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: relative');

    await userEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle({ position: 'fixed', zIndex: 1000 });
  });

  it('re-enters fullscreen automatically after returning to progress and picking an agent again', async () => {
    renderPanel();
    await enterClarifyMode();
    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));
    const reopened = await screen.findByTestId('clarify-resize-box');
    // Fullscreen state is reset on re-entry
    expect(reopened).toHaveStyle('position: relative');

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');
  });

  it('tells the clarification panel whether it is rendered fullscreen', async () => {
    renderPanel();
    await enterClarifyMode();

    expect(screen.getByTestId('clarification-panel-stub')).toHaveAttribute('data-fullscreen', 'false');

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(screen.getByTestId('clarification-panel-stub')).toHaveAttribute('data-fullscreen', 'true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('clarification-panel-stub')).toHaveAttribute('data-fullscreen', 'false');
  });
});

describe('RightPanel refresh restore (Work item 53035)', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = vi.fn();
    }
  });

  it('opens straight into fullscreen clarify when the URL says so', async () => {
    // After a refresh the page must land on the fullscreen clarification view, not return to progress first and make the user click twice
    renderPanel({ initialMode: 'clarify', initialFullscreen: true });

    const box = await screen.findByTestId('clarify-resize-box');
    expect(box).toHaveStyle({ position: 'fixed', zIndex: 1000 });
    expect(screen.queryByTestId('resize-handle-vertical')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Exit fullscreen' })).toBeInTheDocument();
    expect(screen.getByTestId('clarification-panel-stub')).toHaveAttribute('data-fullscreen', 'true');
  });

  it('opens into docked clarify when the URL restores clarify without fullscreen', async () => {
    renderPanel({ initialMode: 'clarify' });

    const box = await screen.findByTestId('clarify-resize-box');
    expect(box).toHaveStyle('position: relative');
    expect(screen.getByTestId('resize-handle-vertical')).toBeInTheDocument();
    expect(screen.getByTestId('clarification-panel-stub')).toHaveAttribute('data-fullscreen', 'false');
  });

  it('stays on the progress panel when nothing is restored', () => {
    renderPanel({ initialMode: 'progress', initialFullscreen: false });

    expect(screen.getByRole('button', { name: /AI clarification/ })).toBeInTheDocument();
    expect(screen.queryByTestId('clarify-resize-box')).not.toBeInTheDocument();
  });

  it('ignores a restored fullscreen flag while in progress mode', () => {
    // writeClarifyView wipes fullscreen under progress; this guards the same contract on the component side
    renderPanel({ initialMode: 'progress', initialFullscreen: true });

    expect(screen.queryByTestId('clarify-resize-box')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /AI clarification/ })).toBeInTheDocument();
  });

  it('passes the restored agent and conversation down to the panel', async () => {
    renderPanel({
      initialMode: 'clarify',
      clarifyContext: { agentId: 42, conversationId: 101 },
    });

    const stub = await screen.findByTestId('clarification-panel-stub');
    expect(stub).toHaveAttribute('data-initial-agent', '42');
    expect(stub).toHaveAttribute('data-initial-conversation', '101');
  });

  it('hands the panel empty restore ids when the URL carries none', async () => {
    renderPanel({ initialMode: 'clarify' });

    const stub = await screen.findByTestId('clarification-panel-stub');
    expect(stub).toHaveAttribute('data-initial-agent', '');
    expect(stub).toHaveAttribute('data-initial-conversation', '');
  });

  it('reports every fullscreen transition upward so the page can write it to the URL', async () => {
    const onFullscreenChange = vi.fn();
    renderPanel({ onFullscreenChange });
    await enterClarifyMode();
    expect(onFullscreenChange).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);

    await userEvent.click(screen.getByRole('button', { name: 'Exit fullscreen' }));
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);

    await userEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);
  });

  it('reports the automatic fullscreen entry upward as well', async () => {
    // If the automatic fullscreen after picking an agent is not reported, a refresh degrades back to the narrow panel
    const onFullscreenChange = vi.fn();
    renderPanel({ onFullscreenChange });
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));

    expect(screen.getByTestId('clarify-resize-box')).toHaveStyle('position: fixed');
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);
  });

  it('does not report fullscreen again after the user deliberately exited', async () => {
    const onFullscreenChange = vi.fn();
    renderPanel({ onFullscreenChange });
    await enterClarifyMode();

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(onFullscreenChange).toHaveBeenLastCalledWith(true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onFullscreenChange).toHaveBeenLastCalledWith(false);
    const callsAfterExit = onFullscreenChange.mock.calls.length;

    await userEvent.click(screen.getByRole('button', { name: 'stub-confirm-agent' }));
    expect(onFullscreenChange).toHaveBeenCalledTimes(callsAfterExit);
  });

  it('forwards panel context changes upward', async () => {
    const onClarifyContextChange = vi.fn();
    renderPanel({ initialMode: 'clarify', onClarifyContextChange });

    await userEvent.click(await screen.findByRole('button', { name: 'stub-report-context' }));

    expect(onClarifyContextChange).toHaveBeenCalledWith({ agentId: 42, conversationId: 101 });
  });

  it('reports progress mode without a separate fullscreen reset', async () => {
    // When returning to progress the page wipes fullscreen/agent/conversation in one go via mode=progress;
    // emitting one more onFullscreenChange(false) would only cause an extra URL write round
    const onModeChange = vi.fn();
    const onFullscreenChange = vi.fn();
    renderPanel({ initialMode: 'clarify', initialFullscreen: true, onModeChange, onFullscreenChange });

    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));

    expect(onModeChange).toHaveBeenLastCalledWith('progress');
    expect(onFullscreenChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('clarify-resize-box')).not.toBeInTheDocument();
  });
});

describe('RightPanel page-driven mode switch (Work item 53315)', () => {
  type PanelProps = Parameters<typeof RightPanel>[0];

  /** The page-level entry drives the panel by changing the URL (initialMode), so it must be rerenderable with the same provider. */
  function renderPanelRerenderable(initialProps: Partial<PanelProps> = {}) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const baseProps: PanelProps = {
      workitemId: '1', participants: [], steps: [], artifacts: [], ...initialProps,
    };
    const renderWith = (props: PanelProps) => (
      <MemoryRouter><QueryClientProvider client={queryClient}>
        <RightPanel {...props} />
      </QueryClientProvider></MemoryRouter>
    );
    const view = render(renderWith(baseProps));
    return {
      ...view,
      rerenderWith: (patch: Partial<PanelProps>) => view.rerender(renderWith({ ...baseProps, ...patch })),
    };
  }

  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('follows the page into clarify mode after mount', async () => {
    // Confirming the clarification guide before "Start delivery" only changes the URL; the panel mounted before that click and must follow the switch
    const panel = renderPanelRerenderable({ initialMode: 'progress' });
    expect(screen.getByRole('button', { name: /AI clarification/ })).toBeInTheDocument();

    panel.rerenderWith({ initialMode: 'clarify' });

    expect(await screen.findByTestId('clarify-resize-box')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back' })).toBeInTheDocument();
  });

  it('leaves clarify and drops fullscreen when the page drives it back to progress', async () => {
    const panel = renderPanelRerenderable({ initialMode: 'clarify', initialFullscreen: true });
    expect(await screen.findByTestId('clarify-resize-box')).toHaveStyle({ position: 'fixed' });

    panel.rerenderWith({ initialMode: 'progress', initialFullscreen: false });

    expect(screen.queryByTestId('clarify-resize-box')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /AI clarification/ })).toBeInTheDocument();
  });

  it('keeps an internally entered clarify mode when the caller never reports mode changes', async () => {
    // The regression the ref guard must hold: for callers that never wire onModeChange, initialMode never changes;
    // comparing against mode would yank the user from clarify back to progress on the next rerender
    const panel = renderPanelRerenderable();

    await userEvent.click(screen.getByRole('button', { name: /AI clarification/ }));
    expect(await screen.findByTestId('clarify-resize-box')).toBeInTheDocument();

    panel.rerenderWith({ stepsLoading: true });

    expect(screen.getByTestId('clarify-resize-box')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /AI clarification/ })).not.toBeInTheDocument();
  });
});

// The detail page right panel is responsible for assembling WatcherList; previously no assertion proved it really mounts and
// fetches watchers for the panel's workitemId; this uses the real useWatchers (hooks not mocked) to verify the assembly chain.
describe('RightPanel watcher list assembly', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('renders the watcher list and fetches data for the panel workitemId', async () => {
    const requested: string[] = [];
    server.use(
      http.get('/api/workitems/:workitemId/watchers', ({ params }) => {
        requested.push(String(params.workitemId));
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [
            { userId: 200, name: 'Lin Yi', displayId: '20000', role: 'HUMAN', roleName: 'Watcher', isAgent: false, online: false, status: '0' },
          ],
        });
      }),
    );

    renderPanel({ workitemId: '77', progress: { agents: [], steps: [], workflowPlan: { revision: 2, targetStepId: 'qa', steps: [] } } });
    const taskInfo = screen.getByRole('button', { name: 'Task information' });
    expect(taskInfo).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('workitem-watcher-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workflow-plan-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('delivery-progress-card')).toBeInTheDocument();
    await userEvent.click(taskInfo);
    expect(taskInfo).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByTestId('workflow-plan-card')).toHaveLength(1);

    expect(await screen.findByTestId('workitem-watcher-list')).toBeInTheDocument();
    await waitFor(() => expect(requested).toContain('77'));
    expect(screen.getByText('Lin Yi')).toBeInTheDocument();
  });
});

describe('delivery progress failures', () => {
  it('shows a retry action after an initial failure', () => {
    const retry = vi.fn();
    renderPanel({ progressError: true, onRetryProgress: retry });
    expect(screen.getByText('Unable to load delivery progress. Please try again later.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('explains that cached progress is stale after a refresh failure', () => {
    renderPanel({ progressError: true, progress: { steps: [], agents: [] } });
    expect(screen.getByText('Unable to refresh delivery progress. Showing the last successfully loaded data.')).toBeInTheDocument();
    expect(screen.getByTestId('delivery-progress-card')).toBeInTheDocument();
  });
});
