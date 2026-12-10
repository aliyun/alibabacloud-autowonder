import { afterEach as resetAfterEach } from 'vitest';
import { useAuthStore } from '@/shared/auth/store';
import { message } from 'antd';
import { act } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { createAppRoutes } from '@/app/router';
import { i18n } from '@/shared/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { ScheduledTaskRunDetailPage } from './ScheduledTaskRunDetailPage';

vi.mock('@/shared/realtime/useRealtime', () => ({ useRealtime: () => undefined }));
beforeEach(() => useAuthStore.setState({ accessLevel: 'READ_WRITE' }));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/scheduled-task-runs/10482']}><Routes><Route path="/scheduled-task-runs/:runId" element={<ScheduledTaskRunDetailPage />} /></Routes></MemoryRouter></QueryClientProvider>);
}

const mockParticipants = [
  { userId: 12, targetType: 'AGENT', name: 'Bug analysis agent', displayId: null, role: 'AGENT', roleName: 'Executor', isAgent: true, online: true, status: null, executorStatus: null },
  { userId: 5, targetType: 'HUMAN', name: 'Zhang San', displayId: null, role: 'HUMAN', roleName: 'Observer', isAgent: false, online: false, status: null, executorStatus: null },
];

const mockDeliveryProgress = {
  steps: [
    { stepId: 1, name: 'Code analysis', status: 'done', agentName: 'Bug analysis agent', executorName: null, error: null, subSteps: null, durationMs: 12000, attempts: null },
    { stepId: 2, name: 'Fix verification', status: 'active', agentName: 'Bug analysis agent', executorName: null, error: null, subSteps: null, durationMs: null, attempts: null },
  ],
  totalDurationMs: 12000,
};

