import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { i18n } from '@/shared/i18n';
import { useAuthStore } from '@/shared/auth/store';
import { SquadWorkflowPanel, WORKFLOW_FAST_POLL_WINDOW_MS, WORKFLOW_POLL_INTERVAL, WORKFLOW_SLOW_POLL_INTERVAL, workflowPollInterval } from './SquadWorkflowPanel';
import type { WorkflowGraph } from './api';

const renderedNodes = () => [...document.querySelectorAll<HTMLElement>('[data-workflow-node]')]
  .map((element) => element.dataset.workflowNode);
const renderedEdges = () => [...document.querySelectorAll<HTMLElement>('[data-edge-id]')]
  .map((element) => element.dataset.edgeId);

const readyGraph: WorkflowGraph = {
  schemaVersion: '1.0',
  inputHash: 'hash-1',
  workflow: {
    nodes: [
      {
        id: 'n-dev',
        kind: 'MEMBER',
        label: 'Dev',
        agentId: '1',
        responsibility: 'Implement the requirement and hand off to review',
        stepSummaries: [
          {
            stepId: '101',
            label: 'Code',
            description: 'Submit code and self-test',
            evidenceRefs: [{ sourceId: 'agent:1:agent-md', fieldPath: 'responsibilities', quote: 'Responsible for implementing the requirement' }],
          },
        ],
        evidenceRefs: [{ sourceId: 'agent:1:agent-md', fieldPath: 'responsibilities', quote: 'Responsible for implementation' }],
      },
      {
        id: 'n-review',
        kind: 'MEMBER',
        label: 'Review',
        agentId: '2',
        responsibility: 'Review code',
        stepSummaries: [],
        evidenceRefs: [],
      },
      {
        id: 'n-human',
        kind: 'HUMAN',
        label: 'Release approval',
        agentId: null,
        responsibility: 'Human approval of the release',
        stepSummaries: [],
        evidenceRefs: [],
      },
    ],
    edges: [
      {
        id: 'e-dev-review',
        source: 'n-dev',
        target: 'n-review',
        kind: 'HANDOFF',
        condition: 'Hand off to review after coding is complete',
        isMainPath: true,
        evidenceRefs: [{ sourceId: 'agent:1:agent-md', fieldPath: 'responsibilities', quote: 'Hand off after completion' }],
      },
      {
        id: 'e-review-dev',
        source: 'n-review',
        target: 'n-dev',
        kind: 'REWORK',
        condition: 'Review finds a blocking defect',
        isMainPath: false,
        evidenceRefs: [{ sourceId: 'agent:2:agent-md', fieldPath: 'responsibilities', quote: 'Can send back' }],
      },
    ],
    findings: [
      {
        id: 'f-1',
        kind: 'INFORMATION',
        summary: 'The review node has no SDLC configured',
        nodeIds: ['n-review'],
        edgeIds: [],
        evidenceRefs: [],
      },
    ],
  },
  review: { status: 'PASSED', checks: {}, summary: 'ok' },
};

const escalationGraph: WorkflowGraph = {
  ...readyGraph,
  workflow: {
    ...readyGraph.workflow,
    edges: [
      ...readyGraph.workflow.edges,
      {
        id: 'e-escalate',
        source: 'n-dev',
        target: 'n-human',
        kind: 'ESCALATION',
        condition: 'Escalate if no response before the timeout',
        isMainPath: false,
        evidenceRefs: [],
      },
    ],
  },
};

function view(status: string, overrides: Record<string, unknown> = {}) {
  return {
    status,
    inputHash: 'hash-1',
    analysisVersion: 'squad-workflow-v1',
    generationId: 12,
    attemptId: 'attempt-1',
    generatedAt: null,
    error: null,
    graph: null,
    ...overrides,
  };
}

function useWorkflow(viewBody: unknown) {
  server.use(
    http.get('/api/squads', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { list: [{ id: 40022, name: 'Delivery squad' }], total: 1, pageNum: 1, pageSize: 100 },
    })),
    http.get('/api/squads/40022/workflow', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: viewBody,
    })),
  );
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SquadWorkflowPanel /></MemoryRouter>
    </QueryClientProvider>,
  );
}

