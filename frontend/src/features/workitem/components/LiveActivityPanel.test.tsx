import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

vi.mock('../useLiveActivity', () => ({
  useLiveActivity: vi.fn(),
}));

import { useLiveActivity } from '../useLiveActivity';
import { LiveActivityPanel } from './LiveActivityPanel';
import { i18n } from '@/shared/i18n';
import type { LiveActivityAction } from '@/shared/types/workitem';

const mockUseLiveActivity = vi.mocked(useLiveActivity);

function buildAction(overrides: Partial<LiveActivityAction> = {}): LiveActivityAction {
  return {
    eventId: 'e1',
    seq: 1,
    eventTime: '2026-09-02T10:00:00Z',
    eventType: 'step.started',
    actionType: 'SDLC_STEP',
    summary: 'Starting coding implementation',
    status: 'RUNNING',
    stepId: 100,
    stepKey: 'coding',
    stepName: 'Coding implementation',
    agentId: 5,
    dispatchId: 10,
    attempt: 1,
    ...overrides,
  };
}

describe('LiveActivityPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when dispatchId is null', () => {
    mockUseLiveActivity.mockReturnValue({
      actions: [], currentAction: null, lastUpdatedAt: null, lastSeq: null,
      truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    const { container } = render(<LiveActivityPanel dispatchId={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows awaiting message when no events yet', () => {
    mockUseLiveActivity.mockReturnValue({
      actions: [], currentAction: null, lastUpdatedAt: null, lastSeq: null,
      truncated: false, awaitingRuntime: true, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByTestId('live-activity-awaiting')).toBeTruthy();
    expect(screen.getByText(/Waiting for the agent to report live activity/)).toBeTruthy();
  });

  it('shows loading spinner initially', () => {
    mockUseLiveActivity.mockReturnValue({
      actions: [], currentAction: null, lastUpdatedAt: null, lastSeq: null,
      truncated: false, awaitingRuntime: false, loading: true, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByText(/Loading live activity/)).toBeTruthy();
  });

  it('renders current action prominently', () => {
    const action = buildAction({ summary: 'Running tests' });
    mockUseLiveActivity.mockReturnValue({
      actions: [action], currentAction: action, lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 1, truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByTestId('live-activity-panel')).toBeTruthy();
    expect(screen.getByTestId('live-activity-current').textContent).toContain('Running tests');
  });

  it.each([
    ['RECOVERING', 'The executor is recovering this task'],
    ['UNKNOWN', 'Executor connection status is unavailable; waiting for recovery'],
  ] as const)('shows %s health instead of a stale running action', (runtimeState, message) => {
    const action = buildAction();
    mockUseLiveActivity.mockReturnValue({
      actions: [action], currentAction: action, lastUpdatedAt: null, lastSeq: 1,
      truncated: false, awaitingRuntime: false, loading: false, error: null,
      runtimeState,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByTestId('live-activity-current')).toBeNull();
    expect(screen.getByTestId('live-activity-timeline')).toBeTruthy();
  });

  it('shows English health without inventing a current action when history is empty', async () => {
    await act(async () => { await i18n.changeLanguage('en-US'); });
    try {
      mockUseLiveActivity.mockReturnValue({
        actions: [], currentAction: null, lastUpdatedAt: null, lastSeq: null,
        truncated: false, awaitingRuntime: true, loading: false, error: null,
        runtimeState: 'UNKNOWN',
      });
      render(<LiveActivityPanel dispatchId={10} />);
      expect(screen.getByText('Executor connection status is unavailable; waiting for recovery')).toBeTruthy();
      expect(screen.queryByText('Waiting for the agent to report live activity')).toBeNull();
    } finally {
      await act(async () => { await i18n.changeLanguage('zh-CN'); });
    }
  });

  it('renders last updated time', () => {
    const action = buildAction();
    mockUseLiveActivity.mockReturnValue({
      actions: [action], currentAction: action, lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 1, truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByTestId('live-activity-updated').textContent).toContain('Last updated');
  });

  it('renders action timeline in collapse', () => {
    const actions = [
      buildAction({ eventId: 'e1', seq: 1, summary: 'Preparing context' }),
      buildAction({ eventId: 'e2', seq: 2, summary: 'Starting coding', actionType: 'SDLC_STEP' }),
    ];
    mockUseLiveActivity.mockReturnValue({
      actions, currentAction: actions[1], lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 2, truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByText(/Recent actions \(2\)/)).toBeTruthy();
  });

  it('shows only the newest five actions while collapsed', () => {
    const actions = Array.from({ length: 7 }, (_, i) =>
      buildAction({ eventId: `e${i + 1}`, seq: i + 1, summary: `action ${i + 1}` }));
    mockUseLiveActivity.mockReturnValue({
      actions, currentAction: null, lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 7, truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    // Collapsed preview keeps the most recent five (action 3..7), never the oldest (CR-2).
    expect(screen.getByText('action 7')).toBeTruthy();
    expect(screen.getByText('action 3')).toBeTruthy();
    expect(screen.queryByText('action 2')).toBeNull();
    expect(screen.queryByText('action 1')).toBeNull();
  });

  it('distinguishes capability loading from actual invocation', () => {
    const actions = ['SKILL_LOAD', 'PLUGIN_LOAD', 'MCP_LOAD', 'SKILL', 'MCP_CALL'].map((actionType, i) =>
      buildAction({ eventId: `e${i}`, seq: i, actionType, summary: null, status: 'COMPLETED' }));
    mockUseLiveActivity.mockReturnValue({
      actions, currentAction: null, lastUpdatedAt: null, lastSeq: 4,
      truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    for (const label of ['Skill loading', 'Plugin loading', 'MCP loading', 'Skill call', 'MCP call']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it('shows truncated indicator', () => {
    const actions = Array.from({ length: 5 }, (_, i) => buildAction({ eventId: `e${i}`, seq: i }));
    mockUseLiveActivity.mockReturnValue({
      actions, currentAction: null, lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 5, truncated: true, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByText(/Trimmed/)).toBeTruthy();
  });

  it('does not keep waiting after terminal failure even if the server awaiting flag is stale', () => {
    mockUseLiveActivity.mockReturnValue({
      actions: [], currentAction: null, lastUpdatedAt: null,
      lastSeq: 0, truncated: false, awaitingRuntime: true, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} enabled={false} />);
    expect(screen.queryByTestId('live-activity-awaiting')).toBeNull();
    expect(screen.getByTestId('live-activity-empty')).toBeTruthy();
  });

  it('does not show awaiting for completed dispatch with history', () => {
    const actions = [buildAction({ status: 'COMPLETED', summary: 'Execution completed' })];
    mockUseLiveActivity.mockReturnValue({
      actions, currentAction: null, lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 1, truncated: false, awaitingRuntime: false, loading: false, error: null,
    });
    render(<LiveActivityPanel dispatchId={10} enabled={false} />);
    expect(screen.queryByTestId('live-activity-awaiting')).toBeNull();
    expect(screen.getByTestId('live-activity-panel')).toBeTruthy();
  });
  it('uses structured tool metadata in the compact headline and retains raw details and failures', () => {
    const action = buildAction({ actionType: 'MCP_CALL', summaryTarget: 'autowonder.get_dispatch_turn',
      summary: '[OUTPUT TRUNCATED] {"command":"raw diagnostic"}', status: 'FAILED' });
    mockUseLiveActivity.mockReturnValue({ actions: [action], currentAction: action,
      lastUpdatedAt: null, lastSeq: 1, truncated: false, awaitingRuntime: false, loading: false, error: null });
    const view = render(<LiveActivityPanel dispatchId={10} summaryOnly />);
    expect(screen.getByTestId('live-activity-current')).toHaveTextContent('MCP call · autowonder.get_dispatch_turn');
    expect(screen.getByTestId('live-activity-current')).not.toHaveTextContent('OUTPUT TRUNCATED');
    expect(screen.getByText('Failed')).toBeInTheDocument();
    view.rerender(<LiveActivityPanel dispatchId={10} />);
    expect(screen.getByTestId('live-activity-current')).toHaveTextContent(action.summary!);
  });

  it('keeps the compact health notice, latest action and updated stamp together', () => {
    const action = buildAction({ actionType: 'MCP_CALL', summaryTarget: 'autowonder.get_dispatch_turn', summary: 'Call trace' });
    mockUseLiveActivity.mockReturnValue({
      actions: [action], currentAction: action, lastUpdatedAt: '2026-09-02T10:00:00Z',
      lastSeq: 1, truncated: false, awaitingRuntime: false, loading: false, error: null,
      runtimeState: 'RECOVERING',
    });
    render(<LiveActivityPanel dispatchId={10} summaryOnly />);
    expect(screen.getByTestId('live-activity-health')).toHaveTextContent('The executor is recovering this task');
    expect(screen.getByTestId('live-activity-current')).toHaveTextContent('MCP call · autowonder.get_dispatch_turn');
    expect(screen.getByTestId('live-activity-updated')).toHaveTextContent('Last updated');
  });

});