describe('ScheduledTaskRunDetailPage', () => {
  it('renders dual-panel layout with participants and delivery progress', async () => {
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'FAILED', currentAgentId: 12, currentStepId: 9, version: 2 } })),
      http.get('/api/scheduled-task-runs/10482/comments', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/artifacts', () => HttpResponse.json({ success: true, code: '0', message: '', data: [{ id: 3, fileName: 'failure-analysis.md', name: 'failure-analysis.md' }] })),
      http.get('/api/scheduled-task-runs/10482/derived-workitems', () => HttpResponse.json({ success: true, code: '0', message: '', data: [{ id: 13892, title: 'BUG #13892' }] })),
      http.get('/api/scheduled-task-runs/10482/participants', () => HttpResponse.json({ success: true, code: '0', message: '', data: mockParticipants })),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', message: '', data: mockDeliveryProgress })),
    );
    renderPage();
    expect(await screen.findByText('Run #10482')).toBeInTheDocument();
    // The run is FAILED: both the status tag and the converged last active step show failure
    expect(screen.getAllByText('Failed')).toHaveLength(2);
    expect(within(screen.getByTestId('delivery-step-1')).getByText(/Completed/)).toBeInTheDocument();
    expect(within(screen.getByTestId('delivery-step-2')).getByText('Failed')).toBeInTheDocument();
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
    // The members panel is a card like the other right-column panels; "Members" is the accessible name of the member tab group
    expect(screen.getByText('Squad members')).toBeInTheDocument();
    expect(await screen.findByRole('tablist', { name: 'Members' })).toBeInTheDocument();
    expect(await screen.findByText('Bug analysis agent')).toBeInTheDocument();
    expect(await screen.findByText('Code analysis')).toBeInTheDocument();
    expect(await screen.findByText('Fix verification')).toBeInTheDocument();
    // The standalone "Run artifacts" card was removed; artifacts appear only under each agent in the delivery progress tracker
    expect(screen.queryByText('Run artifacts')).not.toBeInTheDocument();
    expect(screen.queryByText('failure-analysis.md')).not.toBeInTheDocument();
    expect(screen.getByText('BUG #13892')).toBeInTheDocument();

    const scrollRegion = screen.getByTestId('scheduled-run-scroll-region');
    const scrollArea = screen.getByTestId('scheduled-run-left-scroll');
    const commentBar = screen.getByTestId('scheduled-run-sticky-comment');
    expect(scrollRegion).toHaveStyle({ position: 'relative', flex: '1', minHeight: '0', overflow: 'visible' });
    expect(scrollRegion.contains(scrollArea)).toBe(true);
    // Isomorphic to the 05 work item detail: the left column is white blocks on a gray canvas, no longer a full-page frame
    expect(scrollArea).toHaveClass('aw-detail-canvas');
    expect(scrollArea).toHaveStyle({ overflowY: 'auto' });
    // Prototype 12: the comment box docks at the bottom of the comments & timeline card (.aw-review-composer) and scrolls with the left column
    expect(scrollArea.contains(commentBar)).toBe(true);
    expect(commentBar.closest('.aw-review-composer')).not.toBeNull();
  });

  it('posts a comment to the Run resource', async () => {
    let contentMd = '';
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'RUNNING', version: 2 } })),
      http.get('/api/scheduled-task-runs/10482/comments', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/artifacts', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/derived-workitems', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/participants', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', message: '', data: { steps: [] } })),
      http.post('/api/scheduled-task-runs/10482/comments', async ({ request }) => { contentMd = (await request.json() as { contentMd: string }).contentMd; return HttpResponse.json({ success: true, code: '0', message: '', data: { id: 1, contentMd } }); }),
    );
    renderPage();
    fireEvent.change(await screen.findByPlaceholderText(/Comment on this run/), { target: { value: 'Please add the failure logs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(contentMd).toBe('Please add the failure logs'));
  });

  it('force cancels an active run after confirmation', async () => {
    let cancelSearch = '';
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'RUNNING', version: 2 } })),
      http.get('/api/scheduled-task-runs/10482/comments', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/artifacts', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/derived-workitems', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/participants', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', message: '', data: { steps: [] } })),
      http.post('/api/scheduled-task-runs/10482/cancel', ({ request }) => {
        cancelSearch = new URL(request.url).search;
        return HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'CANCELED', version: 3 } });
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Force cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm force cancel' }));
    await waitFor(() => expect(cancelSearch).toContain('force=true'));
    expect(cancelSearch).toContain('version=2');
  });

  it('renders the run result as markdown in a dedicated panel', async () => {
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'SUCCEEDED', version: 2, resultSummary: '## Result summary\n\n- Item A done' } })),
      http.get('/api/scheduled-task-runs/10482/comments', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/artifacts', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/derived-workitems', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/participants', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', message: '', data: { steps: [] } })),
    );
    renderPage();
    expect(await screen.findByText('Execution result')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Result summary' })).toBeInTheDocument();
    expect(screen.getByText('Item A done')).toBeInTheDocument();
    expect(screen.queryByText('Result', { selector: '.ant-descriptions-item-label' })).not.toBeInTheDocument();
  });

  it('mounts the agent live activity panel from delivery progress agents', async () => {
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'RUNNING', version: 2 } })),
      http.get('/api/scheduled-task-runs/10482/comments', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/artifacts', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/derived-workitems', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/participants', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', message: '', data: {
        steps: [],
        agents: [{
          agentId: 12,
          agentName: 'Bug analysis agent',
          status: 'active',
          durationMs: 30000,
          steps: [{
            stepId: 9, name: 'Fix verification', status: 'active', agentName: 'Bug analysis agent', executorName: null,
            error: null, subSteps: null, durationMs: 30000,
            attempts: [{ dispatchId: 555, agentName: 'Bug analysis agent', executorName: null, status: 'RUNNING', error: null, startedAt: null, durationMs: 30000 }],
          }],
        }],
      } })),
      http.get('/api/dispatches/555/runtime-trace/activities', () => HttpResponse.json({ success: true, code: '0', message: '', data: { dispatchId: 555, activities: [] } })),
      http.get('/api/dispatches/555/runtime-trace/events', () => HttpResponse.json({ success: true, code: '0', message: '', data: { events: [], changed: true } })),
      http.get('/api/dispatches/555/live-activity', () => HttpResponse.json({ success: true, code: '0', message: '', data: {
        schemaVersion: '1', dispatchId: 555, agentId: 12, workitemId: null, sourceType: 'SCHEDULED_TASK_RUN',
        attempt: 1, dispatchStatus: 'RUNNING', changed: true, lastSeq: 1, lastUpdatedAt: '2026-09-02T10:00:00Z',
        currentAction: null,
        actions: [{ eventId: 'e1', seq: 1, eventTime: '2026-09-02T10:00:00Z', eventType: 'bash.started', actionType: 'COMMAND', summary: 'Running tests', status: 'RUNNING', stepId: null, stepKey: null, stepName: null, agentId: 12, dispatchId: 555, attempt: 1 }],
        totalActions: 1, truncated: false, awaitingRuntime: false,
      } })),
    );
    renderPage();
    expect(await screen.findByTestId('delivery-current-execution')).toBeInTheDocument();
    expect(screen.getByTestId('current-agent-name')).toHaveTextContent('Bug analysis agent');
    expect(await screen.findByText('Command execution')).toBeInTheDocument();
    expect(screen.queryByText('Running tests')).not.toBeInTheDocument();
    // Recent activity details live in the workbench modal: control history is a separate tab, not mixed into recent activity.
    fireEvent.click(screen.getByTestId('delivery-agent-row'));
    const workbench = await screen.findByTestId('delivery-workbench');
    expect(within(workbench).getAllByRole('tab').map(tab => tab.textContent)).toEqual([
      'Terminal', 'Recent activity', 'Control history', 'Execution details', 'Trace timeline', 'SDLC step duration', 'Artifacts (0)',
    ]);
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Control history' }));
    expect(within(workbench).getByRole('tab', { name: 'Control history' })).toHaveAttribute('aria-selected', 'true');
    const controls = within(workbench).getByRole('tabpanel', { name: 'Control history' });
    await waitFor(() => expect(within(controls).getByText('No control records')).toBeVisible());
    expect(within(controls).queryByText('Running tests')).not.toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Recent activity' }));
    expect(within(workbench).getByRole('tab', { name: 'Recent activity' })).toHaveAttribute('aria-selected', 'true');
    const activity = within(workbench).getByRole('tabpanel', { name: 'Recent activity' });
    // The workbench "Recent activity" tab uses a flat feed: the header row shows the count and the timeline is expanded directly, no longer a collapsible button.
    const livePanel = await within(activity).findByTestId('live-activity-panel');
    expect(within(livePanel).getByText('Recent actions (1)')).toBeInTheDocument();
    expect(within(livePanel).queryByRole('button', { name: /Recent activity/ })).not.toBeInTheDocument();
    const timeline = within(livePanel).getByTestId('live-activity-timeline');
    await waitFor(() => expect(within(timeline).getByText('Running tests')).toBeVisible());
    expect(within(timeline).getAllByText('Command execution')).toHaveLength(1);
  });

  it('renders both stages of the selected dispatch snapshot in the details and timing views', async () => {
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', data: { id: 10482, scheduledTaskId: 901, status: 'FAILED', version: 2 } })),
      ...['comments', 'artifacts', 'derived-workitems', 'participants'].map(resource => http.get(`/api/scheduled-task-runs/10482/${resource}`, () => HttpResponse.json({ success: true, code: '0', data: [] }))),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', data: {
        steps: [
          { stepId: 10088, name: 'Collect work item execution logs', status: 'done', agentName: 'Task distillation agent', executorName: null, error: null, subSteps: null, durationMs: 3000, attempts: null },
          { stepId: 10131, name: 'Analyze logs, summarize the report and submit a CR', status: 'failed', agentName: 'Task distillation agent', executorName: null, error: null, subSteps: null, durationMs: 4000, attempts: null },
        ],
        totalDurationMs: 7000,
        agents: [{
          agentId: 10033, agentName: 'Task distillation agent', status: 'failed', durationMs: 7000,
          steps: [{
            stepId: 10088, name: 'Collect work item execution logs', status: 'done', agentName: 'Task distillation agent', executorName: null, error: null, subSteps: null, durationMs: 3000,
            attempts: [{ dispatchId: 12238, agentName: 'Task distillation agent', executorName: null, status: 'FAILED', error: null, startedAt: null, durationMs: 7000 }],
          }],
        }],
        executions: [{
          dispatchId: 12238, agentId: 10033, agentName: 'Task distillation agent', executorName: null, status: 'FAILED', startedAt: '2026-10-16T02:00:00Z', durationMs: 7000,
          error: 'step "10131" gate: checklist not fully checked: "cl_2" remains pending',
          stepTimings: [
            { stepId: 10088, name: 'Collect work item execution logs', status: 'done', durationMs: 3000 },
            { stepId: 10131, name: 'Analyze logs, summarize the report and submit a CR', status: 'failed', durationMs: 4000 },
          ],
        }],
      } })),
      http.get('/api/dispatches/12238/runtime-trace', () => HttpResponse.json({ success: true, code: '0', data: {
        dispatchId: 12238, changed: true, events: [], sessions: [],
        tokenUsage: { available: false, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 },
      } })),
      http.get('/api/dispatches/12238/runtime-trace/activities', () => HttpResponse.json({ success: true, code: '0', data: { dispatchId: 12238, activities: [] } })),
      http.get('/api/dispatches/12238/runtime-trace/events/window', () => HttpResponse.json({ success: true, code: '0', data: { dispatchId: 12238, events: [], changed: true } })),
      http.get('/api/dispatches/12238/live-activity', () => HttpResponse.json({ success: true, code: '0', data: {
        schemaVersion: '1', dispatchId: 12238, agentId: 10033, workitemId: null, sourceType: 'SCHEDULED_TASK_RUN',
        attempt: 1, dispatchStatus: 'FAILED', changed: true, lastSeq: 0, lastUpdatedAt: '2026-10-16T02:00:00Z',
        currentAction: null, actions: [], totalActions: 0, truncated: false, awaitingRuntime: false,
      } })),
      http.get('/api/dispatches/12238/guidance', () => HttpResponse.json({ success: true, code: '0', data: [] })),
    );
    renderPage();
    fireEvent.click(await screen.findByTestId('delivery-agent-row'));
    const workbench = await screen.findByTestId('delivery-workbench');
    fireEvent.click(within(workbench).getByRole('tab', { name: 'Execution details' }));
    expect(within(workbench).getByTestId('delivery-step-10088')).toHaveTextContent(/Completed/);
    expect(within(workbench).getByTestId('delivery-step-10131')).toHaveTextContent('Failed');
    expect(within(workbench).getByText('Checklist item cl_2 is still pending.')).toBeInTheDocument();
    expect(within(workbench).getByText(/checklist not fully checked/, { selector: 'pre' })).toBeInTheDocument();
    fireEvent.click(within(workbench).getByRole('tab', { name: 'SDLC step duration' }));
    const timing = await within(workbench).findByTestId('step-duration-chart');
    expect(timing).toHaveTextContent('Execution #12238');
    expect(timing).toHaveTextContent('Recorded step time: 7s');
    expect(timing).toHaveTextContent('Collect work item execution logs');
    expect(timing).toHaveTextContent('Analyze logs, summarize the report and submit a CR');
    expect(timing).toHaveTextContent('4s');
  });

  it('mentions a frozen agent from the candidate menu and posts the agent target', async () => {
    let postedBody: { contentMd: string; targetAgentIds?: number[]; targetHumanIds?: number[] } | null = null;
    server.use(
      http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', message: '', data: { id: 10482, scheduledTaskId: 901, status: 'RUNNING', version: 2 } })),
      http.get('/api/scheduled-task-runs/10482/comments', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/artifacts', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/derived-workitems', () => HttpResponse.json({ success: true, code: '0', message: '', data: [] })),
      http.get('/api/scheduled-task-runs/10482/participants', () => HttpResponse.json({ success: true, code: '0', message: '', data: mockParticipants })),
      http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', message: '', data: { steps: [] } })),
      http.get('/api/scheduled-task-runs/10482/mention-candidates', () => HttpResponse.json({ success: true, code: '0', message: '', data: [
        { userId: 12, targetType: 'AGENT', name: 'Bug analysis agent', displayId: '40013', isAgent: true, online: true, mentionable: true, mentionDisabledReason: null },
        { userId: 21, targetType: 'AGENT', name: 'Archive agent', displayId: '40021', isAgent: true, online: false, mentionable: false, mentionDisabledReason: 'Not in this run’s frozen snapshot; cannot trigger execution with @' },
      ] })),
      http.post('/api/scheduled-task-runs/10482/comments', async ({ request }) => {
        postedBody = await request.json() as typeof postedBody;
        return HttpResponse.json({ success: true, code: '0', message: '', data: { id: 1, contentMd: 'x' } });
      }),
    );
    renderPage();
    const textarea = await screen.findByPlaceholderText(/Comment on this run/) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '@', selectionStart: 1 } });
    fireEvent.keyUp(textarea);

    const disabledItem = await screen.findByRole('menuitem', { name: /Archive agent/ });
    expect(disabledItem).toBeDisabled();
    expect(disabledItem).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(await screen.findByRole('menuitem', { name: /Bug analysis agent/ }));
    expect(textarea.value).toBe('@Bug analysis agent ');

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(postedBody).toEqual({
      contentMd: '@Bug analysis agent',
      targetAgentIds: [12],
      targetHumanIds: [],
    }));
  });
});

