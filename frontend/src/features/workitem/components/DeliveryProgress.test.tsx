import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import * as workitemApi from '../api';
import { ExecutionControlTimeline } from './ExecutionControlTimeline';
import { DeliveryProgress, formatDuration, convergeStepsForTerminalStatus } from './DeliveryProgress';
import type { Artifact, DeliveryProgress as DeliveryProgressModel, DeliveryStep, DispatchAttempt, RuntimeTrace, RuntimeTraceTokenUsage } from '@/shared/types/workitem';

const traceFixture = (dispatchId: number, usage: Partial<RuntimeTraceTokenUsage> = {}): RuntimeTrace => ({
  schemaVersion: 'autowonder.runtime-trace.v2', dispatchId, runtimeId: null, provider: 'qoder', source: 'LIVE',
  changed: true, lastSeq: 0, events: [], sessions: [],
  tokenUsage: { available: false, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, ...usage },
});

beforeEach(() => {
  // ResizeObserver is a browser API missing only in jsdom; keep the stub test-local.
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  server.use(http.get('/api/dispatches/:dispatchId/runtime-trace', ({ params }) => HttpResponse.json({ success: true, code: '0', data: traceFixture(Number(params.dispatchId)) })));
  server.use(http.get('/api/dispatches/:dispatchId/runtime-trace/events', ({ params }) => HttpResponse.json({ success: true, code: '0', data: { dispatchId: Number(params.dispatchId), events: [], changed: true } })));
  server.use(http.get('/api/dispatches/:dispatchId/runtime-trace/events/window', ({ params }) => HttpResponse.json({ success: true, code: '0', data: { dispatchId: Number(params.dispatchId), events: [], changed: true } })));
  server.use(http.get('/api/dispatches/:dispatchId/runtime-trace/activities', ({ params }) => HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    traceId: null,
    data: { dispatchId: Number(params.dispatchId), activities: [] },
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// The live activity panel subscribes to the realtime transport for active agents; stub it so
// renders do not open an unhandled /ws connection under msw's onUnhandledRequest:'error'.
vi.mock('@/shared/realtime/useRealtime', () => ({ useRealtime: () => undefined }));

// New delivery rail: workbench entries converge into the agent row and "View execution" inside the execution card; no more full-width primary button at the bottom.
const openWorkbench = async (): Promise<HTMLElement> => {
  const rail = screen.getByTestId('delivery-rail');
  const row = within(rail).queryByTestId('current-agent-name')?.closest('button')
    ?? within(rail).getAllByTestId('delivery-agent-row')[0];
  fireEvent.click(row as HTMLElement);
  const workbench = await screen.findByTestId('delivery-workbench');
  fireEvent.click(within(workbench).getByRole('tab', { name: 'Terminal' }));
  return workbench;
};
// "View execution" inside the execution card jumps straight to the runtime logs by Dispatch, without going through the Execution details tab.
const openExecutionLog = async (): Promise<HTMLElement> => {
  fireEvent.click(screen.getAllByRole('button', { name: 'View execution' })[0]);
  return await screen.findByTestId('delivery-workbench');
};
const openDetails = async () => {
  const workbench = await openWorkbench();
  fireEvent.click(within(workbench).getByRole('tab', { name: 'Execution details' }));
  await waitFor(() => expect(within(workbench).getByRole('tabpanel', { name: 'Execution details' })).toBeVisible());
  return workbench;
};
const openArtifacts = async () => {
  const workbench = await openWorkbench();
  fireEvent.click(within(workbench).getByRole('tab', { name: /^Artifacts \(/ }));
  await waitFor(() => expect(within(workbench).getByRole('tabpanel', { name: /^Artifacts \(/ })).toBeVisible());
  return workbench;
};

describe('formatDuration', () => {
  it('returns empty string for null', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(undefined)).toBe('');
  });

  it('formats sub-minute durations as seconds', () => {
    expect(formatDuration(30_000)).toBe('30s');
  });

  it('formats minute durations', () => {
    expect(formatDuration(161_000)).toBe('2m 41s');
    expect(formatDuration(120_000)).toBe('2m');
  });

  it('formats hour durations', () => {
    expect(formatDuration(3_600_000)).toBe('1h');
    expect(formatDuration(3_960_000)).toBe('1h 6m');
  });
});

describe('DeliveryProgress', () => {
  it('follows the selected session in the workbench control history', async () => {
    const progress: DeliveryProgressModel = { steps: [], executions: [301, 302].map(dispatchId => ({
      dispatchId, agentId: 41, agentName: 'RD', executorName: null, status: 'PAUSED', startedAt: null, durationMs: null,
    })) };
    const items = [301, 302].map(dispatchId => ({ id: dispatchId, type: 'system' as const,
      authorId: null, authorName: null, authorType: 'SYSTEM', isAgent: false, content: '', gmtCreate: '2026-10-21T04:00:00Z',
      executionControl: { action: 'PAUSE', phase: 'CONFIRMED', dispatchId, requestedByName: `operator-${dispatchId}` },
    }));
    render(<DeliveryProgress progress={progress} renderControlTimeline={(dispatchId, compact) =>
      <ExecutionControlTimeline key={`controls-${dispatchId}`} dispatchId={dispatchId} items={items} compact={compact} />} />);
    // Control records live only in the workbench "Control history" tab, rendering the full timeline for the selected session.
    const workbench = await openWorkbench();
    // Each group shows only the latest 1 by default; earlier executions must be expanded first
    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 301/ }));
    expect(within(workbench).queryByTestId('delivery-current-execution')).not.toBeInTheDocument();
    expect(within(workbench).queryByTestId('execution-control-timeline-301')).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Control history' }));
    await waitFor(() => expect(within(workbench).getByTestId('execution-control-timeline-301')).toBeVisible());
    expect(within(workbench).getByTestId('execution-control-timeline-301')).toHaveTextContent('operator-301');
    expect(within(workbench).queryByTestId('execution-control-timeline-302')).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 302/ }));
    await waitFor(() => expect(within(workbench).getByTestId('execution-control-timeline-302')).toHaveTextContent('operator-302'));
    expect(within(workbench).queryByTestId('execution-control-timeline-301')).not.toBeInTheDocument();
  });

  it('expands only handoff and evidence, folding other categories and history', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{ agentId: 41, agentName: 'RD', status: 'failed', durationMs: null, steps: [{
        stepId: 101, name: 'Dev', status: 'failed', agentName: 'RD', executorName: null, error: null, subSteps: null, durationMs: null,
        attempts: [301, 302].map(dispatchId => ({ dispatchId, agentName: 'RD', executorName: null, status: 'FAILED', startedAt: null, durationMs: null })),
      }] }],
    };
    const artifacts: Artifact[] = [
      { id: 1, dispatchId: 301, name: 'artifacts/output/deliverables/old.md', type: 'DELIVERABLE' },
      { id: 2, dispatchId: 302, name: 'artifacts/output/deliverables/current.md', type: 'DELIVERABLE' },
      { id: 3, dispatchId: 302, name: 'artifacts/attempts/step-101/output/deliverables/snapshot.md', type: 'SNAPSHOT' },
      { id: 4, dispatchId: 302, name: 'artifacts/output/handoff/summary.md', type: 'HANDOFF' },
      { id: 5, dispatchId: 302, name: 'artifacts/output/evidence/triage-report.md', type: 'EVIDENCE' },
      { id: 6, dispatchId: 302, name: 'artifacts/output/deliverables/runtime-source-revision.json', type: 'DELIVERABLE' },
      { id: 7, dispatchId: 302, name: 'artifacts/output/handoff/metadata.json', type: 'HANDOFF' },
    ].map(file => ({ ...file, workitemId: 100, size: null, gmtCreate: '' }));
    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    // Narrow the query to the collapse header inside the progress card: the forceRendered
    // ArtifactPreviewModal keeps a hidden "Artifact preview" title in the DOM, which /Artifacts/ also matched.
    const workbench = await openArtifacts();
    expect(screen.queryByText('current.md')).not.toBeInTheDocument();
    expect(screen.queryByText('old.md')).not.toBeInTheDocument();
    expect(screen.queryByText('snapshot.md')).not.toBeInTheDocument();
    expect(screen.queryByText(/Read first/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Handoff notes (1)')).toBeVisible());
    expect(screen.getByText('Verification evidence (1)')).toBeVisible();
    expect(screen.getByText('summary.md')).toBeVisible();
    expect(screen.getByText('triage-report.md')).toBeVisible();
    expect(screen.queryByText('runtime-source-revision.json')).not.toBeInTheDocument();
    expect(screen.queryByText('metadata.json')).not.toBeInTheDocument();
    // The "Execution records" (runtime) artifact category is collapsed by default; scope to the workbench to avoid hitting the rail card's history chain.
    fireEvent.click(within(workbench).getByText(/^Execution records \(\d+\)$/));
    expect(screen.getByText('runtime-source-revision.json')).toBeVisible();
    expect(screen.getByText('metadata.json')).toBeVisible();
    const preview = screen.getByLabelText(`Preview artifact ${artifacts[2].name}`);
    expect(preview.tagName).toBe('BUTTON');
    expect(preview).toBeVisible();
    fireEvent.click(screen.getByText('Execution 1 · Failed · 1 artifacts'));
    expect(screen.queryByText('old.md')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Delivery results (1)')[1]);
    expect(screen.getByText('old.md')).toBeVisible();
  });

  it('shows readable size and type inline next to each artifact name', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Agent Dev',
        status: 'finished',
        durationMs: 120_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'Agent Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 120_000,
          attempts: [
            { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'artifacts/output/handoff/summary.md', type: 'HANDOFF', size: 12595, gmtCreate: '' },
      { id: 2, workitemId: 100, dispatchId: 301, name: 'artifacts/output/handoff/empty.txt', type: 'HANDOFF', size: 0, gmtCreate: '' },
      { id: 3, workitemId: 100, dispatchId: 301, name: 'artifacts/output/handoff/bundle.bin', type: 'HANDOFF', size: 2_097_152, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    await openArtifacts();

    await waitFor(() => expect(screen.getByText('12.3 KB · Handoff notes')).toBeVisible());
    expect(screen.getByText('0 B · Handoff notes')).toBeVisible();
    expect(screen.getByText('2.0 MB · Handoff notes')).toBeVisible();
  });

  it('shows only the type when an artifact has no size and falls back to the raw type otherwise', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Agent Dev',
        status: 'finished',
        durationMs: 120_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'Agent Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 120_000,
          attempts: [
            { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'artifacts/output/handoff/no-size.md', type: 'HANDOFF', size: null, gmtCreate: '' },
      { id: 2, workitemId: 100, dispatchId: 301, name: 'artifacts/output/other/custom.bin', type: 'CUSTOM_TYPE', size: 100, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    await openArtifacts();

    const nameButton = await screen.findByRole('button', { name: 'Open artifact artifacts/output/handoff/no-size.md' });
    const row = nameButton.closest('.delivery-artifact-row');
    expect(row).not.toBeNull();
    expect(row?.textContent).toBe('no-size.mdHandoff notes');
    expect(row?.textContent).not.toContain('·');
    expect(row?.textContent).not.toMatch(/NaN|undefined/);

    fireEvent.click(screen.getByText(/Other files \(1\)/));
    await waitFor(() => expect(screen.getByText('100 B · CUSTOM_TYPE')).toBeVisible());
  });

  it('opens the artifact preview when the artifact name is clicked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('# Dev Summary\nPASS', { status: 200 })));
    server.use(http.get('/api/artifacts/1/download', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: 'https://oss.example/dev-summary.md',
    })));
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Agent Dev',
        status: 'finished',
        durationMs: 120_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'Agent Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 120_000,
          attempts: [
            { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'dev-summary.md', type: 'MARKDOWN', size: 1024, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    await openArtifacts();
    fireEvent.click(screen.getByText(/Other files \(/));

    fireEvent.click(screen.getByRole('button', { name: 'Open artifact dev-summary.md' }));

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/artifacts/1/preview');
    expect(await screen.findByRole('heading', { name: 'Dev Summary' })).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it('keeps preview and download actions next to a very long artifact name', async () => {
    const longName = `artifacts/output/handoff/${'a'.repeat(160)}.md`;
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Agent Dev',
        status: 'finished',
        durationMs: 120_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'Agent Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 120_000,
          attempts: [
            { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: longName, type: 'HANDOFF', size: 2048, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    await openArtifacts();

    const nameButton = await screen.findByRole('button', { name: `Open artifact ${longName}` });
    expect(nameButton).toHaveClass('delivery-artifact-name');
    expect(nameButton).toHaveTextContent(`${'a'.repeat(160)}.md`);
    await waitFor(() => expect(screen.getByRole('button', { name: `Preview artifact ${longName}` })).toBeVisible());
    await waitFor(() => expect(screen.getByRole('button', { name: `Download artifact ${longName}` })).toBeVisible());

    const row = nameButton.closest('.delivery-artifact-row');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain('2.0 KB · Handoff notes');
  });

  it('renders the latest workflow plan separately from live execution status', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      workflowPlan: {
        revision: 2,
        agentId: 41,
        agentName: 'Dev',
        targetStepId: 'coding',
        reason: 'Implementation approach changed',
        sourceGuidanceIds: [184],
        steps: [
          { stepKey: 'analysis', name: 'Requirement analysis', planStatus: 'REUSED', sourceAttempt: 1 },
          { stepKey: 'coding', name: 'Code implementation', planStatus: 'RUN', sourceAttempt: 2 },
          { stepKey: 'review', name: 'Code review', planStatus: 'RUN', sourceAttempt: 1 },
          { stepKey: 'deploy', name: 'Deployment', planStatus: 'SKIPPED', sourceAttempt: 0 },
        ],
      },
      agents: [{
        agentId: 41,
        agentName: 'Dev',
        status: 'active',
        durationMs: 30_000,
        currentActivity: 'Analyzing comments and the current context',
        steps: [{
          stepId: 102,
          stepKey: 'coding',
          name: 'Code implementation',
          status: 'active',
          planStatus: 'RUN',
          sourceAttempt: 2,
          agentName: 'Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 30_000,
          currentDispatchId: 310,
          attempts: [{ dispatchId: 310, agentId: 41, agentName: 'Dev', executorName: null, status: 'RUNNING', startedAt: null, durationMs: 30_000,
            stepTimings: [{ stepId: 102, name: 'Code implementation', status: 'active', durationMs: 30_000 }] }],
        }],
      }],
    };

    render(<DeliveryProgress progress={progress} />);

    const planCard = screen.getByTestId('workflow-plan-card');
    const progressCard = screen.getByTestId('delivery-progress-card');
    expect(within(planCard).getByText('Execution plan for this round')).toBeInTheDocument();
    expect(within(progressCard).getByText('Delivery progress')).toBeInTheDocument();
    expect(screen.getByText('Round 2')).toBeInTheDocument();
    expect(screen.getByText(/Reason: Implementation approach changed/)).toBeInTheDocument();
    expect(screen.getByText(/Reuse.*Requirement analysis/)).toBeInTheDocument();
    expect(screen.getByText(/Rerun.*Code implementation.*Code review/)).toBeInTheDocument();
    expect(screen.getByText(/Skip.*Deployment/)).toBeInTheDocument();
    expect(screen.getByTestId('agent-current-activity')).toHaveTextContent('Dispatch 310');
    expect(screen.getByTestId('rail-live-activity')).toBeInTheDocument();
    // The rerun-this-round marker appears in the selected Dispatch's detail stage list.
    const workbench = await openDetails();
    expect(within(workbench).getByLabelText('Execution stages')).toHaveTextContent('Rerun this round');
  });

  it('renders step duration next to status', () => {
    const steps: DeliveryStep[] = [
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'done',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 30_000,
        attempts: null,
      },
    ];
    render(<DeliveryProgress steps={steps} />);
    expect(screen.getByText(/30s/)).toBeInTheDocument();
  });

  it('keeps completed step execution records expandable after one successful attempt', () => {
    const steps: DeliveryStep[] = [
      {
        stepId: 10,
        name: 'Fetch context and comments',
        status: 'done',
        agentName: 'AW code review engineer', executorName: null,
        error: null,
        subSteps: [
          { name: 'Read work item context', status: 'done' },
          { name: 'Post review comment', status: 'done' },
        ],
        durationMs: 240_000,
        attempts: [{
          dispatchId: 30,
          agentName: 'AW code review engineer', executorName: null,
          status: 'SUCCEEDED',
          error: null,
          startedAt: null,
          durationMs: 240_000,
        }],
      },
    ];

    render(<DeliveryProgress steps={steps} />);

    const stepCard = screen.getByTestId('delivery-step-10');
    fireEvent.click(within(stepCard).getByText('Execution records'));

    expect(within(stepCard).getByText(/Agent: AW code review engineer/)).toBeInTheDocument();
    expect(within(stepCard).getByText(/Attempt 1: AW code review engineer · Succeeded · 4m/)).toBeInTheDocument();
    expect(within(stepCard).getByText('Read work item context')).toBeInTheDocument();
    expect(within(stepCard).getByText('Post review comment')).toBeInTheDocument();
  });

  it('shows the real executor alongside the agent on steps and attempts', () => {
    const steps: DeliveryStep[] = [
      {
        stepId: 11,
        name: 'Code implementation',
        status: 'active',
        agentName: 'AW Full-stack Dev', executorName: 'runner-daily-01',
        error: null,
        subSteps: null,
        durationMs: null,
        attempts: [{
          dispatchId: 40,
          agentName: 'AW Full-stack Dev', executorName: 'runner-daily-01',
          status: 'RUNNING',
          error: null,
          startedAt: null,
          durationMs: null,
        }],
      },
    ];

    render(<DeliveryProgress steps={steps} />);

    const stepCard = screen.getByTestId('delivery-step-11');

    expect(within(stepCard).getByText(/Agent: AW Full-stack Dev/)).toBeInTheDocument();
    expect(within(stepCard).getByText('Executor: runner-daily-01')).toBeInTheDocument();
    expect(within(stepCard).getByText(/Attempt 1: AW Full-stack Dev @ runner-daily-01 · Running/)).toBeInTheDocument();
  });

  it('loads and renders safe activity messages for a default-expanded failed attempt', async () => {
    let requests = 0;
    server.use(http.get('/api/dispatches/301/runtime-trace/activities', () => {
      requests += 1;
      return HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: {
          dispatchId: 301,
          activities: [
            {
              eventId: '301:1',
              seq: 1,
              eventTime: '2026-09-02T10:00:00Z',
              eventType: 'agent.message',
              level: 'INFO',
              content: 'Analyzing work item comments.',
            },
            {
              eventId: '301:2',
              seq: null,
              eventTime: '2026-09-02T10:00:02Z',
              eventType: 'dispatch.executor_failover',
              level: 'ERROR',
              content: 'Runtime 10067 failed; switching to another online Runtime',
            },
          ],
        },
      });
    }));
    const steps: DeliveryStep[] = [{
      stepId: 11,
      name: 'Run code review',
      status: 'failed',
      agentName: 'Review Agent', executorName: null,
      error: 'Runtime execution failed',
      subSteps: null,
      durationMs: 10_000,
      attempts: [{
        dispatchId: 301,
        agentName: 'Review Agent', executorName: null,
        status: 'FAILED',
        error: 'Runtime execution failed',
        startedAt: null,
        durationMs: 10_000,
      }],
    }];

    render(<DeliveryProgress steps={steps} />);

    const stepCard = screen.getByTestId('delivery-step-11');
    const feed = await within(stepCard).findByTestId('dispatch-activities-301');
    expect(within(feed).getByText('Analyzing work item comments.')).toBeInTheDocument();
    expect(within(feed).getByText('Runtime 10067 failed; switching to another online Runtime')).toHaveClass('ant-typography-danger');
    expect(requests).toBe(1);
  });

  it('does not start a second activity poll while an active attempt request is still pending', async () => {
    vi.useFakeTimers();
    try {
      let requests = 0;
      let resolveFirstResponse: ((response: Response) => void) | undefined;
      let notifyFirstRequest: (() => void) | undefined;
      const firstRequest = new Promise<void>((resolve) => { notifyFirstRequest = resolve; });
      const firstResponse = new Promise<Response>((resolve) => { resolveFirstResponse = resolve; });
      server.use(http.get('/api/dispatches/303/runtime-trace/activities', () => {
        requests += 1;
        notifyFirstRequest?.();
        return firstResponse;
      }));
      const steps: DeliveryStep[] = [{
        stepId: 13,
        name: 'Code review in progress',
        status: 'active',
        agentName: 'Review Agent', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 10_000,
        attempts: [{
          dispatchId: 303,
          agentName: 'Review Agent', executorName: null,
          status: 'RUNNING',
          error: null,
          startedAt: null,
          durationMs: 10_000,
        }],
      }];

      const { unmount } = render(<DeliveryProgress steps={steps} />);
      await firstRequest;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      expect(requests).toBe(1);
      unmount();
      resolveFirstResponse?.(HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { dispatchId: 303, activities: [] },
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('defers completed-attempt activity requests until execution records expand', async () => {
    let requests = 0;
    server.use(http.get('/api/dispatches/302/runtime-trace/activities', () => {
      requests += 1;
      return HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { dispatchId: 302, activities: [] },
      });
    }));
    const steps: DeliveryStep[] = [{
      stepId: 12,
      name: 'Completed code review',
      status: 'done',
      agentName: 'Review Agent', executorName: null,
      error: null,
      subSteps: null,
      durationMs: 10_000,
      attempts: [{
        dispatchId: 302,
        agentName: 'Review Agent', executorName: null,
        status: 'SUCCEEDED',
        error: null,
        startedAt: null,
        durationMs: 10_000,
      }],
    }];

    render(<DeliveryProgress steps={steps} />);

    expect(requests).toBe(0);
    fireEvent.click(within(screen.getByTestId('delivery-step-12')).getByText('Execution records'));
    await waitFor(() => expect(requests).toBe(1));
  });

  it('opens a stable step when it becomes active without reopening a user-collapsed active step', () => {
    const pendingStep: DeliveryStep = {
      stepId: 14,
      name: 'Code review awaiting execution',
      status: 'pending',
      agentName: 'Review Agent', executorName: null,
      error: null,
      subSteps: null,
      durationMs: null,
      attempts: [{
        dispatchId: 304,
        agentName: 'Review Agent', executorName: null,
        status: 'RUNNING',
        error: null,
        startedAt: null,
        durationMs: null,
      }],
    };
    const activeStep: DeliveryStep = { ...pendingStep, status: 'active' };
    const { rerender } = render(<DeliveryProgress steps={[pendingStep]} />);
    const stepCard = screen.getByTestId('delivery-step-14');

    expect(within(stepCard).queryByTestId('dispatch-activities-304')).not.toBeInTheDocument();

    rerender(<DeliveryProgress steps={[activeStep]} />);

    expect(within(stepCard).getByTestId('dispatch-activities-304')).toBeInTheDocument();
    fireEvent.click(within(stepCard).getByText('Execution records'));
    expect(within(stepCard).queryByTestId('dispatch-activities-304')).not.toBeInTheDocument();

    rerender(<DeliveryProgress steps={[{ ...activeStep, durationMs: 1_000 }]} />);

    expect(within(stepCard).queryByTestId('dispatch-activities-304')).not.toBeInTheDocument();
  });

  it('opens records when a pending step becomes paused and preserves a user collapse across paused updates', async () => {
    let requests = 0;
    server.use(http.get('/api/dispatches/306/runtime-trace/activities', () => {
      requests += 1;
      return HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { dispatchId: 306, activities: [] },
      });
    }));
    const pendingStep: DeliveryStep = {
      stepId: 16,
      name: 'Code review awaiting pause',
      status: 'pending',
      agentName: 'Review Agent', executorName: null,
      error: null,
      subSteps: null,
      durationMs: null,
      attempts: [{
        dispatchId: 306,
        agentName: 'Review Agent', executorName: null,
        status: 'PAUSED',
        error: null,
        startedAt: null,
        durationMs: null,
      }],
    };
    const pausedStep: DeliveryStep = { ...pendingStep, status: 'paused' };

    const { rerender } = render(<DeliveryProgress steps={[pendingStep]} />);
    const stepCard = screen.getByTestId('delivery-step-16');
    expect(within(stepCard).queryByTestId('dispatch-activities-306')).not.toBeInTheDocument();

    rerender(<DeliveryProgress steps={[pausedStep]} />);

    expect(await within(stepCard).findByTestId('dispatch-activities-306')).toBeInTheDocument();
    await waitFor(() => expect(requests).toBe(1));

    fireEvent.click(within(stepCard).getByText('Execution records'));
    expect(within(stepCard).queryByTestId('dispatch-activities-306')).not.toBeInTheDocument();

    rerender(<DeliveryProgress steps={[{ ...pausedStep, durationMs: 1_000 }]} />);

    expect(within(stepCard).queryByTestId('dispatch-activities-306')).not.toBeInTheDocument();
    expect(requests).toBe(1);
  });

  it('opens records when a completed step becomes failed and preserves a user collapse across failed updates', async () => {
    let requests = 0;
    server.use(http.get('/api/dispatches/307/runtime-trace/activities', () => {
      requests += 1;
      return HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { dispatchId: 307, activities: [] },
      });
    }));
    const doneStep: DeliveryStep = {
      stepId: 17,
      name: 'Code review failed after completion',
      status: 'done',
      agentName: 'Review Agent', executorName: null,
      error: null,
      subSteps: null,
      durationMs: null,
      attempts: [{
        dispatchId: 307,
        agentName: 'Review Agent', executorName: null,
        status: 'FAILED',
        error: 'Execution failed',
        startedAt: null,
        durationMs: null,
      }],
    };
    const failedStep: DeliveryStep = { ...doneStep, status: 'failed', error: 'Execution failed' };

    const { rerender } = render(<DeliveryProgress steps={[doneStep]} />);
    const stepCard = screen.getByTestId('delivery-step-17');
    expect(within(stepCard).queryByTestId('dispatch-activities-307')).not.toBeInTheDocument();

    rerender(<DeliveryProgress steps={[failedStep]} />);

    expect(await within(stepCard).findByTestId('dispatch-activities-307')).toBeInTheDocument();
    await waitFor(() => expect(requests).toBe(1));

    fireEvent.click(within(stepCard).getByText('Execution records'));
    expect(within(stepCard).queryByTestId('dispatch-activities-307')).not.toBeInTheDocument();

    rerender(<DeliveryProgress steps={[{ ...failedStep, durationMs: 1_000 }]} />);

    expect(within(stepCard).queryByTestId('dispatch-activities-307')).not.toBeInTheDocument();
    expect(requests).toBe(1);
  });

  it('keeps every completed step expandable inside a finished agent group', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'AW Full-stack Dev',
          status: 'finished',
          durationMs: 600_000,
          steps: [
            {
              stepId: 101,
              name: 'Requirement analysis and comments',
              status: 'done',
              agentName: 'AW Full-stack Dev', executorName: null,
              error: null,
              subSteps: [{ name: 'Post analysis comment', status: 'done' }],
              durationMs: 120_000,
              attempts: [
                { dispatchId: 301, agentName: 'AW Full-stack Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
              ],
            },
            {
              stepId: 102,
              name: 'Code implementation',
              status: 'done',
              agentName: 'AW Full-stack Dev', executorName: null,
              error: null,
              subSteps: [{ name: 'Submit fix code', status: 'done' }],
              durationMs: 480_000,
              attempts: [
                { dispatchId: 302, agentName: 'AW Full-stack Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 480_000 },
              ],
            },
          ],
        },
      ],
    };

    render(<DeliveryProgress progress={progress} />);
    const workbench = await openDetails();

    expect(within(workbench).queryByTestId('delivery-step-101')).not.toBeInTheDocument();
    const secondStep = within(workbench).getByTestId('delivery-step-102');
    // Workbench details are flat: substeps show directly, dispatch meta appears only once at the top
    expect(within(secondStep).queryByText('Execution records')).not.toBeInTheDocument();
    expect(within(workbench).getAllByText('Agent: AW Full-stack Dev')).toHaveLength(1);
    expect(within(workbench).getAllByText('8m').length).toBeGreaterThan(0);
    expect(within(secondStep).getByText('Submit fix code')).toBeInTheDocument();

    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 301/ }));
    const firstStep = within(workbench).getByTestId('delivery-step-101');
    expect(within(workbench).getAllByText('2m').length).toBeGreaterThan(0);
    expect(within(firstStep).getByText('Post analysis comment')).toBeInTheDocument();
    expect(within(workbench).queryByTestId('delivery-step-102')).not.toBeInTheDocument();
  });

  it('renders per-attempt durations when there are retries', () => {
    const steps: DeliveryStep[] = [
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'active',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 30_000,
        attempts: [
          { dispatchId: 30, agentName: 'worker', executorName: null, status: 'FAILED', error: null, startedAt: null, durationMs: 161_000 },
          { dispatchId: 31, agentName: 'worker', executorName: null, status: 'PENDING', error: null, startedAt: null, durationMs: 30_000 },
        ],
      },
    ];
    render(<DeliveryProgress steps={steps} />);
    expect(screen.getByText(/Attempt 1:/)).toBeInTheDocument();
    expect(screen.getByText(/2m 41s/)).toBeInTheDocument();
    expect(screen.getByText(/Attempt 2:/)).toBeInTheDocument();
  });

  it('offers continue only for a resumable attempt', () => {
    const steps: DeliveryStep[] = [{
      stepId: 20,
      name: 'Code implementation',
      status: 'failed',
      agentName: 'worker', executorName: null,
      error: 'provider unavailable',
      subSteps: null,
      durationMs: 30_000,
      attempts: [{
        dispatchId: 30,
        agentName: 'worker', executorName: null,
        status: 'FAILED',
        error: 'provider unavailable',
        startedAt: null,
        durationMs: 30_000,
        canContinue: true,
      }],
    }];

    const onExecutionAction = vi.fn();
    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onExecutionAction).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: 30 }), 'resume');
  });

  it('offers pause for the active pauseable attempt', () => {
    const onExecutionAction = vi.fn();
    const steps: DeliveryStep[] = [{
      stepId: 20,
      name: 'Code implementation',
      status: 'active',
      agentName: 'worker', executorName: null,
      error: null,
      subSteps: null,
      durationMs: 30_000,
      attempts: [{
        dispatchId: 30,
        agentName: 'worker', executorName: null,
        status: 'RUNNING',
        error: null,
        startedAt: null,
        durationMs: 30_000,
        canPause: true,
      }],
    }];

    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);
    fireEvent.click(screen.getByRole('button', { name: /Pause/ }));
    expect(onExecutionAction).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: 30 }), 'pause');
  });

  it('shows pausing state without offering retry while pause is in flight', () => {
    const onExecutionAction = vi.fn();
    const steps: DeliveryStep[] = [{
      stepId: 20,
      name: 'Code implementation',
      status: 'active',
      agentName: 'worker', executorName: null,
      error: null,
      subSteps: null,
      durationMs: 30_000,
      attempts: [{
        dispatchId: 30,
        agentName: 'worker', executorName: null,
        status: 'PAUSING',
        error: null,
        startedAt: null,
        durationMs: 30_000,
        canPause: true,
      }],
    }];

    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);

    expect(screen.getByTestId('delivery-step-20')).toHaveTextContent('Pausing');
    expect(screen.getByTestId('delivery-step-20')).not.toHaveTextContent('Running');
    expect(screen.queryByRole('button', { name: 'Retry pause' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    expect(onExecutionAction).not.toHaveBeenCalled();
  });

  it('shows the worker as pausing while its active attempt is pausing', () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'AW Full-stack Dev',
        status: 'active',
        durationMs: 30_000,
        steps: [{
          stepId: 20,
          name: 'Code implementation',
          status: 'active',
          agentName: 'worker', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 30_000,
          attempts: [{
            dispatchId: 30,
            agentName: 'worker', executorName: null,
            status: 'PAUSING',
            error: null,
            startedAt: null,
            durationMs: 30_000,
            canPause: true,
          }],
        }],
      }],
    };

    render(<DeliveryProgress progress={progress} onPause={vi.fn()} />);

    expect(screen.getAllByText('Pausing', { selector: '.ant-tag' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Running', { selector: '.ant-tag' })).not.toBeInTheDocument();
  });

  it('offers retry pause for failed pause attempt', () => {
    const onExecutionAction = vi.fn();
    const steps: DeliveryStep[] = [{
      stepId: 20,
      name: 'Code implementation',
      status: 'failed',
      agentName: 'worker', executorName: null,
      error: null,
      subSteps: null,
      durationMs: 30_000,
      attempts: [{
        dispatchId: 30,
        agentName: 'worker', executorName: null,
        status: 'PAUSE_FAILED',
        error: null,
        startedAt: null,
        durationMs: 30_000,
        canPause: true,
      }],
    }];

    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry pause' }));
    expect(onExecutionAction).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: 30 }), 'pause');
  });

  it('renders one execution-level action instead of per-step actions', () => {
    const onExecutionAction = vi.fn();
    const steps: DeliveryStep[] = [
      {
        stepId: 10,
        name: 'Requirement analysis',
        status: 'done',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 30_000,
        attempts: [{
          dispatchId: 30,
          agentName: 'worker', executorName: null,
          status: 'RUNNING',
          error: null,
          startedAt: null,
          durationMs: 30_000,
          canPause: true,
        }],
      },
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'active',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 10_000,
        attempts: null,
      },
    ];

    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);

    expect(within(screen.getByTestId('delivery-step-10')).queryByRole('button', { name: /Pause/ })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('delivery-step-20')).queryByRole('button', { name: /Pause/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Pause/ }));
    expect(onExecutionAction).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: 30 }), 'pause');
  });

  it('mounts a moved attempt activity feed only on the active action-owning step', async () => {
    let requests = 0;
    const getRuntimeActivities = vi.spyOn(workitemApi, 'getRuntimeActivities');
    server.use(http.get('/api/dispatches/30/runtime-trace/activities', () => {
      requests += 1;
      return HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { dispatchId: 30, activities: [] },
      });
    }));
    const steps: DeliveryStep[] = [
      {
        stepId: 10,
        name: 'Requirement analysis',
        status: 'done',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 30_000,
        attempts: [{
          dispatchId: 30,
          agentName: 'worker', executorName: null,
          status: 'RUNNING',
          error: 'Pre-migration execution error',
          startedAt: null,
          durationMs: 30_000,
          canPause: true,
        }],
      },
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'active',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 10_000,
        attempts: null,
      },
    ];

    render(<DeliveryProgress steps={steps} />);

    const sourceStep = screen.getByTestId('delivery-step-10');
    const targetStep = screen.getByTestId('delivery-step-20');
    expect(await within(targetStep).findByTestId('dispatch-activities-30')).toBeInTheDocument();
    await waitFor(() => expect(requests).toBe(1));
    expect(getRuntimeActivities).toHaveBeenCalledTimes(1);

    fireEvent.click(within(sourceStep).getByText('Execution records'));

    expect(within(sourceStep).getByText(/Attempt 1: worker · Running.*Pre-migration execution error/)).toBeInTheDocument();
    expect(getRuntimeActivities).toHaveBeenCalledTimes(1);
    expect(requests).toBe(1);
    expect(within(sourceStep).queryByTestId('dispatch-activities-30')).not.toBeInTheDocument();
    getRuntimeActivities.mockRestore();
  });

  it('does not offer pause for a comment interaction execution', () => {
    const steps: DeliveryStep[] = [
      {
        stepId: 10,
        name: 'Requirement analysis',
        status: 'done',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 30_000,
        attempts: [{
          dispatchId: 30,
          agentName: 'worker', executorName: null,
          status: 'RUNNING',
          resumeMode: 'SIDE_INTERACTION',
          error: null,
          startedAt: null,
          durationMs: 30_000,
          canPause: true,
        }],
      },
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'active',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 10_000,
        attempts: null,
      },
    ];

    render(<DeliveryProgress steps={steps} />);

    expect(screen.queryByRole('button', { name: /Pause/ })).not.toBeInTheDocument();
  });

  it('renders resumable execution actions at execution level', () => {
    const onExecutionAction = vi.fn();
    const steps: DeliveryStep[] = [
      {
        stepId: 10,
        name: 'Requirement analysis',
        status: 'done',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 30_000,
        attempts: [{
          dispatchId: 30,
          agentName: 'worker', executorName: null,
          status: 'FAILED',
          error: 'provider unavailable',
          startedAt: null,
          durationMs: 30_000,
          canContinue: true,
        }],
      },
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'failed',
        agentName: 'worker', executorName: null,
        error: 'provider unavailable',
        subSteps: null,
        durationMs: 10_000,
        attempts: null,
      },
    ];

    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);

    expect(within(screen.getByTestId('delivery-step-10')).queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('delivery-step-20')).queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(onExecutionAction).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: 30 }), 'resume');
  });

  it('keeps resumable actions on the paused execution', () => {
    const onExecutionAction = vi.fn();
    const steps: DeliveryStep[] = [
      {
        stepId: 10,
        name: 'Requirement analysis',
        status: 'failed',
        agentName: 'worker', executorName: null,
        error: 'previous failure',
        subSteps: null,
        durationMs: 30_000,
        attempts: null,
      },
      {
        stepId: 20,
        name: 'Code implementation',
        status: 'paused',
        agentName: 'worker', executorName: null,
        error: null,
        subSteps: null,
        durationMs: 10_000,
        attempts: [{
          dispatchId: 40,
          agentName: 'worker', executorName: null,
          status: 'PAUSED',
          error: null,
          startedAt: null,
          durationMs: 10_000,
          canContinue: true,
        }],
      },
    ];

    render(<DeliveryProgress steps={steps} onExecutionAction={onExecutionAction} />);

    expect(within(screen.getByTestId('delivery-step-10')).queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('delivery-step-20')).queryByRole('button', { name: /Continue/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Continue/ }));
    expect(onExecutionAction).toHaveBeenCalledWith(expect.objectContaining({ dispatchId: 40 }), 'resume');
  });

  it('renders agent grouped progress with error and artifact ownership', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'Agent Dev',
          status: 'finished',
          durationMs: 120_000,
          steps: [
            {
              stepId: 101,
              name: 'Requirement analysis and branch creation',
              status: 'done',
              agentName: 'Agent Dev', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
              ],
            },
          ],
        },
        {
          agentId: 42,
          agentName: 'Agent CR',
          status: 'active',
          durationMs: 340_000,
          steps: [
            {
              stepId: 201,
              name: 'Code Review',
              status: 'failed',
              agentName: 'Agent CR', executorName: null,
              error: 'execute dispatch: load skills: skill name is required.',
              subSteps: null,
              durationMs: 40_000,
              attempts: [
                {
                  dispatchId: 302,
                  agentName: 'Agent CR', executorName: null,
                  status: 'FAILED',
                  error: 'execute dispatch: load skills: skill name is required.',
                  startedAt: null,
                  durationMs: 40_000,
                },
              ],
            },
            {
              stepId: 202,
              name: 'Fix feedback',
              status: 'active',
              agentName: 'Agent CR', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 300_000,
              attempts: [
                { dispatchId: 303, agentName: 'Agent CR', executorName: null, status: 'RUNNING', error: null, startedAt: null, durationMs: 300_000 },
              ],
            },
          ],
        },
      ],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'dev-summary.md', type: 'MARKDOWN', size: 1024, gmtCreate: '' },
      { id: 2, workitemId: 100, dispatchId: 301, name: 'screenshot.png', type: 'IMAGE', size: 2048, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);

    expect(screen.getAllByText(/Agent Dev/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Agent CR/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Running/).length).toBeGreaterThan(0);
    const workbench = await openDetails();
    expect(within(workbench).getByTestId('delivery-step-202')).toBeInTheDocument();
    expect(within(workbench).queryByTestId('delivery-step-201')).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 302/ }));
    expect(within(workbench).getByTestId('delivery-step-201')).toHaveTextContent('Code Review');
    expect(within(workbench).getByTestId('delivery-step-201')).toHaveTextContent('skill name is required');
    expect(within(workbench).queryByTestId('delivery-step-202')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('delivery-workbench')).getByText('Agent Dev', { selector: '[data-testid="agent-progress-name"]' }));
    fireEvent.click(within(screen.getByTestId('delivery-workbench')).getByRole('tab', { name: 'Artifacts (2)' }));
    fireEvent.click(screen.getByText(/Other files \(/));
    expect(screen.getByText('dev-summary.md')).toBeInTheDocument();
    expect(screen.getByText('screenshot.png')).toBeInTheDocument();
  });

  it('shows each agent output when historical executions no longer match current steps', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      executions: [16943, 16950, 16953].map((dispatchId, index) => ({
        dispatchId, agentId: index + 1, agentName: `Worker ${index + 1}`, executorName: null, status: 'SUCCEEDED',
        error: null, startedAt: null, durationMs: 1000,
      })),
      agents: [1, 2, 3].map(agentId => ({
        agentId, agentName: `Worker ${agentId}`, status: 'finished', durationMs: 1000, steps: [],
      })),
    };
    const artifacts: Artifact[] = [16943, 16950, 16953].map((dispatchId, index) => ({
      id: index + 1, workitemId: 100, dispatchId, name: `evidence/report-${dispatchId}.md`,
      type: 'EVIDENCE', size: 100, gmtCreate: '',
    }));
    render(<ConfigProvider theme={{ token: { motion: false } }}><DeliveryProgress progress={progress} artifacts={artifacts} /></ConfigProvider>);
    const workbench = within(await openDetails());
    for (const dispatchId of [16953, 16950, 16943]) {
      const index = [16943, 16950, 16953].indexOf(dispatchId);
      fireEvent.click(workbench.getByText(`Worker ${index + 1}`, { selector: '[data-testid="agent-progress-name"]' }));
      fireEvent.click(workbench.getByRole('tab', { name: 'Artifacts (1)' }));
      // The explicit aria-label identifies this control without a document-wide
      // accessible-role/style walk that can delay the modal's animation frames.
      const button = workbench.getByLabelText(`Preview artifact evidence/report-${dispatchId}.md`);
      expect(button.tagName).toBe('BUTTON');
      await waitFor(() => expect(button).toBeVisible());
      expect(screen.queryByLabelText(`Preview artifact evidence/report-${dispatchId === 16953 ? 16950 : 16953}.md`)).not.toBeInTheDocument();
    }
  }, 15_000);

  it('opens artifact previews from agent artifact lists', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('# Dev Summary\nPASS', { status: 200 })));
    server.use(http.get('/api/artifacts/1/download', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: 'https://oss.example/dev-summary.md',
    })));
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Agent Dev',
        status: 'finished',
        durationMs: 120_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'Agent Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 120_000,
          attempts: [
            { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'dev-summary.md', type: 'MARKDOWN', size: 1024, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);

    await openArtifacts();
    fireEvent.click(screen.getByText(/Other files \(/));
    fireEvent.click(screen.getByRole('button', { name: 'Preview artifact dev-summary.md' }));

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/artifacts/1/preview');
    expect(await screen.findByRole('heading', { name: 'Dev Summary' })).toBeInTheDocument();
    expect(screen.getByText('PASS')).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it('downloads agent artifacts without opening a popup tab', async () => {
    server.use(http.get('/api/artifacts/1/download', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: 'https://oss.example/dev-summary.md',
    })));
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Agent Dev',
        status: 'finished',
        durationMs: 120_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'Agent Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 120_000,
          attempts: [
            { dispatchId: 301, agentName: 'Agent Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'dev-summary.md', type: 'MARKDOWN', size: 1024, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);

    await openArtifacts();
    fireEvent.click(screen.getByText(/Other files \(/));
    fireEvent.click(screen.getByRole('button', { name: 'Download artifact dev-summary.md' }));

    await waitFor(() => expect(anchorClickSpy).toHaveBeenCalledTimes(1));
    expect(openSpy).not.toHaveBeenCalled();

    openSpy.mockRestore();
    anchorClickSpy.mockRestore();
  });

  it('renders fixed compact graph nodes and static transitions with full summaries in tooltip and detail', async () => {
    server.use(http.get('/api/dispatches/305/runtime-trace', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: {
        dispatchId: 305, runtimeId: null, provider: null, changed: true, lastSeq: 0,
        tokenUsage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 },
        events: [], sessions: [],
      },
    })));
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'Dev',
          status: 'finished',
          durationMs: 240_000,
          steps: [
            {
              stepId: 101,
              name: 'Dev first round',
              status: 'done',
              agentName: 'Dev', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 301, agentName: 'Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: '2026-07-01T10:00:00Z', durationMs: 120_000 },
              ],
            },
            {
              stepId: 102,
              name: 'Dev rework',
              status: 'done',
              agentName: 'Dev', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 303, agentName: 'Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: '2026-07-01T10:20:00Z', durationMs: 120_000 },
              ],
            },
          ],
        },
        {
          agentId: 42,
          agentName: 'Review',
          status: 'finished',
          durationMs: 180_000,
          steps: [
            {
              stepId: 201,
              name: 'Review rejected',
              status: 'failed',
              agentName: 'Review', executorName: null,
              error: 'Rework required',
              subSteps: null,
              durationMs: 60_000,
              attempts: [
                { dispatchId: 302, agentName: 'Review', executorName: null, status: 'FAILED', error: 'Rework required', startedAt: '2026-07-01T10:10:00Z', durationMs: 60_000 },
              ],
            },
            {
              stepId: 202,
              name: 'Review passed',
              status: 'done',
              agentName: 'Review', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 304, agentName: 'Review', executorName: null, status: 'SUCCEEDED', error: null, startedAt: '2026-07-01T10:30:00Z', durationMs: 120_000 },
              ],
            },
          ],
        },
        {
          agentId: 43,
          agentName: 'QA',
          status: 'active',
          durationMs: 60_000,
          steps: [
            {
              stepId: 301,
              name: 'Test verification',
              status: 'active',
              agentName: 'QA', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 60_000,
              attempts: [
                { dispatchId: 305, agentName: 'QA', executorName: null, status: 'RUNNING', error: null, startedAt: '2026-07-01T10:40:00Z', durationMs: 60_000 },
              ],
            },
          ],
        },
      ],
      processGraph: {
        nodes: [
          { key: 'dispatch:301', dispatchId: 301, agentId: 41, agentName: 'Dev', stepName: 'Dev first round', status: 'SUCCEEDED', durationMs: 120_000 },
          { key: 'dispatch:302', dispatchId: 302, agentId: 42, agentName: 'Review', stepName: 'Review rejected', status: 'FAILED', durationMs: 60_000, error: 'Rework required' },
          { key: 'dispatch:303', dispatchId: 303, agentId: 41, agentName: 'Dev', stepName: 'Dev rework', status: 'SUCCEEDED', durationMs: 120_000, triggerCommentId: 11599 },
          { key: 'dispatch:304', dispatchId: 304, agentId: 42, agentName: 'Review', stepName: 'Review passed', status: 'SUCCEEDED', durationMs: 120_000 },
          { key: 'dispatch:305', dispatchId: 305, agentId: 43, agentName: 'QA', stepName: 'Test verification', status: 'RUNNING', durationMs: 60_000 },
        ],
        edges: [
          { sourceKey: 'dispatch:301', targetKey: 'dispatch:302', type: 'HANDOFF', sourceDispatchId: 301, targetDispatchId: 302, label: 'Handoff' },
          { sourceKey: 'dispatch:302', targetKey: 'dispatch:303', type: 'COMMENT_REWORK', sourceDispatchId: 302, targetDispatchId: 303, commentId: 11599, label: 'User rework (comment #11599)' },
          { sourceKey: 'dispatch:303', targetKey: 'dispatch:304', type: 'HANDOFF', sourceDispatchId: 303, targetDispatchId: 304, label: 'Handoff' },
          { sourceKey: 'dispatch:304', targetKey: 'dispatch:305', type: 'HANDOFF', sourceDispatchId: 304, targetDispatchId: 305, label: 'Handoff' },
        ],
      },
    };

    render(<DeliveryProgress progress={progress} />);

    const graph = screen.getByTestId('execution-process-graph');
    expect(screen.getAllByText('Execution graph')).toHaveLength(1);
    const workers = within(graph).getAllByTestId('execution-graph-worker');
    const edges = within(graph).getAllByTestId('execution-graph-edge');
    expect(workers).toHaveLength(5);
    expect(edges).toHaveLength(4);
    expect(within(graph).getAllByTestId('execution-graph-lane')).toHaveLength(3);
    for (const [name, count] of [['Dev', 2], ['Review', 2], ['QA', 1]] as const) expect(within(graph).getAllByText(name)).toHaveLength(count);
    workers.forEach((worker, index) => {
      const rect = worker.querySelector('rect');
      expect(rect).toHaveAttribute('width', '104');
      expect(rect).toHaveAttribute('height', '52');
      expect(rect).toHaveAttribute('y', String(22 + index * 76));
      expect(worker).toHaveTextContent(`#${301 + index}`);
    });
    edges.forEach(edge => {
      expect(edge.querySelector('path')).toHaveAttribute('stroke-width', '1.2');
      expect(edge.querySelector('path')).not.toHaveAttribute('marker-end');
      expect(edge.querySelector('animate')).toBeNull();
      expect(edge.querySelector('rect')).toHaveAttribute('width', '60');
    });
    expect(graph.querySelector('marker')).toBeNull();
    const rework = edges[1];
    expect(rework).toHaveTextContent('2 · User rework (comment #11599)');
    expect(rework).not.toHaveTextContent('dispatch 302');
    fireEvent.mouseOver(rework);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('User rework (comment #11599) · dispatch 302 -> 303');
    fireEvent.click(rework);
    const detail = screen.getByTestId('execution-graph-detail-panel');
    expect(detail).toHaveTextContent('User rework (comment #11599)');
    expect(detail).toHaveTextContent('Review → Dev · Dispatch 302 → 303');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const activeWorker = workers.find(worker => worker.getAttribute('data-status') === 'RUNNING')!;
    expect(activeWorker).toHaveTextContent('1 stage');
    expect(activeWorker).toHaveTextContent('#305 · 1 min');
    fireEvent.click(activeWorker);
    expect(within(detail).getByText('QA')).toBeInTheDocument();
    expect(detail).toHaveTextContent('Test verification');
    const workbench = await screen.findByTestId('delivery-workbench');
    expect(within(workbench).getByRole('tab', { name: 'Trace timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 305');
    expect(document.querySelector('.ant-drawer')).toBeNull();
  });

  it('opens live runtime trace inside the workbench pinned to the selected dispatch slice', async () => {
    let requestedUrl = '';
    server.use(http.get('/api/dispatches/302/runtime-trace', ({ request }) => {
      requestedUrl = request.url;
      return HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          dispatchId: 302, runtimeId: 'rt-1', provider: 'codex', changed: true, lastSeq: 15,
          tokenUsage: { available: true, inputTokens: 1700, outputTokens: 400, reasoningTokens: 80, cacheReadTokens: 400, cacheWriteTokens: 0, totalTokens: 2100, credits: 12.34 },
          events: [
            { eventId: '302:0', seq: 0, eventType: 'runtime.started', eventTime: '2026-07-30T10:00:00Z', detail: { runtimeId: 'rt-1' } },
            { eventId: '302:1', seq: 1, eventType: 'runtime.recovery_completed', eventTime: '2026-07-30T10:00:01Z', detail: { mode: 'checkpoint' } },
            { eventId: '302:2', seq: 2, eventType: 'step.started', eventTime: '2026-07-30T10:00:02Z', detail: { stepId: 'implementation' } },
            { eventId: '302:14', seq: 14, eventType: 'upload.completed', eventTime: '2026-07-30T10:01:05Z', detail: { status: 'ok' } },
          ],
          sessions: [{
            sessionId: 's1', parentSessionId: null, status: 'INTERRUPTED',
            startedAt: '2026-07-30T10:00:00Z', endedAt: '2026-07-30T10:01:06Z', durationMs: 10000,
            tokenUsage: { available: true, inputTokens: 1700, outputTokens: 400, reasoningTokens: 80, cacheReadTokens: 400, cacheWriteTokens: 0, totalTokens: 2100, credits: 12.34 },
            eventIds: [],
            boundaries: [
              { eventId: '302:1', kind: 'RESUMED', eventTime: '2026-07-30T10:00:00Z', label: 'RESUMED' },
              { eventId: '302:15', kind: 'INTERRUPTED', eventTime: '2026-07-30T10:01:06Z', label: 'INTERRUPTED · paused · checkpoint #18' },
            ],
            turns: [{
              turnId: 't2', stepId: 'implementation', stepName: 'Implementation', status: 'INTERRUPTED',
              startedAt: '2026-07-30T10:01:01Z', endedAt: '2026-07-30T10:01:05Z', durationMs: 4000,
              prompt: 'Run the implementation tests', systemPrompt: 'Follow the worker SDLC',
              tokenUsage: { available: true, inputTokens: 500, outputTokens: 100, reasoningTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 600 },
              eventIds: [],
              spans: [
                { spanId: 't2:llm', parentSpanId: null, kind: 'LLM', name: 'gpt-5', status: 'COMPLETED', startedAt: '2026-07-30T10:01:01Z', endedAt: '2026-07-30T10:01:04Z', durationMs: 3000, model: 'gpt-5', inputSummary: null, outputSummary: null, errorCategory: null, tokenUsage: { available: true, inputTokens: 500, outputTokens: 100, reasoningTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 600 }, eventIds: [] },
                { spanId: 'thinking-1', parentSpanId: 't2:llm', kind: 'THINKING', name: 'Thinking', status: 'COMPLETED', startedAt: '2026-07-30T10:01:01Z', endedAt: '2026-07-30T10:01:02Z', durationMs: 1000, model: 'gpt-5', inputSummary: null, outputSummary: null, errorCategory: null, tokenUsage: { available: false, inputTokens: 0, outputTokens: 0, reasoningTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 }, eventIds: [] },
                { spanId: 'bash-1', parentSpanId: 't2', kind: 'BASH', name: 'bash', status: 'COMPLETED', startedAt: '2026-07-30T10:01:02Z', endedAt: '2026-07-30T10:01:03Z', durationMs: 1000, model: null, inputSummary: 'pnpm test', outputSummary: '26 passed', input: { command: 'pnpm test' }, output: '26 passed', errorCategory: null, tokenUsage: { available: false, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 }, eventIds: [] },
              ],
            }],
          }],
        },
      });
    }));
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Dev',
        status: 'active',
        durationMs: 10000,
        steps: [{
          stepId: 101,
          name: 'Implementation',
          status: 'active',
          agentName: 'Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 10000,
          attempts: [
            { dispatchId: 301, agentName: 'Dev', executorName: null, status: 'PAUSED', error: null, startedAt: '2026-07-30T10:00:00Z', durationMs: 6000 },
            { dispatchId: 302, agentName: 'Dev', executorName: null, status: 'RUNNING', error: null, startedAt: '2026-07-30T10:01:00Z', durationMs: 4000 },
          ],
        }],
      }],
      processGraph: {
        nodes: [
          { key: 'dispatch:301', dispatchId: 301, agentId: 41, agentName: 'Dev', stepName: 'Implementation', status: 'PAUSED', durationMs: 6000 },
          { key: 'dispatch:302', dispatchId: 302, agentId: 41, agentName: 'Dev', stepName: 'Implementation', status: 'RUNNING', durationMs: 4000 },
        ],
        edges: [
          { sourceKey: 'dispatch:301', targetKey: 'dispatch:302', type: 'CONTINUE', sourceDispatchId: 301, targetDispatchId: 302, label: 'Continue' },
        ],
      },
    };

    render(<DeliveryProgress progress={progress} />);
    fireEvent.click(screen.getAllByTestId('execution-graph-worker')[1]);

    const workbench = await screen.findByTestId('delivery-workbench');
    expect(within(workbench).getByRole('tab', { name: 'Trace timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 302');
    expect(within(workbench).getByText('Historical session · Follow stopped')).toBeInTheDocument();
    expect(document.querySelector('.ant-drawer')).toBeNull();
    const drawer = within(workbench).getByTestId('runtime-trace-drawer');
    await waitFor(() => expect(requestedUrl).toContain('/api/dispatches/302/runtime-trace'));
    await within(drawer).findByRole('button', { name: /Session\s*s1/ });
    expect(within(drawer).getByText(/Dispatch #302/)).toBeInTheDocument();
    expect(within(drawer).getByText(/Resumed from #301/)).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: /Session\s*s1/ })).toBeInTheDocument();
    expect(within(drawer).getAllByText(/12\.34 credits/).length).toBeGreaterThan(0);
    expect(within(drawer).queryByText(/tokens/)).not.toBeInTheDocument();
    expect(within(drawer).getByText(/Turn t2/)).toBeInTheDocument();
    expect(within(drawer).getByText(/Runtime & SDLC/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: /Runtime & SDLC/ }));
    expect(within(drawer).getByText('runtime.recovery_completed')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByText(/Turn t2/));
    expect(within(drawer).getByText('User prompt')).toBeInTheDocument();
    expect(within(drawer).getByText('System Prompt')).toBeInTheDocument();
    expect(within(drawer).getByText('Run the implementation tests')).toBeInTheDocument();
    expect(within(drawer).getByText('Follow the worker SDLC')).toBeInTheDocument();
    expect(within(drawer).queryByText(/Usage unavailable/)).not.toBeInTheDocument();
    expect(within(drawer).getByText(/checkpoint #18/)).toBeInTheDocument();
    fireEvent.click(within(drawer).getByText('bash'));
    expect(within(drawer).getByText(/pnpm test/)).toBeInTheDocument();
  });

  it('supports zoom, drag, reset, and fullscreen controls for the execution graph', () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'Dev',
          status: 'finished',
          durationMs: 120_000,
          steps: [{
            stepId: 101,
            name: 'Dev',
            status: 'done',
            agentName: 'Dev', executorName: null,
            error: null,
            subSteps: null,
            durationMs: 120_000,
            attempts: [{ dispatchId: 301, agentName: 'Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: '2026-07-01T10:00:00Z', durationMs: 120_000 }],
          }],
        },
        {
          agentId: 42,
          agentName: 'Review',
          status: 'active',
          durationMs: 60_000,
          steps: [{
            stepId: 201,
            name: 'Review',
            status: 'active',
            agentName: 'Review', executorName: null,
            error: null,
            subSteps: null,
            durationMs: 60_000,
            attempts: [{ dispatchId: 302, agentName: 'Review', executorName: null, status: 'RUNNING', error: null, startedAt: '2026-07-01T10:10:00Z', durationMs: 60_000 }],
          }],
        },
      ],
      processGraph: {
        nodes: [
          { key: 'dispatch:301', dispatchId: 301, agentId: 41, agentName: 'Dev', stepName: 'Dev', status: 'SUCCEEDED', durationMs: 120_000 },
          { key: 'dispatch:302', dispatchId: 302, agentId: 42, agentName: 'Review', stepName: 'Review', status: 'RUNNING', durationMs: 60_000 },
        ],
        edges: [
          { sourceKey: 'dispatch:301', targetKey: 'dispatch:302', type: 'HANDOFF', sourceDispatchId: 301, targetDispatchId: 302, label: 'Handoff' },
        ],
      },
    };

    render(<DeliveryProgress progress={progress} />);

    const viewport = screen.getByTestId('execution-graph-viewport');
    expect(viewport).toHaveAttribute('data-zoom', '1.00');
    expect(viewport).toHaveAttribute('data-pan', '192,8');
    const svg = within(viewport).getByRole('img');
    const inverse = vi.fn(() => ({ a: 0.5, d: 0.25, e: -5, f: -10 }));
    const matrixTransform = vi.fn(function (this: { x: number; y: number }, matrix: ReturnType<typeof inverse>) {
      return { x: this.x * matrix.a + matrix.e, y: this.y * matrix.d + matrix.f };
    });
    Object.defineProperties(svg, {
      getScreenCTM: { value: () => ({ inverse }), configurable: true },
      createSVGPoint: { value: () => ({ x: 0, y: 0, matrixTransform }), configurable: true },
    });

    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(viewport).toHaveAttribute('data-zoom', '1.12');
    fireEvent.wheel(viewport, { deltaY: -1 });
    expect(viewport).toHaveAttribute('data-zoom', '1.20');
    fireEvent.click(screen.getByLabelText('Zoom out'));
    expect(viewport).toHaveAttribute('data-zoom', '1.08');
    fireEvent.wheel(viewport, { deltaY: 1 });
    expect(viewport).toHaveAttribute('data-zoom', '1.00');

    fireEvent.mouseDown(viewport, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport, { clientX: 124, clientY: 116 });
    fireEvent.mouseUp(viewport);
    expect(inverse).toHaveBeenCalledTimes(2);
    expect(matrixTransform).toHaveBeenCalledTimes(2);
    expect(viewport).toHaveAttribute('data-pan', '204,12');
    fireEvent.mouseMove(viewport, { clientX: 200, clientY: 200 });
    expect(viewport).toHaveAttribute('data-pan', '204,12');
    fireEvent.mouseDown(viewport, { button: 2, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(viewport, { clientX: 200, clientY: 200 });
    expect(viewport).toHaveAttribute('data-pan', '204,12');

    fireEvent.click(screen.getByLabelText('Reset view'));
    expect(viewport).toHaveAttribute('data-zoom', '1.00');
    expect(viewport).toHaveAttribute('data-pan', '0,0');
    fireEvent.click(screen.getByLabelText('Fit width'));
    expect(viewport).toHaveAttribute('data-zoom', '2.14');
    expect(viewport).toHaveAttribute('data-pan', '24,8');

    fireEvent.click(screen.getByLabelText('Fullscreen'));
    expect(screen.getByTestId('execution-graph-fullscreen')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('execution-graph-fullscreen')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Fullscreen'));
    fireEvent.click(screen.getByLabelText('Exit fullscreen'));
    expect(screen.queryByTestId('execution-graph-fullscreen')).not.toBeInTheDocument();
  });

  it('does not infer execution graph edges from attempt timestamps or dispatch ids', () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'Dev',
          status: 'finished',
          durationMs: 240_000,
          steps: [
            {
              stepId: 101,
              name: 'Dev first round',
              status: 'done',
              agentName: 'Dev', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 301, agentName: 'Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
              ],
            },
            {
              stepId: 102,
              name: 'Dev rework',
              status: 'done',
              agentName: 'Dev', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 303, agentName: 'Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
              ],
            },
          ],
        },
        {
          agentId: 42,
          agentName: 'Review',
          status: 'finished',
          durationMs: 180_000,
          steps: [
            {
              stepId: 201,
              name: 'Review rejected',
              status: 'failed',
              agentName: 'Review', executorName: null,
              error: 'Rework required',
              subSteps: null,
              durationMs: 60_000,
              attempts: [
                { dispatchId: 302, agentName: 'Review', executorName: null, status: 'FAILED', error: 'Rework required', startedAt: null, durationMs: 60_000 },
              ],
            },
            {
              stepId: 202,
              name: 'Review passed',
              status: 'done',
              agentName: 'Review', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 304, agentName: 'Review', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
              ],
            },
          ],
        },
        {
          agentId: 43,
          agentName: 'QA',
          status: 'active',
          durationMs: 60_000,
          steps: [
            {
              stepId: 301,
              name: 'Test verification',
              status: 'active',
              agentName: 'QA', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 60_000,
              attempts: [
                { dispatchId: 305, agentName: 'QA', executorName: null, status: 'RUNNING', error: null, startedAt: null, durationMs: 60_000 },
              ],
            },
          ],
        },
      ],
    };

    render(<DeliveryProgress progress={progress} />);

    expect(screen.queryByTestId('execution-process-graph')).not.toBeInTheDocument();
  });

  it('renders execution graph when only nodes exist without edges (first worker just started)', () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'Dev',
          status: 'active',
          durationMs: 30_000,
          steps: [
            {
              stepId: 101,
              name: 'Requirement analysis',
              status: 'active',
              agentName: 'Dev', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 30_000,
              attempts: [
                { dispatchId: 301, agentName: 'Dev', executorName: null, status: 'RUNNING', error: null, startedAt: '2026-08-03T10:00:00Z', durationMs: 30_000 },
              ],
            },
          ],
        },
      ],
      processGraph: {
        nodes: [
          { key: 'dispatch:301', dispatchId: 301, agentId: 41, agentName: 'Dev', stepName: 'Requirement analysis', status: 'RUNNING', durationMs: 30_000 },
        ],
        edges: [],
      },
    };

    render(<DeliveryProgress progress={progress} />);

    const graph = screen.getByTestId('execution-process-graph');
    expect(within(graph).getAllByTestId('execution-graph-worker')).toHaveLength(1);
    expect(within(graph).queryAllByTestId('execution-graph-edge')).toHaveLength(0);
    expect(within(graph).getByText('Dev')).toBeInTheDocument();
  });

  it('opens finished execution history through the shared detail panel', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      executions: [301, 302].map(dispatchId => ({ dispatchId, agentId: 41, agentName: 'AW code review engineer', executorName: null, status: 'SUCCEEDED', startedAt: null, durationMs: 240_000,
        stepTimings: [{ stepId: 101, name: 'Fetch context and comments', status: 'done' as const, durationMs: 240_000 }] })),
      agents: [
        {
          agentId: 41,
          agentName: 'AW code review engineer',
          status: 'finished',
          durationMs: 240_000,
          steps: [
            {
              stepId: 101,
              name: 'Fetch context and comments',
              status: 'done',
              agentName: 'AW code review engineer', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 240_000,
              attempts: [
                { dispatchId: 301, agentName: 'AW code review engineer', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 240_000 },
                { dispatchId: 302, agentName: 'AW code review engineer', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 240_000 },
              ],
            },
          ],
        },
      ],
    };

    render(<DeliveryProgress progress={progress} />);
    await openDetails();

    const progressCard = screen.getByTestId('delivery-workbench');
    expect(within(progressCard).getAllByText('Fetch context and comments').length).toBeGreaterThan(0);
    // Workbench details are flat: each execution shows only one copy of the selected dispatch's meta, no longer listing "Attempt N" execution records
    expect(within(progressCard).queryByText('Execution records')).not.toBeInTheDocument();
    expect(within(progressCard).getAllByText('Agent: AW code review engineer')).toHaveLength(1);
    expect(within(progressCard).queryByText(/Attempt 2:/)).not.toBeInTheDocument();
    expect(within(progressCard).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 302');
    fireEvent.click(within(progressCard).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(progressCard).getByRole('button', { name: /Dispatch 301/ }));
    expect(within(progressCard).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 301');
    expect(within(progressCard).getByText('Historical session · Follow stopped')).toBeInTheDocument();
    expect(within(progressCard).getAllByText('Agent: AW code review engineer')).toHaveLength(1);
    expect(within(progressCard).queryByText(/Attempt 2:/)).not.toBeInTheDocument();
    expect(within(progressCard).getByTestId('dispatch-activities-301')).toBeInTheDocument();
    expect(within(progressCard).queryByTestId('dispatch-activities-302')).not.toBeInTheDocument();
  });

  it('mounts the live activity panel and defaults the dispatch selector to the latest attempt', async () => {
    server.use(http.get('/api/dispatches/302/live-activity', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: {
        schemaVersion: '1', dispatchId: 302, agentId: 41, workitemId: 100, sourceType: 'WORKITEM',
        attempt: 2, dispatchStatus: 'SUCCEEDED', changed: true, lastSeq: 1,
        lastUpdatedAt: '2026-09-02T10:00:00Z', currentAction: null,
        actions: [{
          eventId: 'e1', seq: 1, eventTime: '2026-09-02T10:00:00Z', eventType: 'step.completed',
          actionType: 'SDLC_STEP', summary: 'Rework completed', status: 'COMPLETED', stepId: null,
          stepKey: null, stepName: 'Code', agentId: 41, dispatchId: 302, attempt: 2,
        }],
        totalActions: 1, truncated: false, awaitingRuntime: false,
      },
    })));
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'AW Full-stack Dev',
        status: 'finished',
        durationMs: 240_000,
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'AW Full-stack Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 240_000,
          attempts: [
            { dispatchId: 301, agentName: 'AW Full-stack Dev', executorName: null, status: 'FAILED', error: 'provider unavailable', startedAt: null, durationMs: 120_000 },
            { dispatchId: 302, agentName: 'AW Full-stack Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
          ],
        }],
      }],
    };

    render(<DeliveryProgress progress={progress} />);

    // NB-8: retry/multi-dispatch history stays reachable and the selector defaults to the latest.
    await openWorkbench();
    fireEvent.click(within(screen.getByTestId('delivery-workbench')).getByRole('tab', { name: 'Recent activity' }));
    const liveRegion = screen.getByTestId('delivery-workbench');
    expect(within(liveRegion).getByTestId('live-activity-dispatch-select')).toBeInTheDocument();
    expect(within(liveRegion).getByText(/Dispatch 302 \(latest\)/)).toBeInTheDocument();
    // CR-1: a finished agent (realtime disabled) still shows its persisted actions.
    expect(await within(liveRegion).findByText('Rework completed')).toBeInTheDocument();
  });

  it('keeps long agent names horizontal and collapses artifact files by default', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [
        {
          agentId: 41,
          agentName: 'AutoWonder frontend-backend developer No. 1',
          status: 'finished',
          durationMs: 120_000,
          steps: [
            {
              stepId: 101,
              name: 'Requirement analysis and branch creation',
              status: 'done',
              agentName: 'AutoWonder frontend-backend developer No. 1', executorName: null,
              error: null,
              subSteps: null,
              durationMs: 120_000,
              attempts: [
                { dispatchId: 301, agentName: 'AutoWonder frontend-backend developer No. 1', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 120_000 },
              ],
            },
          ],
        },
      ],
    };
    const artifacts: Artifact[] = Array.from({ length: 6 }, (_, index) => ({
      id: index + 1,
      workitemId: 100,
      dispatchId: 301,
      name: `artifact-${index + 1}.md`,
      type: 'MARKDOWN',
      size: 1024,
      gmtCreate: '',
    }));

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);

    const agentName = screen.getByTestId('current-agent-name');
    expect(agentName).toHaveTextContent('AutoWonder frontend-backend developer No. 1');
    expect(screen.queryByText('artifact-1.md')).not.toBeInTheDocument();

    await openArtifacts();
    // The Artifacts tab label carries this agent's artifact count, and file names are collapsed by default.
    expect(screen.getAllByText('Artifacts (6)').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText(/Other files \(/));
    expect(screen.getByText('artifact-1.md')).toBeInTheDocument();
  });

  it('renders the selected dispatch duration rather than the accumulated agent duration in the details heading', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      executions: [{ dispatchId: 301, agentId: 1, agentName: 'AW Full-stack Dev', executorName: null, status: 'SUCCEEDED', startedAt: null, durationMs: 120_000, stepTimings: [] }],
      agents: [{ agentId: 1, agentName: 'AW Full-stack Dev', status: 'finished', durationMs: 5_520_000, currentActivity: null, steps: [] }],
    };
    render(<DeliveryProgress progress={progress} />);
    const workbench = await openDetails();
    const heading = workbench.querySelector('.delivery-workbench-detail-heading')!;
    expect(within(heading as HTMLElement).getByText('2m')).toBeInTheDocument();
    expect(within(workbench).queryByText('1h 32m')).not.toBeInTheDocument();
  });

  it('renders the workitem total duration in the card title', () => {
    const progress: DeliveryProgressModel = {
      steps: [{
        stepId: 101,
        stepKey: 'coding',
        name: 'Code implementation',
        status: 'done',
        executorName: null,
        error: null,
        subSteps: null,
        durationMs: null,
        attempts: null,
      }],
      totalDurationMs: 8_040_000,
    };

    render(<DeliveryProgress progress={progress} />);

    expect(screen.getByText(/Total duration/)).toBeInTheDocument();
    expect(screen.getByText('Total duration 2h 14m (agent execution time)')).toBeInTheDocument();
  });

  it('omits the total duration from the card title when it is null', () => {
    const progress: DeliveryProgressModel = {
      steps: [{
        stepId: 101,
        stepKey: 'coding',
        name: 'Code implementation',
        status: 'done',
        executorName: null,
        error: null,
        subSteps: null,
        durationMs: null,
        attempts: null,
      }],
      totalDurationMs: null,
    };

    render(<DeliveryProgress progress={progress} />);

    expect(screen.queryByText(/Total duration/)).not.toBeInTheDocument();
  });
});