async function selectSquad(label = 'Select a squad') {
  await userEvent.click(await screen.findByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByText('Delivery squad', { selector: '.ant-select-item-option-content' }));
}

describe('workflowPollInterval', () => {
  it('backs off from three to ten seconds while an analysis is still running', () => {
    expect(workflowPollInterval(false, 0)).toBe(false);
    expect(workflowPollInterval(true, 0)).toBe(WORKFLOW_POLL_INTERVAL);
    expect(workflowPollInterval(true, WORKFLOW_FAST_POLL_WINDOW_MS - 1)).toBe(WORKFLOW_POLL_INTERVAL);
    expect(workflowPollInterval(true, WORKFLOW_FAST_POLL_WINDOW_MS)).toBe(WORKFLOW_SLOW_POLL_INTERVAL);
  });
});

describe('SquadWorkflowPanel', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage('zh-CN');
  });

  it('prompts for a squad before loading any workflow', async () => {
    useWorkflow(view('MISSING'));
    renderPanel();

    expect(await screen.findByText('Select a squad to view the collaboration graph derived from its online configuration.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Select a squad' })).toBeInTheDocument();
  });

  it('offers to generate a missing graph and posts the current input hash', async () => {
    let requestBody: Record<string, unknown> | null = null;
    useWorkflow(view('MISSING'));
    server.use(
      http.post('/api/squads/40022/workflow/generations', async ({ request }) => {
        requestBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null, data: view('GENERATING'),
        });
      }),
    );
    renderPanel();
    await selectSquad();

    await userEvent.click(await screen.findByRole('button', { name: 'Generate graph' }));

    expect(await screen.findByText('Analyzing the squad\'s online configuration…')).toBeInTheDocument();
    expect(requestBody).toMatchObject({ expectedInputHash: 'hash-1', retry: false });
  });

  it('renders the main path by default and reveals every path on demand', async () => {
    useWorkflow(view('READY', { graph: readyGraph, generatedAt: '2026-10-22T10:00:00Z' }));
    renderPanel();
    await selectSquad();

    await waitFor(() => expect(renderedNodes()).toEqual(['n-dev', 'n-review']));
    expect(renderedEdges()).toEqual(['e-dev-review']);
    expect(screen.getByText(/Generated at.*2026/)).toBeInTheDocument();

    await userEvent.click(screen.getByText('All paths'));

    await waitFor(() => expect(renderedNodes()).toHaveLength(3));
    expect(renderedEdges()).toEqual(['e-dev-review', 'e-review-dev']);
  });

  it('shows only one detail panel without edge details before selection', async () => {
    useWorkflow(view('READY', { graph: readyGraph }));
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(screen.getByText('Select a node or edge to inspect it. All analysis findings are listed below.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(screen.queryByText('Hand off after completion')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Findings' })).getByText('The review node has no SDLC configured')).toBeInTheDocument();
  });

  it('replaces node details with a selected handoff and returns to its source with fresh scroll state', async () => {
    useWorkflow(view('READY', { graph: readyGraph }));
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    await userEvent.click(screen.getByRole('button', { name: 'Dev' }));
    const nodeRegion = await screen.findByRole('region', { name: 'Node' });
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(within(nodeRegion).getByText('Implement the requirement and hand off to review')).toBeInTheDocument();
    expect(within(nodeRegion).getByText('Submit code and self-test')).toBeInTheDocument();
    expect(within(nodeRegion).getByText('Responsible for implementation')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(screen.queryByText('Hand off after completion')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to node' })).not.toBeInTheDocument();
    expect(document.querySelector('[data-workflow-edge-label="e-dev-review"]')).toHaveAttribute('aria-pressed', 'false');
    const nodeBody = nodeRegion.querySelector<HTMLElement>('.aw-workflow-detail-body')!;
    nodeBody.scrollTop = 180;

    await userEvent.click(within(nodeRegion).getByRole('button', { name: /Handoff.*Review/ }));
    const edgeRegion = await screen.findByRole('region', { name: 'Edge' });
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(within(edgeRegion).getByText('Hand off to review after coding is complete')).toBeInTheDocument();
    expect(within(edgeRegion).getByText('Handoff', { selector: '.ant-tag' })).toBeInTheDocument();
    expect(within(edgeRegion).getByText('Hand off after completion')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Node' })).not.toBeInTheDocument();
    expect(screen.queryByText('Implement the requirement and hand off to review')).not.toBeInTheDocument();
    expect(screen.queryByText('Submit code and self-test')).not.toBeInTheDocument();
    expect(screen.queryByText('Responsible for implementation')).not.toBeInTheDocument();
    expect(screen.queryByText('Responsible for implementing the requirement')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Findings' })).getByText('The review node has no SDLC configured')).toBeInTheDocument();
    const edgeBody = edgeRegion.querySelector<HTMLElement>('.aw-workflow-detail-body')!;
    expect(edgeBody).not.toBe(nodeBody);
    expect(edgeBody.scrollTop).toBe(0);
    edgeBody.scrollTop = 90;

    await userEvent.click(within(edgeRegion).getByRole('button', { name: 'Back to node' }));
    const restoredNodeRegion = await screen.findByRole('region', { name: 'Node' });
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(within(restoredNodeRegion).getByText('Implement the requirement and hand off to review')).toBeInTheDocument();
    expect(within(restoredNodeRegion).getByText('Submit code and self-test')).toBeInTheDocument();
    expect(within(restoredNodeRegion).getByText('Responsible for implementation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dev' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(screen.queryByText('Hand off after completion')).not.toBeInTheDocument();
    const restoredNodeBody = restoredNodeRegion.querySelector<HTMLElement>('.aw-workflow-detail-body')!;
    expect(restoredNodeBody).not.toBe(nodeBody);
    expect(restoredNodeBody).not.toBe(edgeBody);
    expect(restoredNodeBody.scrollTop).toBe(0);
  });

  it.each([
    ['condition label', '[data-workflow-edge-label="e-dev-review"]'],
    ['hit path', 'path.aw-workflow-edge-hit[data-edge-id="e-dev-review"]'],
  ])('opens only edge details through the graph %s', async (_entry, selector) => {
    useWorkflow(view('READY', { graph: readyGraph }));
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    const entry = document.querySelector(selector);
    expect(entry).toBeInTheDocument();
    await userEvent.click(entry as Element);

    const edgeRegion = await screen.findByRole('region', { name: 'Edge' });
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(within(edgeRegion).getByText('Hand off to review after coding is complete')).toBeInTheDocument();
    expect(within(edgeRegion).getByText('Hand off after completion')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Node' })).not.toBeInTheDocument();
    expect(screen.queryByText('Implement the requirement and hand off to review')).not.toBeInTheDocument();
  });

  it('selects the source and target nodes through accessible endpoint buttons', async () => {
    useWorkflow(view('READY', { graph: readyGraph }));
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    await userEvent.click(screen.getByRole('button', { name: 'Hand off to review after coding is complete' }));
    const edgeRegion = await screen.findByRole('region', { name: 'Edge' });
    expect(within(edgeRegion).getByRole('button', { name: 'View node: Dev' })).toHaveTextContent('Dev');
    expect(within(edgeRegion).getByRole('button', { name: 'View node: Review' })).toHaveTextContent('Review');
    await userEvent.click(within(edgeRegion).getByRole('button', { name: 'View node: Dev' }));

    expect(within(await screen.findByRole('region', { name: 'Node' })).getByText('Implement the requirement and hand off to review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dev' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Hand off to review after coding is complete' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Edge' })).getByRole('button', { name: 'View node: Review' }));

    expect(within(await screen.findByRole('region', { name: 'Node' })).getByText('Review code')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Dev' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(screen.queryByText('Hand off after completion')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
  });

  it('keeps nodes without outgoing handoffs and human nodes usable', async () => {
    useWorkflow(view('READY', {
      graph: {
        ...readyGraph,
        workflow: { ...readyGraph.workflow, edges: [readyGraph.workflow.edges[0]] },
      },
    }));
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    await userEvent.click(screen.getByRole('button', { name: 'Review' }));
    const reviewRegion = await screen.findByRole('region', { name: 'Node' });
    expect(within(reviewRegion).getByText('Review code')).toBeInTheDocument();
    expect(within(reviewRegion).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(screen.queryByText('Hand off after completion')).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('All paths'));
    await userEvent.click(await screen.findByRole('button', { name: 'Release approval' }));
    const humanRegion = await screen.findByRole('region', { name: 'Node' });
    expect(within(humanRegion).getByText('Human approval of the release')).toBeInTheDocument();
    expect(within(humanRegion).getByText('Human', { selector: '.ant-tag' })).toBeInTheDocument();
    expect(within(humanRegion).queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Release approval' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(within(screen.getByRole('region', { name: 'Findings' })).getByText('The review node has no SDLC configured')).toBeInTheDocument();
  });

  it('translates handoff navigation in English without translating user-written node names or evidence', async () => {
    await i18n.changeLanguage('en-US');
    useWorkflow(view('READY', { graph: readyGraph }));
    renderPanel();
    await selectSquad('Select a squad');
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    await userEvent.click(screen.getByRole('button', { name: 'Hand off to review after coding is complete' }));
    const edgeRegion = await screen.findByRole('region', { name: 'Edge' });
    expect(within(edgeRegion).getByRole('button', { name: 'Back to node' })).toHaveTextContent('Back to node');
    expect(within(edgeRegion).getByRole('button', { name: 'View node: Dev' })).toHaveTextContent('Dev');
    expect(within(edgeRegion).getByRole('button', { name: 'View node: Review' })).toHaveTextContent('Review');
    expect(within(edgeRegion).getByText('Hand off after completion')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Node' })).not.toBeInTheDocument();
    await userEvent.click(within(edgeRegion).getByRole('button', { name: 'View node: Dev' }));
    expect(within(await screen.findByRole('region', { name: 'Node' })).getByText('Implement the requirement and hand off to review')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Hand off to review after coding is complete' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Edge' })).getByRole('button', { name: 'Back to node' }));
    expect(within(await screen.findByRole('region', { name: 'Node' })).getByText('Responsible for implementation')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dev' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Edge' })).not.toBeInTheDocument();
    expect(document.querySelectorAll('.aw-workflow-detail-panel')).toHaveLength(1);
    expect(within(screen.getByRole('region', { name: 'Findings' })).getByText('The review node has no SDLC configured')).toBeInTheDocument();
  });

  it('reports an empty squad without offering generation', async () => {
    useWorkflow(view('EMPTY'));
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('This squad has no online member configuration to analyze')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate graph' })).not.toBeInTheDocument();
  });

  it('shows repair progress while the chief fixes a rejected result', async () => {
    useWorkflow(view('REPAIRING'));
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('Validation failed; the Chief is repairing the result…')).toBeInTheDocument();
  });

  it('warns when a ready snapshot carries no graph', async () => {
    useWorkflow(view('READY', { graph: null }));
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('The graph has no node to display')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Refresh/ }).length).toBeGreaterThan(0);
  });

  it('retries a timed-out generation with the retry flag', async () => {
    let requestBody: Record<string, unknown> | null = null;
    useWorkflow(view('FAILED', {
      error: { code: 'DEADLINE_EXCEEDED', message: 'Generation timed out. Generate again.', retryable: true },
    }));
    server.use(
      http.post('/api/squads/40022/workflow/generations', async ({ request }) => {
        requestBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null, data: view('GENERATING'),
        });
      }),
    );
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('Generation timed out. Generate again.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));

    expect(await screen.findByText('Analyzing the squad\'s online configuration…')).toBeInTheDocument();
    expect(requestBody).toMatchObject({ retry: true });
  });

  it('hides retry when the failure is not retryable', async () => {
    useWorkflow(view('FAILED', {
      error: { code: 'INPUT_TOO_LARGE', message: 'The squad\'s online configuration is too large to analyze.', retryable: false },
    }));
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('The squad\'s online configuration is too large to analyze.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Refresh/ }).length).toBeGreaterThan(0);
  });

  it('switches to the fresh snapshot when the online configuration changed', async () => {
    const info = vi.spyOn(message, 'info').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.info>,
    );
    useWorkflow(view('MISSING'));
    server.use(
      http.post('/api/squads/40022/workflow/generations', () => HttpResponse.json({
        success: false, code: '38003', message: 'The squad\'s online configuration changed. Refresh and try again.', traceId: null,
        data: view('MISSING', { inputHash: 'hash-2' }),
      })),
    );
    renderPanel();
    await selectSquad();
    await userEvent.click(await screen.findByRole('button', { name: 'Generate graph' }));

    await waitFor(() => expect(info).toHaveBeenCalledWith('The squad\'s online configuration changed; the latest version is now shown.'));
    expect(await screen.findByRole('button', { name: 'Generate graph' })).toBeInTheDocument();
  });

  it('shows a retryable load error', async () => {
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 40022, name: 'Delivery squad' }], total: 1, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/squads/40022/workflow', () => HttpResponse.json({
        success: false, code: '38004', message: 'This workspace already has generation tasks in progress', traceId: null, data: null,
      })),
    );
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('This workspace already has generation tasks in progress')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Refresh/ }).length).toBeGreaterThan(0);
  });

  it('recovers from a transient load error with the refresh button', async () => {
    let calls = 0;
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 40022, name: 'Delivery squad' }], total: 1, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/squads/40022/workflow', () => {
        calls += 1;
        if (calls === 1) {
          return HttpResponse.json({
            success: false, code: '38004', message: 'This workspace already has generation tasks in progress', traceId: null, data: null,
          });
        }
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: view('READY', { graph: readyGraph }),
        });
      }),
    );
    renderPanel();
    await selectSquad();

    expect(await screen.findByText('This workspace already has generation tasks in progress')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: /Refresh/ })[0]);

    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));
    expect(screen.getByText('DELIVERY WORKFLOW')).toBeInTheDocument();
  });

  it('resets the view mode and selection when another squad is selected', async () => {
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 40022, name: 'Delivery squad' }, { id: 40023, name: 'Another squad' }], total: 2, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/squads/40022/workflow', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: view('READY', { graph: readyGraph }),
      })),
      http.get('/api/squads/40023/workflow', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: view('MISSING'),
      })),
    );
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));

    await userEvent.click(screen.getByText('All paths'));
    await waitFor(() => expect(renderedEdges()).toHaveLength(2));
    await userEvent.click(screen.getByRole('button', { name: 'Dev' }));
    expect(await screen.findByText('Implement the requirement and hand off to review')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Select a squad' }));
    await userEvent.click(await screen.findByText('Another squad', { selector: '.ant-select-item-option-content' }));
    expect(await screen.findByRole('button', { name: 'Generate graph' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('combobox', { name: 'Select a squad' }));
    await userEvent.click(await screen.findByText('Delivery squad', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(renderedEdges()).toEqual(['e-dev-review']));
    expect(screen.queryByText('Implement the requirement and hand off to review')).not.toBeInTheDocument();
  });

  it('marks rework red and escalation orange in the edge details', async () => {
    useWorkflow(view('READY', { graph: escalationGraph }));
    renderPanel();
    await selectSquad();
    await waitFor(() => expect(renderedNodes().length).toBeGreaterThan(0));
    await userEvent.click(screen.getByText('All paths'));
    await waitFor(() => expect(renderedEdges()).toHaveLength(3));

    await userEvent.click(document.querySelector('[data-edge-id="e-review-dev"]') as HTMLElement);
    expect((await screen.findByText('Rework', { selector: '.ant-tag' })).closest('.ant-tag')).toHaveClass('ant-tag-red');

    await userEvent.click(document.querySelector('[data-edge-id="e-escalate"]') as HTMLElement);
    expect((await screen.findByText('Escalation', { selector: '.ant-tag' })).closest('.ant-tag')).toHaveClass('ant-tag-orange');
  });
});