it('switches the cached run route while retaining raw result and millisecond duration', async () => {
  server.use(
    http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', data: { id: 10482, scheduledTaskId: 901, status: 'TIMED_OUT', triggerType: 'MANUAL', sessionMode: 'CONTINUOUS', scheduledAt: '2026-08-12T18:00:00Z', startedAt: '2026-08-12T18:00:00Z', finishedAt: '2026-08-12T19:00:00Z', version: 2, resultSummary: '## Raw AI result', resumeFromRunId: 7, degradedResume: true, degradedReason: 'executor lost' } })),
    ...['comments', 'artifacts', 'derived-workitems', 'participants'].map(resource => http.get(`/api/scheduled-task-runs/10482/${resource}`, () => HttpResponse.json({ success: true, code: '0', data: [] }))),
    http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', data: { steps: [] } })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const route = createAppRoutes().flatMap(route => route.children ?? []).find(route => route.path === '/scheduled-task-runs/:runId')!;
  const router = createMemoryRouter([route], { initialEntries: ['/scheduled-task-runs/10482'] });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByRole('heading', { name: 'Raw AI result' });
  await act(() => i18n.changeLanguage('en-US'));
  expect(screen.getByText('Timed out')).toBeInTheDocument();
  // Prototype 12 run-meta: values sit inside <b>; cross-node assertions read the container textContent.
  const runMetaText = () => document.querySelector('.aw-run-meta')?.textContent ?? '';
  expect(runMetaText()).toContain('Trigger: Manual');
  expect(runMetaText()).toContain('Duration: 1h');
  expect(runMetaText()).toContain('Realtime channel: scheduled-run:10482');
  expect(screen.getByText('Continuous session')).toBeInTheDocument();
  expect(screen.getByText('Run #7')).toBeInTheDocument();
  expect(screen.getByText('Degraded resume: this run was restored from the snapshot of Run #7 after it was interrupted (degradedReason: executor lost).')).toBeInTheDocument();
  expect(screen.getByText('Derived work items')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Raw AI result' })).toBeInTheDocument();
  await act(() => i18n.changeLanguage('zh-CN'));
  expect(runMetaText()).toContain('Duration: 1h');
});

it('refuses run mutations for read-only members in the current language', async () => {
  useAuthStore.setState({ accessLevel: 'READ_ONLY' });
  let mutations = 0;
  const errors = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
  server.use(http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', data: { id: 10482, scheduledTaskId: 901, status: 'RUNNING', version: 2 } })),
    ...['comments', 'artifacts', 'derived-workitems', 'participants'].map(resource => http.get(`/api/scheduled-task-runs/10482/${resource}`, () => HttpResponse.json({ success: true, code: '0', data: [] }))),
    http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', data: { steps: [] } })),
    http.post('/api/scheduled-task-runs/10482/pause', () => { mutations += 1; return HttpResponse.json({ success: true, code: '0', data: {} }); }),
  );
  renderPage();
  await screen.findByRole('button', { name: /Pause/ });
  await act(() => i18n.changeLanguage('en-US'));
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(mutations).toBe(0);
  expect(errors).toHaveBeenCalledWith('Current access: Read-only access. Pause requires Read and write access.');
  await act(() => i18n.changeLanguage('zh-CN'));
  errors.mockRestore();
});

resetAfterEach(async () => { await act(() => i18n.changeLanguage('zh-CN')); });

it.each([
  [59_500, '1m', '1m'],
  [60_000, '1m', '1m'],
  [3_599_500, '1h', '1h'],
  [3_600_000, '1h', '1h'],
  [3_660_000, '1h 1m', '1h 1m'],
])('keeps millisecond duration rounding at %s ms in both locales', async (elapsed, chinese, english) => {
  const start = Date.parse('2026-08-12T18:00:00Z');
  server.use(http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', data: { id: 10482, scheduledTaskId: 901, status: 'SUCCEEDED', triggerType: 'SCHEDULED', startedAt: new Date(start).toISOString(), finishedAt: new Date(start + Number(elapsed)).toISOString(), version: 2 } })),
    ...['comments', 'artifacts', 'derived-workitems', 'participants'].map(resource => http.get(`/api/scheduled-task-runs/10482/${resource}`, () => HttpResponse.json({ success: true, code: '0', data: [] }))),
    http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', data: { steps: [] } })),
  );
  renderPage();
  const durationText = () => Array.from(document.querySelectorAll('.aw-run-meta > span'))
    .map((span) => span.textContent).find((text) => text?.startsWith('Duration:')) ?? '';
  await waitFor(() => expect(durationText()).toBe(`Duration: ${chinese}`));
  await act(() => i18n.changeLanguage('en-US'));
  const englishText = () => Array.from(document.querySelectorAll('.aw-run-meta > span'))
    .map((span) => span.textContent).find((text) => text?.startsWith('Duration:')) ?? '';
  expect(englishText()).toBe(`Duration: ${english}`);
});

it('shows an ongoing duration for active runs', async () => {
  const startedAt = new Date(Date.now() - 5 * 60_000).toISOString();
  server.use(http.get('/api/scheduled-task-runs/10482', () => HttpResponse.json({ success: true, code: '0', data: { id: 10482, scheduledTaskId: 901, status: 'RUNNING', triggerType: 'SCHEDULED', startedAt, version: 2 } })),
    ...['comments', 'artifacts', 'derived-workitems', 'participants'].map(resource => http.get(`/api/scheduled-task-runs/10482/${resource}`, () => HttpResponse.json({ success: true, code: '0', data: [] }))),
    http.get('/api/scheduled-task-runs/10482/delivery-progress', () => HttpResponse.json({ success: true, code: '0', data: { steps: [] } })),
  );
  renderPage();
  const durationText = () => Array.from(document.querySelectorAll('.aw-run-meta > span'))
    .map((span) => span.textContent).find((text) => text?.startsWith('Duration:')) ?? '';
  await waitFor(() => expect(durationText()).toMatch(/^Duration:.+…$/));
});

it('projects only explicit frozen-origin reasons in the held cache with no locale query or draft reset', async () => {
  let reads = 0;
  const raw = 'Not in this run’s frozen snapshot; cannot trigger execution with @';
  const candidates = [
    { userId: 12, targetType: 'AGENT', name: 'Not in this run’s frozen snapshot', mentionable: true },
    { userId: 21, targetType: 'AGENT', name: 'System', mentionable: false, mentionDisabledReason: raw, mentionDisabledReasonCode: 'NOT_FROZEN' },
    { userId: 22, targetType: 'AGENT', name: 'legacy', mentionable: false, mentionDisabledReason: raw },
    { userId: 23, targetType: 'AGENT', name: 'unknown', mentionable: false, mentionDisabledReason: '<b>raw {0}</b>', mentionDisabledReasonCode: 'FUTURE' },
  ];
  server.use(
    http.get('/api/scheduled-task-runs/10482', () => { reads += 1; return HttpResponse.json({ success: true, code: '0', data: { id: 10482, status: 'RUNNING', version: 2, error: raw } }); }),
    ...['comments', 'artifacts', 'derived-workitems', 'participants'].map(resource => http.get(`/api/scheduled-task-runs/10482/${resource}`, () => { reads += 1; return HttpResponse.json({ success: true, code: '0', data: [] }); })),
    http.get('/api/scheduled-task-runs/10482/delivery-progress', () => { reads += 1; return HttpResponse.json({ success: true, code: '0', data: { steps: [] } }); }),
    http.get('/api/scheduled-task-runs/10482/mention-candidates', () => { reads += 1; return HttpResponse.json({ success: true, code: '0', data: candidates }); }),
  );
  renderPage();
  const textarea = await screen.findByRole('textbox', { name: 'Comment on this run' }) as HTMLTextAreaElement;
  fireEvent.change(textarea, { target: { value: 'draft @', selectionStart: 7 } });
  fireEvent.keyUp(textarea);
  const systemItem = await screen.findByRole('menuitem', { name: /System/ });
  expect(systemItem).toBeDisabled();
  expect(systemItem.textContent).toContain(raw);
  const readCount = reads;
  await act(() => i18n.changeLanguage('en-US'));
  expect(screen.getByRole('textbox', { name: 'Comment on this run' })).toBe(textarea);
  expect(textarea.value).toBe('draft @');
  expect(systemItem.textContent).toContain('Not in this run’s frozen snapshot; cannot trigger execution with @');
  expect(screen.getByRole('menuitem', { name: /legacy/ }).textContent).toContain(raw);
  expect(screen.getByRole('menuitem', { name: /unknown/ }).textContent).toContain('<b>raw {0}</b>');
  expect(screen.getByRole('menuitem', { name: /Not in this run’s frozen snapshot Agent/ })).toBeEnabled();
  // Raw reasons render as plain text (the unknown item's '<b>raw {0}</b>' must not be parsed as HTML); run-meta's own <b> is out of scope.
  expect(screen.getByRole('menuitem', { name: /unknown/ }).querySelector('b')).toBeNull();
  expect(reads).toBe(readCount);
  expect(candidates[1].mentionDisabledReason).toBe(raw);
  await act(() => i18n.changeLanguage('zh-CN'));
  expect(systemItem.textContent).toContain(raw);
  expect(reads).toBe(readCount);
});