describe('DeliveryProgress restart round attribution', () => {
  const recovery = (restarts: unknown[]) => server.use(http.get('/api/workitems/100/recovery', () => HttpResponse.json({
    success: true, code: '0', message: '', traceId: 'trace-restart-attribution',
    data: { closed: false, canReopen: true, executions: [], restarts },
  })));
  // DeliveryProgress reads recovery only when it has a workitemId, so these cases need a real data source.
  const renderScoped = (progress: DeliveryProgressModel) => render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DeliveryProgress progress={progress} workitemId="100" />
    </QueryClientProvider>);
  const twoAgents = (): DeliveryProgressModel => ({
    steps: [],
    agents: [
      { agentId: 41, agentName: 'AW Full-stack Dev', status: 'failed', durationMs: null, steps: [] },
      { agentId: 43, agentName: 'Chief of Staff', status: 'pending', durationMs: null, steps: [] },
    ],
  });

  it('keeps each agent’s rounds inside its own block card', async () => {
    recovery([
      { restart_round: 3, status: 'STARTED', dispatch_id: 88, agent_id: 41, agent_name: 'AW Full-stack Dev', gmt_create: '2026-11-24T10:42:00Z' },
      { restart_round: 2, status: 'SUPERSEDED', dispatch_id: 80, agent_id: 41, agent_name: 'AW Full-stack Dev', gmt_create: '2026-11-24T10:20:00Z' },
      { restart_round: 2, status: 'FAILED', stop_reason: 'Agent is offline', agent_id: 43, agent_name: 'Chief of Staff', gmt_create: '2026-11-24T10:09:00Z' },
    ]);
    renderScoped(twoAgents());
    const failing = await screen.findByTestId('recovery-controls', {}, { timeout: 3000 });
    const rows = within(screen.getByTestId('delivery-rail')).getAllByTestId('delivery-agent-row');
    const devRow = rows.find(row => row.textContent?.includes('AW Full-stack Dev'))!;
    const chiefRow = rows.find(row => row.textContent?.includes('Chief of Staff'))!;
    const devBlock = devRow.closest('.aw-agent-block') as HTMLElement;
    const chiefBlock = chiefRow.closest('.aw-agent-block') as HTMLElement;
    // The attention block uses in-section collapsing; non-attention blocks use a one-line summary, with attribution carried by the block card structure.
    expect(devBlock).toHaveClass('is-open');
    expect(devBlock.contains(failing)).toBe(false);
    expect(chiefBlock.contains(failing)).toBe(true);
    expect(failing).toHaveTextContent('Round 2 start');
    expect(failing).toHaveTextContent('Agent is offline');
    const section = within(devBlock).getByTestId('delivery-restart-rounds');
    expect(within(section).getByText('Delivery start records')).toBeInTheDocument();
    expect(within(section).queryByText('Round 3')).not.toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: /All 2 rounds/ }));
    expect(within(section).getByText('Round 3')).toBeInTheDocument();
    expect(within(section).getByText('Dispatch #88')).toBeInTheDocument();
    expect(within(section).getByText('Dispatch #80')).toBeInTheDocument();
  });

  it('adds a block for a restart target agent that never produced a dispatch', async () => {
    recovery([
      { restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline', agent_id: 43, agent_name: 'Chief of Staff', gmt_create: '2026-11-24T10:09:00Z' },
    ]);
    renderScoped({ steps: [], executions: [],
      agents: [{ agentId: 41, agentName: 'AW Full-stack Dev', status: 'failed', durationMs: null, steps: [] }] });
    const chiefRow = await screen.findByText('Chief of Staff', {}, { timeout: 3000 });
    const row = chiefRow.closest('[data-testid="delivery-agent-row"]');
    expect(row).not.toBeNull();
    const summary = screen.getByTestId('recovery-controls');
    expect(row!.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(summary).toHaveTextContent('Agent is offline');
  });

  it('shows a failed historical round without assigning it to any agent', async () => {
    recovery([
      { restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline', agent_id: null, agent_name: null, gmt_create: '2026-11-24T10:09:00Z' },
    ]);
    renderScoped(twoAgents());
    const history = await screen.findByTestId('delivery-restart-rounds');
    expect(history).toHaveTextContent('Delivery starts without a recorded worker');
    expect(history).toHaveTextContent('Agent is offline');
    expect(screen.getByTestId('delivery-rail')).not.toContainElement(history);
    expect(screen.queryByTestId('recovery-controls')).not.toBeInTheDocument();
  });

  it('falls back to an em dash for a re-dispatched target whose name was not persisted', async () => {
    recovery([
      { restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline', agent_id: 43, agent_name: null, gmt_create: '2026-11-24T10:09:00Z' },
      { restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline', agent_id: null, agent_name: null, gmt_create: '2026-11-24T10:08:00Z' },
    ]);
    renderScoped({ steps: [], executions: [],
      agents: [{ agentId: 41, agentName: 'AW Full-stack Dev', status: 'failed', durationMs: null, steps: [] }] });
    const rows = () => within(screen.getByTestId('delivery-rail')).getAllByTestId('delivery-agent-row');
    await waitFor(() => expect(rows()).toHaveLength(2), { timeout: 3000 });
    const names = rows().map((row) => row.querySelector('.aw-agent-name')?.textContent);
    expect(names).toContain('AW Full-stack Dev');
    expect(names).toContain('—');
  });
});

describe('DeliveryProgress workbench dispatch isolation', () => {
  const snapshotProgress = (): DeliveryProgressModel => {
    const attempts: DispatchAttempt[] = [
      { dispatchId: 401, agentId: 41, agentName: 'Developer raw', executorName: 'runner-old', status: 'FAILED', startedAt: '2026-10-21T04:00:00Z', endedAt: '2026-10-21T04:01:00Z', durationMs: 60_000,
        stepTimings: [{ stepId: 101, name: 'First-round analysis original', status: 'done', durationMs: 20_000 }, { stepId: 102, name: 'First-round pending implementation original', status: 'pending', durationMs: null }] },
      { dispatchId: 402, agentId: 41, agentName: 'Developer raw', executorName: 'runner-current', status: 'RUNNING', startedAt: '2026-10-21T04:02:00Z', endedAt: null, durationMs: 120_000,
        stepTimings: [{ stepId: 101, name: 'This-round analysis original', status: 'done', durationMs: 10_000 }, { stepId: 102, name: 'This-round implementation original', status: 'active', durationMs: 50_000 }, { stepId: 103, name: 'This-round pending verification original', status: 'pending', durationMs: null }] },
    ];
    return {
      steps: [], executions: attempts,
      agents: [{ agentId: 41, agentName: 'Developer raw', status: 'active', durationMs: 9_000_000, usage: { credits: 999 },
        steps: [101, 102, 103, 104].map(stepId => ({ stepId, currentDispatchId: 402, name: `Cumulative step ${stepId}`, status: stepId === 102 ? 'active' : 'done', executorName: null,
          durationMs: 3_000_000, usage: { credits: 777 }, subSteps: null, attempts: stepId === 102 ? attempts : null })) }],
      processGraph: {
        nodes: attempts.map(attempt => ({ key: `dispatch:${attempt.dispatchId}`, dispatchId: attempt.dispatchId, agentId: 41, agentName: 'Developer raw', stepName: attempt.dispatchId === 401 ? 'First-round entry' : 'This-round entry', status: attempt.status, durationMs: attempt.durationMs })),
        edges: [{ sourceKey: 'dispatch:401', targetKey: 'dispatch:402', sourceDispatchId: 401, targetDispatchId: 402, type: 'CONTINUE', label: 'Continue' }],
      },
    };
  };

  it('keeps seven ordered tabs, normal empty controls and selection/tab across grouping and sidebar changes', async () => {
    render(<DeliveryProgress progress={snapshotProgress()} />);
    const workbench = await openWorkbench();
    const tabs = within(workbench).getAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['Terminal', 'Recent activity', 'Control history', 'Execution details', 'Trace timeline', 'SDLC step duration', 'Artifacts (0)']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    const layout = workbench.querySelector('.delivery-workbench-layout') as HTMLElement;
    expect(layout.style.getPropertyValue('--delivery-rail-width')).toBe('228px');
    const grouping = within(workbench).getByRole('group', { name: 'Execution trail grouping' });
    expect(within(grouping).getByRole('button', { name: 'By agent' })).toHaveAttribute('aria-pressed', 'true');
    expect(workbench.querySelectorAll('.delivery-workbench-agent-group')).toHaveLength(1);
    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 401/ }));
    fireEvent.click(tabs[2]);
    await waitFor(() => expect(within(workbench).getByText('No control records')).toBeVisible());
    expect(within(workbench).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(within(grouping).getByRole('button', { name: 'By time' }));
    expect(workbench.querySelectorAll('.delivery-workbench-agent-group')).toHaveLength(0);
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 401');
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(within(workbench).getByRole('button', { name: /Dispatch 401/ })).toHaveAttribute('aria-pressed', 'true');
    const resizer = within(workbench).getByRole('separator', { name: 'Sidebar width' });
    fireEvent.keyDown(resizer, { key: 'ArrowRight' });
    expect(layout.style.getPropertyValue('--delivery-rail-width')).toBe('236px');
    expect(resizer).toHaveAttribute('aria-valuenow', '236');
    fireEvent.doubleClick(resizer);
    expect(layout.style.getPropertyValue('--delivery-rail-width')).toBe('228px');
    fireEvent.click(within(workbench).getByRole('button', { name: 'Hide sidebar' }));
    expect(workbench.querySelector('aside')).not.toBeVisible();
    fireEvent.click(within(workbench).getByRole('button', { name: 'Show sidebar' }));
    fireEvent.click(within(grouping).getByRole('button', { name: 'By agent' }));
    expect(workbench.querySelector('aside')).toBeVisible();
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 401');
  });

  it('uses selected and historical timing snapshots instead of accumulated stages, durations or pending records', async () => {
    render(<DeliveryProgress progress={snapshotProgress()} />);
    const workbench = await openDetails();
    const stages = within(workbench).getByLabelText('Execution stages');
    const stageNames = (scope: HTMLElement) => within(scope).getAllByRole('button').filter(button => !button.classList.contains('is-all')).map(button => button.querySelector(':scope > span:nth-child(2)')?.textContent);
    expect(within(stages).getByRole('button', { name: 'All stages' })).toHaveAttribute('aria-pressed', 'true');
    expect(stageNames(stages)).toEqual(['This-round analysis original', 'This-round implementation original', 'This-round pending verification original']);
    expect(within(workbench).getByTestId('delivery-step-101')).toHaveTextContent('10s');
    expect(within(workbench).getByTestId('delivery-step-102')).toHaveTextContent('50s');
    expect(within(workbench).queryByTestId('delivery-step-104')).not.toBeInTheDocument();
    expect(within(workbench).queryByText(/Cumulative step|50m|2h 30m|999 credits|777 credits/)).not.toBeInTheDocument();
    expect(workbench.querySelector('.delivery-workbench-detail-heading')).toHaveTextContent('2m');
    fireEvent.click(within(stages).getByRole('button', { name: /This-round pending verification original$/ }));
    await waitFor(() => expect(within(workbench).getByText('Inactive')).toBeVisible());
    expect(within(workbench).queryByTestId('delivery-step-103')).not.toBeInTheDocument();
    expect(within(workbench).queryByTestId('dispatch-activities-402')).not.toBeInTheDocument();
    // Clicking the selected stage again clears the filter, back to all stages
    fireEvent.click(within(stages).getByRole('button', { name: /This-round pending verification original$/ }));
    expect(within(stages).getByRole('button', { name: 'All stages' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(workbench).getByTestId('delivery-step-101')).toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 401/ }));
    expect(stageNames(within(workbench).getByLabelText('Execution stages'))).toEqual(['First-round analysis original', 'First-round pending implementation original']);
    expect(within(workbench).getByTestId('delivery-step-101')).toHaveTextContent('20s');
    expect(workbench.querySelector('.delivery-workbench-detail-heading')).toHaveTextContent('Developer raw1m');
    expect(within(workbench).queryByText('This-round pending verification original')).not.toBeInTheDocument();
    expect(within(workbench).queryByTestId('delivery-step-102')).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('tab', { name: 'SDLC step duration' }));
    const chart = within(workbench).getByTestId('step-duration-chart');
    expect(chart).toHaveTextContent('Execution #401');
    expect(chart).toHaveTextContent('Recorded step time: 20s');
    expect(chart).not.toHaveTextContent('This-round implementation original');
  });

  it('clears an open artifact preview when the followed dispatch changes', async () => {
    server.use(
      http.get('/api/artifacts/901/preview', () => HttpResponse.text('# Current dispatch artifact\nraw AI content', { headers: { 'Content-Type': 'text/markdown' } })),
      http.get('/api/artifacts/901/download', () => HttpResponse.json({ success: true, code: '0', data: 'https://oss.example/current.md' })),
    );
    const progress = snapshotProgress();
    const artifacts: Artifact[] = [{ id: 901, workitemId: 100, dispatchId: 402, name: 'artifacts/output/handoff/current.md', type: 'HANDOFF', size: 50, gmtCreate: '' }];
    const { rerender } = render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    const workbench = await openArtifacts();
    fireEvent.click(await within(workbench).findByRole('button', { name: 'Preview artifact artifacts/output/handoff/current.md' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Current dispatch artifact' })).toBeVisible());
    const next: DeliveryProgressModel = { ...progress, executions: [...progress.executions!.map(attempt => attempt.dispatchId === 402 ? { ...attempt, status: 'SUCCEEDED' } : attempt),
      { dispatchId: 403, agentId: 41, agentName: 'Developer raw', executorName: null, status: 'RUNNING', startedAt: null, durationMs: 1000, stepTimings: [] }] };
    rerender(<DeliveryProgress progress={next} artifacts={artifacts} />);
    // The rail entry pins agent 41 and follows its latest execution; new Dispatch 403 automatically becomes the current session.
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 403');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Current dispatch artifact' })).not.toBeInTheDocument());
    expect(within(workbench).getByRole('tab', { name: /^Artifacts \(/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('does not borrow latest stages for historical dispatches without timing snapshots', async () => {
    const progress = snapshotProgress();
    progress.executions![0].stepTimings = null;
    render(<DeliveryProgress progress={progress} />);
    const workbench = await openDetails();
    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 401/ }));
    expect(within(workbench).getByLabelText('Execution stages')).toBeEmptyDOMElement();
    expect(within(workbench).queryByTestId('delivery-step-102')).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 402/ }));
    expect(within(workbench).getByTestId('delivery-step-102')).toHaveTextContent('This-round implementation original');
  });

  it('draws one segment per actual nonpending stage with an N-stage count', () => {
    render(<DeliveryProgress progress={snapshotProgress()} />);
    const nodes = screen.getAllByTestId('execution-graph-worker');
    expect(within(nodes[0]).getByTestId('execution-graph-stage-count')).toHaveTextContent('1 stage');
    expect(within(nodes[1]).getByTestId('execution-graph-stage-count')).toHaveTextContent('2 stages');
    expect(Array.from(within(nodes[1]).getByTestId('execution-graph-stage-bar').querySelectorAll('rect')).map(cell => cell.getAttribute('data-stage-status'))).toEqual(['done', 'active']);
    expect(nodes[1]).not.toHaveTextContent('×');
  });

  it('keeps stage names off the node and lists every stage in the tooltip', async () => {
    const progress = snapshotProgress();
    progress.executions![1].stepTimings = [{ stepId: 100, name: 'Reused requirement', status: 'reused', durationMs: null }, ...progress.executions![1].stepTimings!];
    render(<DeliveryProgress progress={progress} />);
    const nodes = screen.getAllByTestId('execution-graph-worker');
    expect(nodes[1]).not.toHaveTextContent('This-round analysis original');
    expect(nodes[1]).not.toHaveTextContent('This-round entry');
    expect(within(nodes[1]).getByTestId('execution-graph-stage-bar').querySelector('[data-stage-status="reused"]')).toHaveAttribute('stroke-dasharray', '2 1.5');
    fireEvent.mouseOver(nodes[1]);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('#402 · ');
    expect(within(tooltip).getByTestId('execution-graph-stage-list')).toHaveTextContent('Reused requirementReusedThis-round analysis originalCompleted · 10sThis-round implementation originalIn progress · 50s');
    expect(tooltip).toHaveTextContent('Total 2m');
    expect(document.querySelector('.execution-graph-tip')).not.toBeNull();
  });

  it('keeps a real dispatch selectable in Trace even when its runtime has not reported a session or graph node', async () => {
    const progress = snapshotProgress();
    progress.processGraph = null;
    render(<DeliveryProgress progress={progress} />);
    const workbench = await openWorkbench();
    fireEvent.click(within(workbench).getByRole('button', { name: '1 earlier' }));
    fireEvent.click(within(workbench).getByRole('button', { name: /Dispatch 401/ }));
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Trace timeline' }));
    const trace = within(workbench).getByTestId('runtime-trace-drawer');
    expect(await within(trace).findByText('The runtime has not reported a session trace yet')).toBeInTheDocument();
    expect(trace).toHaveTextContent('Dispatch #401');
    expect(trace).not.toHaveTextContent('Dispatch #402');
    expect(document.querySelector('.ant-drawer')).toBeNull();
  });

  it('shows no-session emptiness without fabricating a dispatch from an agent plan', async () => {
    const progress = snapshotProgress();
    progress.executions = [];
    progress.processGraph = null;
    progress.agents![0].steps.forEach(step => { step.attempts = null; step.currentDispatchId = null; });
    render(<DeliveryProgress progress={progress} />);
    const workbench = await openDetails();
    const detailsPanel = await within(workbench).findByRole('tabpanel', { name: 'Execution details' });
    expect(within(detailsPanel).getByText('No execution session available')).toBeVisible();
    expect(within(workbench).queryByTestId('live-activity-dispatch-select')).not.toBeInTheDocument();
    expect(within(workbench).queryByLabelText('Execution stages')).not.toBeInTheDocument();
    expect(within(workbench).queryByRole('button', { name: /Execution history/ })).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Trace timeline' }));
    const tracePanel = await within(workbench).findByRole('tabpanel', { name: 'Trace timeline' });
    expect(within(tracePanel).getByText('No execution session available')).toBeVisible();
    expect(within(workbench).queryByTestId('runtime-trace-dispatch-summary')).not.toBeInTheDocument();
  });

  it('retains a pinned historical Trace when current execution hands off, and follows only on explicit return', async () => {
    const progress = snapshotProgress();
    const { rerender } = render(<DeliveryProgress progress={progress} />);
    fireEvent.click(screen.getAllByTestId('execution-graph-worker')[0]);
    const workbench = await screen.findByTestId('delivery-workbench');
    await within(workbench).findByText('The runtime has not reported a session trace yet');
    const next: DeliveryProgressModel = { ...progress, executions: [...progress.executions!.map(attempt => attempt.dispatchId === 402 ? { ...attempt, status: 'SUCCEEDED' } : attempt),
      { dispatchId: 403, agentId: 42, agentName: 'Reviewer raw', executorName: 'runner-review', status: 'RUNNING', startedAt: null, durationMs: 5000, stepTimings: [] }] };
    rerender(<DeliveryProgress progress={next} />);
    expect(within(workbench).getByRole('alert')).toHaveTextContent('Handed off to Reviewer raw. The historical session you are viewing is retained.');
    expect(within(workbench).getByRole('tab', { name: 'Trace timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 401');
    expect(within(workbench).getByTestId('runtime-trace-dispatch-summary')).toHaveTextContent('Dispatch #401');
    fireEvent.click(within(workbench).getByRole('button', { name: 'Return to current execution' }));
    await waitFor(() => expect(within(workbench).getByTestId('runtime-trace-dispatch-summary')).toHaveTextContent('Dispatch #403'));
    expect(within(workbench).getByText('Following current execution')).toBeInTheDocument();
  });

  it('does not load or poll Trace while its tab or workbench is hidden', async () => {
    const load = vi.spyOn(workitemApi, 'getRuntimeTrace');
    render(<DeliveryProgress progress={snapshotProgress()} />);
    expect(load).not.toHaveBeenCalled();
    const workbench = await openExecutionLog();
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Trace timeline' }));
    await within(workbench).findByText('The runtime has not reported a session trace yet');
    expect(load).toHaveBeenCalledWith(402, null);
    vi.useFakeTimers();
    try {
      fireEvent.click(within(workbench).getByRole('tab', { name: 'Control history' }));
      const hiddenCalls = load.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(load).toHaveBeenCalledTimes(hiddenCalls);
      expect(within(workbench).queryByTestId('runtime-trace-drawer')).not.toBeInTheDocument();
      fireEvent.click(within(workbench).getByRole('tab', { name: 'Trace timeline' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      fireEvent.click(document.querySelector('.delivery-workbench-modal .ant-modal-close') as HTMLElement);
      const closedCalls = load.mock.calls.length;
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(load.mock.calls.slice(closedCalls)).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it.each(['Enter', ' '])('activates graph edge and node with the %j key without dragging', async key => {
    render(<DeliveryProgress progress={snapshotProgress()} />);
    const viewport = screen.getByTestId('execution-graph-viewport');
    const pan = viewport.getAttribute('data-pan');
    fireEvent.keyDown(screen.getByTestId('execution-graph-edge'), { key });
    expect(screen.getByTestId('execution-graph-detail-panel')).toHaveTextContent('Dispatch 401 → 402');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getAllByTestId('execution-graph-worker')[0], { key });
    const workbench = await screen.findByTestId('delivery-workbench');
    expect(within(workbench).getByRole('tab', { name: 'Trace timeline' })).toHaveAttribute('aria-selected', 'true');
    expect(within(workbench).getByTestId('live-activity-dispatch-select')).toHaveTextContent('Dispatch 401');
    expect(viewport).toHaveAttribute('data-pan', pan);
  });

  it('fits many lanes below the old 0.45 minimum without clipping the graph', () => {
    const progress = snapshotProgress();
    progress.processGraph = { nodes: Array.from({ length: 20 }, (_, index) => ({ key: `dispatch:${500 + index}`, dispatchId: 500 + index, agentId: index, agentName: `Lane ${index}`, stepName: `Entry ${index}`, status: 'SUCCEEDED', durationMs: 0 })), edges: [] };
    render(<DeliveryProgress progress={progress} />);
    const viewport = screen.getByTestId('execution-graph-viewport');
    const zoom = Number(viewport.getAttribute('data-zoom'));
    expect(zoom).toBeGreaterThan(0);
    expect(zoom).toBeLessThan(0.45);
    expect(2384 * zoom).toBeLessThan(680);
    expect(1544 * zoom).toBeLessThan(420);
    expect(viewport.getAttribute('data-pan')).not.toBe('0,0');
    fireEvent.click(screen.getByRole('button', { name: 'Fit width' }));
    expect(Number(viewport.getAttribute('data-zoom'))).toBeLessThan(0.45);
    expect(screen.getAllByTestId('execution-graph-lane')).toHaveLength(20);
  });

  it.each([{ available: true, credits: 0, label: '0 credits' }, { available: true, credits: 7.25, label: '7.25 credits' }, { available: false, credits: 99, label: 'Credits not recorded for this Dispatch' }])('loads $label lazily for graph tooltip/detail and selected dispatch details', async ({ available, credits, label }) => {
    const requested: number[] = [];
    server.use(http.get('/api/dispatches/:dispatchId/runtime-trace', ({ params }) => {
      requested.push(Number(params.dispatchId));
      return HttpResponse.json({ success: true, code: '0', data: traceFixture(Number(params.dispatchId), { available, credits }) });
    }));
    render(<DeliveryProgress progress={snapshotProgress()} />);
    expect(requested).toEqual([]);
    const node = screen.getAllByTestId('execution-graph-worker')[0];
    fireEvent.mouseOver(node);
    const tooltip = await screen.findByRole('tooltip');
    await waitFor(() => expect(tooltip).toHaveTextContent(label));
    expect(tooltip).not.toHaveTextContent('999 credits');
    expect(tooltip).not.toHaveTextContent('777 credits');
    expect(requested).toContain(401);
    expect(requested).not.toContain(402);
    fireEvent.mouseOut(node);
    fireEvent.click(node);
    const detail = screen.getByTestId('execution-graph-detail-panel');
    await waitFor(() => expect(detail).toHaveTextContent(label));
    expect(detail).not.toHaveTextContent('999 credits');
    const workbench = await screen.findByTestId('delivery-workbench');
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Execution details' }));
    const heading = workbench.querySelector('.delivery-workbench-detail-heading')!;
    await waitFor(() => expect(heading).toHaveTextContent(label));
    if (!available) {
      expect(detail).not.toHaveTextContent('99 credits');
      expect(heading).not.toHaveTextContent('99 credits');
    }
  });
});

describe('convergeStepsForTerminalStatus', () => {
  const makeStep = (stepId: number, name: string, status: DeliveryStep['status']): DeliveryStep => ({
    stepId,
    name,
    status,
    executorName: null,
    error: null,
    subSteps: null,
    durationMs: null,
    attempts: null,
  });

  it('keeps statuses unchanged without a terminal status', () => {
    const steps = [makeStep(1, 'Step one', 'done'), makeStep(2, 'Step two', 'active'), makeStep(3, 'Step three', 'pending')];
    expect(convergeStepsForTerminalStatus(steps, null).map((step) => step.status)).toEqual(['done', 'active', 'pending']);
    expect(convergeStepsForTerminalStatus(steps, 'RUNNING').map((step) => step.status)).toEqual(['done', 'active', 'pending']);
  });

  it('converges active steps to done when the run succeeded', () => {
    const steps = [makeStep(1, 'Step one', 'done'), makeStep(2, 'Step two', 'active'), makeStep(3, 'Step three', 'active')];
    expect(convergeStepsForTerminalStatus(steps, 'SUCCEEDED').map((step) => step.status)).toEqual(['done', 'done', 'done']);
  });

  it('marks only the last active step failed and earlier active steps done when the run failed', () => {
    const steps = [makeStep(1, 'Step one', 'active'), makeStep(2, 'Step two', 'done'), makeStep(3, 'Step three', 'active')];
    expect(convergeStepsForTerminalStatus(steps, 'FAILED').map((step) => step.status)).toEqual(['done', 'done', 'failed']);
  });

  it('converges active steps to cancelled when the run was cancelled', () => {
    const steps = [makeStep(1, 'Step one', 'done'), makeStep(2, 'Step two', 'active')];
    expect(convergeStepsForTerminalStatus(steps, 'CANCELLED').map((step) => step.status)).toEqual(['done', 'cancelled']);
  });

  it('treats a closed workitem status as succeeded', () => {
    const steps = [makeStep(1, 'Step one', 'active')];
    expect(convergeStepsForTerminalStatus(steps, '已关闭').map((step) => step.status)).toEqual(['done']);
    expect(convergeStepsForTerminalStatus(steps, 'closed').map((step) => step.status)).toEqual(['done']);
  });

  it('converges active sub-steps together with their step', () => {
    const steps: DeliveryStep[] = [{
      ...makeStep(1, 'Step one', 'active'),
      subSteps: [{ name: 'Substep', status: 'active' }],
    }];
    expect(convergeStepsForTerminalStatus(steps, 'SUCCEEDED')[0].subSteps?.[0].status).toBe('done');
    expect(convergeStepsForTerminalStatus(steps, 'CANCELLED')[0].subSteps?.[0].status).toBe('cancelled');
    expect(convergeStepsForTerminalStatus(steps, 'FAILED')[0].subSteps?.[0].status).toBe('failed');
  });
});

describe('DeliveryProgress terminal convergence rendering', () => {
  const makeStep = (stepId: number, name: string, status: DeliveryStep['status']): DeliveryStep => ({
    stepId,
    name,
    status,
    executorName: null,
    error: null,
    subSteps: null,
    durationMs: null,
    attempts: null,
  });

  it('shows Completed instead of a spinning step when the run succeeded with an incomplete event stream', () => {
    render(<DeliveryProgress steps={[makeStep(1, 'Step one', 'done'), makeStep(2, 'Step two', 'active')]} terminalStatus="SUCCEEDED" />);
    expect(within(screen.getByTestId('delivery-step-2')).getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
  });

  it('shows the last started step as failed and earlier ones completed when the run failed', () => {
    render(<DeliveryProgress steps={[makeStep(1, 'Step one', 'active'), makeStep(2, 'Step two', 'active')]} terminalStatus="FAILED" />);
    expect(within(screen.getByTestId('delivery-step-1')).getByText('Completed')).toBeInTheDocument();
    expect(within(screen.getByTestId('delivery-step-2')).getByText('Failed')).toBeInTheDocument();
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
  });

  it('shows the running step as cancelled when the run was cancelled', () => {
    render(<DeliveryProgress steps={[makeStep(1, 'Step one', 'active')]} terminalStatus="CANCELLED" />);
    expect(within(screen.getByTestId('delivery-step-1')).getByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
  });

  it.each(['FAILED', 'SUCCEEDED', 'CANCELED', 'CANCELLED'])('converges the agent card for %s', (terminal) => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{ agentId: 41, agentName: 'Execution Agent', status: 'active', durationMs: null,
        steps: [{
          ...makeStep(5, 'Execution step', 'active'),
          attempts: [{ dispatchId: 305, agentName: 'Execution Agent', executorName: null, status: 'RUNNING', error: null, startedAt: null, durationMs: 1000 }],
        }] }],
    };
    render(<DeliveryProgress progress={progress} terminalStatus={terminal} />);
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
    expect(screen.getAllByText(terminal === 'FAILED' ? 'Failed' : terminal === 'SUCCEEDED' ? 'Completed' : 'Cancelled').length).toBeGreaterThan(0);
  });

  it('still renders active steps as running for non-terminal run statuses', () => {
    render(<DeliveryProgress steps={[makeStep(1, 'Step one', 'active')]} terminalStatus="RUNNING" />);
    expect(within(screen.getByTestId('delivery-step-1')).getByText('Running')).toBeInTheDocument();
  });

  it('converges agent steps inside the agent panel when the run reached a terminal state', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'Execution Agent',
        status: 'active',
        durationMs: null,
        steps: [{ ...makeStep(5, 'Execution step', 'active'), currentDispatchId: 305,
          attempts: [{ dispatchId: 305, agentId: 41, agentName: 'Execution Agent', executorName: null, status: 'SUCCEEDED', startedAt: null, durationMs: 1000 }] }],
      }],
    };
    render(<DeliveryProgress progress={progress} terminalStatus="SUCCEEDED" />);
    await openDetails();
    const stepCard = screen.getByTestId('delivery-step-5');
    expect(within(stepCard).getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
  });
});

describe('DeliveryProgress usage display', () => {
  it('keeps selected dispatch details compact without inheriting accumulated agent or step credits', async () => {
    server.use(http.get('/api/dispatches/301/runtime-trace', () => HttpResponse.json({ success: true, code: '0', data: traceFixture(301, { available: true, credits: 12.34, inputTokens: 500, outputTokens: 100, totalTokens: 600 }) })));
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 41,
        agentName: 'AW Full-stack Dev',
        status: 'finished',
        durationMs: 1_050_000,
        usage: { model: 'auto', inputTokens: 800_000, outputTokens: 200_000, credits: 82.61 },
        steps: [{
          stepId: 101,
          name: 'Code implementation',
          status: 'done',
          agentName: 'AW Full-stack Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 1_050_000,
          usage: { inputTokens: 800_000, outputTokens: 200_000, credits: 82.61 },
          attempts: [
            { dispatchId: 301, agentName: 'AW Full-stack Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 1_050_000 },
          ],
        }],
      }],
    };
    const artifacts: Artifact[] = [
      { id: 1, workitemId: 100, dispatchId: 301, name: 'dev-summary.md', type: 'MARKDOWN', size: 1024, gmtCreate: '' },
      { id: 2, workitemId: 100, dispatchId: 301, name: 'run.log', type: 'TEXT', size: 128, gmtCreate: '' },
    ];

    render(<DeliveryProgress progress={progress} artifacts={artifacts} />);
    const workbench = await openDetails();
    expect(await within(workbench).findByText('12.34 credits')).toBeInTheDocument();
    expect(within(workbench).queryByText('82.61 credits')).not.toBeInTheDocument();
    expect(within(workbench).getByTestId('delivery-step-101')).not.toHaveTextContent('credits');
    expect(screen.queryByText('1M')).not.toBeInTheDocument();
    expect(screen.queryByText(/tokens/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/💰/)).not.toBeInTheDocument();
    expect(screen.queryByText('2 artifacts')).not.toBeInTheDocument();
    expect(screen.queryByText('No artifacts')).not.toBeInTheDocument();
    expect(screen.getAllByText('Artifacts (2)').length).toBeGreaterThan(0);
  });

  it('hides the usage badge when the backend still reports tokens without credits', () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 42,
        agentName: 'AW Full-stack Dev',
        status: 'finished',
        durationMs: 60_000,
        usage: { model: 'auto', inputTokens: 800_000, outputTokens: 200_000 },
        steps: [{
          stepId: 201,
          name: 'Code implementation',
          status: 'done',
          agentName: 'AW Full-stack Dev', executorName: null,
          error: null,
          subSteps: null,
          durationMs: 60_000,
          usage: { inputTokens: 800_000, outputTokens: 200_000 },
          attempts: [{ dispatchId: 201, agentName: 'AW Full-stack Dev', executorName: null, status: 'SUCCEEDED', error: null, startedAt: null, durationMs: 60_000 }],
        }],
      }],
    };

    render(<DeliveryProgress progress={progress} />);

    expect(screen.getAllByText('AW Full-stack Dev').length).toBeGreaterThan(0);
    // The rail's static "Total credits" KPI label is always present (em-dash value without credits); the usage badge renders "<amount> credits".
    expect(screen.queryByText(/\d[\d.,]* credits/)).not.toBeInTheDocument();
    expect(screen.queryByText('1M')).not.toBeInTheDocument();
    expect(screen.queryByText(/tokens/i)).not.toBeInTheDocument();
  });

  it('removes the standalone workbench button and keeps the agent row as the only entry', async () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{
        agentId: 42, agentName: 'AW Full-stack Dev', status: 'failed', durationMs: 60_000,
        steps: [{
          stepId: 201, name: 'Code implementation', status: 'failed', agentName: 'AW Full-stack Dev', executorName: null,
          error: null, subSteps: null, durationMs: 60_000,
          attempts: [{ dispatchId: 201, agentName: 'AW Full-stack Dev', executorName: null, status: 'FAILED', error: null, startedAt: null, durationMs: 60_000 }],
        }],
      }],
    };
    render(<DeliveryProgress progress={progress} />);
    expect(screen.queryByTestId('delivery-enter-workbench')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('delivery-current-execution'));
    expect(screen.queryByTestId('delivery-workbench')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('delivery-agent-row'));
    expect(await screen.findByTestId('delivery-workbench')).toBeInTheDocument();
  });

  it('renders no workbench entry when the squad has no execution yet', () => {
    const progress: DeliveryProgressModel = {
      steps: [],
      agents: [{ agentId: 42, agentName: 'AW Full-stack Dev', status: 'pending', durationMs: null, steps: [] }],
    };
    render(<DeliveryProgress progress={progress} />);
    expect(screen.queryByTestId('delivery-agent-row')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View execution' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('delivery-enter-workbench')).not.toBeInTheDocument();
  });
});

describe('DeliveryProgress notice and rail fallbacks', () => {
  it('surfaces the delivery-closed notice above an active squad', () => {
    render(<DeliveryProgress progress={{
      steps: [], executions: [], closed: true,
      agents: [{ agentId: 42, agentName: 'AW Full-stack Dev', status: 'active', durationMs: 60_000, steps: [] }],
    }} />);
    expect(screen.getByText('Delivery closed')).toBeInTheDocument();
    expect(screen.getByText(/Closing delivery stops all unfinished executions/)).toBeInTheDocument();
  });

  it('surfaces the delivery-closed notice before any agent exists', () => {
    render(<DeliveryProgress progress={{ steps: [], executions: [], closed: true, agents: [] }} />);
    expect(screen.getByText('Delivery closed')).toBeInTheDocument();
    expect(screen.queryByTestId('delivery-rail')).not.toBeInTheDocument();
  });

  it('explains a squad whose agents have not joined any dispatch yet', () => {
    render(<DeliveryProgress progress={{ steps: [], executions: [], agents: [
      { agentId: 42, agentName: 'AW Full-stack Dev', status: 'pending', durationMs: null, steps: [] },
      { agentId: 43, agentName: 'Chief of Staff', status: 'pending', durationMs: null, steps: [] },
    ] }} />);
    expect(screen.getByText(/2 digital workers in the delivery squad have not joined yet/)).toBeInTheDocument();
    expect(screen.getByTestId('delivery-current-execution')).toHaveTextContent('No execution yet');
  });

  it('renders a dot mark and no dispatch count for a nameless agent without executions', () => {
    render(<DeliveryProgress progress={{ steps: [], executions: [], agents: [
      { agentId: 42, agentName: '  ', status: 'active', durationMs: null, steps: [] },
    ] }} />);
    const row = screen.getByTestId('delivery-agent-row');
    expect(row.querySelector('.aw-fn-mark')).toHaveTextContent('·');
    expect(row.querySelector('.aw-agent-meta:not(.is-credits)')).toBeNull();
  });
});
