import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import { ApiError } from '@/shared/types/common';
import { useAuthStore } from '@/shared/auth/store';
import { WorkitemDetailPage } from './WorkitemDetailPage';
import { readWorkitemOwningWorkspace } from './otherWorkspace';

describe('readWorkitemOwningWorkspace', () => {
  it('accepts a 13023 payload and normalizes a numeric-string workspace id', () => {
    const owning = readWorkitemOwningWorkspace(
      new ApiError('13023', 'This work item belongs to workspace "Project B"', 'trace-1', {
        workspaceId: '250',
        workspaceName: 'Project B',
      }),
    );
    expect(owning).toEqual({ workspaceId: 250, workspaceName: 'Project B' });
  });

  it('rejects anything that is not a well-formed 13023 owning-workspace payload', () => {
    const cases: Array<[string, unknown]> = [
      ['other business code', new ApiError('13003', 'Work item not found', null, { workspaceId: 250, workspaceName: 'Project B' })],
      ['plain error', new Error('boom')],
      ['missing payload', new ApiError('13023', 'switch?', null, null)],
      ['payload not an object', new ApiError('13023', 'switch?', null, '250')],
      ['blank workspace name', new ApiError('13023', 'switch?', null, { workspaceId: 250, workspaceName: '  ' })],
      ['non-string workspace name', new ApiError('13023', 'switch?', null, { workspaceId: 250, workspaceName: 7 })],
      ['non-numeric workspace id', new ApiError('13023', 'switch?', null, { workspaceId: 'abc', workspaceName: 'Project B' })],
      ['non-positive workspace id', new ApiError('13023', 'switch?', null, { workspaceId: 0, workspaceName: 'Project B' })],
      ['fractional workspace id', new ApiError('13023', 'switch?', null, { workspaceId: 2.5, workspaceName: 'Project B' })],
    ];
    for (const [label, error] of cases) {
      expect(readWorkitemOwningWorkspace(error), label).toBeNull();
    }
  });
});

const OTHER_WORKSPACE_ID = 250;
const OTHER_WORKSPACE_NAME = 'Project B';
/** The server's 13023 diagnostic text: shown only when falling back to the plain error state; the handoff card itself does not read it. */
const OWNING_DIAGNOSTIC = 'This work item belongs to workspace "Project B". Switch to that project and open it?';
const PROMPT_TITLE = 'Open a work item from another project';
const SWITCH_BUTTON = 'Switch to "Project B" and open';
const BACK_TO_LIST = 'Back to work item list';

const workitemInOtherWorkspace = {
  id: '55698', workType: 'REQ', title: 'Project B work item', contentMd: '# Background\nProject B requirement',
  templateId: '1', statusNodeId: '1', statusName: 'In Development', statusCategory: 'IN_PROGRESS',
  assigneeType: 'AGENT', assigneeRef: '100', assigneeName: 'Coder-B', priority: 1, version: 1,
  gmtCreate: '2026-10-01T10:00:00Z', gmtModified: '2026-10-02T12:00:00Z',
};

const templateDetail = {
  id: 1, workType: 'REQ', name: 'Requirement Default Flow', isDefault: true,
  gmtCreate: '2026-10-01T10:00:00Z', gmtModified: '2026-10-01T10:00:00Z',
  nodes: [
    { id: 1, templateId: 1, code: 'developing', name: 'In Development', category: 'IN_PROGRESS', sort: 2, gmtCreate: '2026-10-01T10:00:00Z' },
  ],
  transitions: [],
};

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', data, traceId: null });
}

function failed(code: string, text: string, data: unknown = null) {
  return HttpResponse.json({ success: false, code, message: text, data, traceId: 'trace-failed' });
}

/** Detail-page queries mounted in both error and success states, keyed by id as a fallback; the success state also needs template detail and recovery info. */
function pageHandlers() {
  return [
    http.get('/api/workitems/55698/unified-timeline/window', () => ok([])),
    http.get('/api/workitems/55698/participants', () => ok([])),
    http.get('/api/workitems/55698/mention-candidates', () => ok([])),
    http.get('/api/workitems/55698/delivery-progress', () => ok({ steps: [], agents: [] })),
    http.get('/api/workitems/55698/clarification', () => ok(null)),
    http.get('/api/workitems/55698/artifacts', () => ok([])),
    http.get('/api/workitems/55698/requirement-documents', () => ok([])),
    http.get('/api/workitems/55698/dispatch-requests', () => ok([])),
    http.get('/api/workitems/55698/recovery', () => ok({ closed: false, executions: [] })),
    http.get('/api/status-templates/1', () => ok(templateDetail)),
  ];
}

function LocationDisplay() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderPage(entry: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <LocationDisplay />
        <Routes>
          <Route path="/workitems/:id" element={<WorkitemDetailPage />} />
          <Route path="/workitems" element={<div>Work item list page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemDetailPage across projects', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setTokens('token-a', 'refresh-a');
    useAuthStore.getState().setCurrentWorkspace(
      { id: 100, name: 'Project A', description: '' },
      'READ_WRITE',
    );
  });

  afterEach(() => {
    // antd message is mounted on body; without clearing it, it leaks into later tests' assertions
    message.destroy();
    useAuthStore.getState().clear();
  });

  function owningEnvelope() {
    return failed('13023', OWNING_DIAGNOSTIC, {
      workspaceId: OTHER_WORKSPACE_ID,
      workspaceName: OTHER_WORKSPACE_NAME,
    });
  }

  it('asks to switch instead of showing a not-found page when the work item lives in another project', async () => {
    let switchCalls = 0;
    server.use(
      http.get('/api/workitems/55698', () => owningEnvelope()),
      http.post(`/api/workspaces/${OTHER_WORKSPACE_ID}/switch`, () => { switchCalls += 1; return ok({ accessToken: 'project-b-access', accessLevel: 'READ_WRITE' }); }),
      ...pageHandlers(),
    );

    renderPage('/workitems/55698?from=notification');

    expect(await screen.findByRole('heading', { name: PROMPT_TITLE })).toBeInTheDocument();
    expect(screen.getByText('This work item is not in your current project. Switch to open it.')).toBeInTheDocument();
    // The handoff card lists the current project and the target project; the order is the switch direction
    expect(screen.getByText('Project A')).toBeInTheDocument();
    expect(screen.getByText(OTHER_WORKSPACE_NAME)).toBeInTheDocument();
    expect(screen.queryByText('Could not load the work item')).not.toBeInTheDocument();
    expect(switchCalls).toBe(0);
    expect(useAuthStore.getState().currentWorkspace?.id).toBe(100);
    expect(useAuthStore.getState().accessToken).toBe('token-a');
  });

  it('switches the project, keeps the URL untouched and reloads the work item in place', async () => {
    let switchCalls = 0;
    let visible = false;
    server.use(
      http.get('/api/workitems/55698', () => visible
        ? ok(workitemInOtherWorkspace)
        : owningEnvelope()),
      http.post(`/api/workspaces/${OTHER_WORKSPACE_ID}/switch`, () => {
        switchCalls += 1;
        // Consistent with the server: the same work item ID is visible only after switching to the owning project
        visible = true;
        return ok({ accessToken: 'project-b-access', accessLevel: 'READ_WRITE' });
      }),
      ...pageHandlers(),
    );

    renderPage('/workitems/55698?from=notification');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: SWITCH_BUTTON }));

    expect(await screen.findByRole('heading', { name: 'Project B work item' })).toBeInTheDocument();
    expect(switchCalls).toBe(1);
    expect(screen.queryByText(PROMPT_TITLE)).not.toBeInTheDocument();
    // Reload in place: no navigation; the work item ID and positioning params are kept as-is
    expect(screen.getByTestId('location')).toHaveTextContent('/workitems/55698?from=notification');
    const state = useAuthStore.getState();
    expect(state.accessToken).toBe('project-b-access');
    expect(state.currentWorkspace?.id).toBe(OTHER_WORKSPACE_ID);
    expect(state.currentWorkspace?.name).toBe(OTHER_WORKSPACE_NAME);
    expect(state.accessLevel).toBe('READ_WRITE');
  });

  it('returns to the work item list instead of a failed-load page when the user backs out', async () => {
    let switchCalls = 0;
    server.use(
      http.get('/api/workitems/55698', () => owningEnvelope()),
      http.post(`/api/workspaces/${OTHER_WORKSPACE_ID}/switch`, () => { switchCalls += 1; return ok({ accessToken: 'project-b-access', accessLevel: 'READ_WRITE' }); }),
      ...pageHandlers(),
    );

    renderPage('/workitems/55698?from=notification');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: BACK_TO_LIST }));

    expect(await screen.findByText('Work item list page')).toBeInTheDocument();
    expect(screen.queryByText('Could not load the work item')).not.toBeInTheDocument();
    expect(screen.queryByText(OWNING_DIAGNOSTIC)).not.toBeInTheDocument();
    expect(screen.queryByText(PROMPT_TITLE)).not.toBeInTheDocument();
    expect(switchCalls).toBe(0);
    expect(useAuthStore.getState().currentWorkspace?.id).toBe(100);
    expect(useAuthStore.getState().accessToken).toBe('token-a');
    expect(screen.getByTestId('location')).toHaveTextContent('/workitems');
  });

  it('keeps the prompt and surfaces the server message when switching is rejected', async () => {
    let switchCalls = 0;
    server.use(
      http.get('/api/workitems/55698', () => owningEnvelope()),
      http.post(`/api/workspaces/${OTHER_WORKSPACE_ID}/switch`, () => {
        switchCalls += 1;
        return failed('13010', 'The service is temporarily unavailable');
      }),
      ...pageHandlers(),
    );

    renderPage('/workitems/55698?from=notification');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: SWITCH_BUTTON }));

    // The handoff card wraps the server diagnostic in a localized shell without duplicating the prefix
    expect(await screen.findByText('Switch failed: The service is temporarily unavailable')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: PROMPT_TITLE })).toBeInTheDocument();
    expect(switchCalls).toBe(1);
    expect(useAuthStore.getState().currentWorkspace?.id).toBe(100);
    expect(useAuthStore.getState().accessToken).toBe('token-a');
  });

  it('falls back to the standard error page for a plain not-found', async () => {
    server.use(
      http.get('/api/workitems/55698', () => failed('13003', 'Work item not found')),
      ...pageHandlers(),
    );

    renderPage('/workitems/55698?from=notification');

    expect(await screen.findByText('Could not load the work item')).toBeInTheDocument();
    expect(screen.getByText('Work item not found')).toBeInTheDocument();
    expect(screen.queryByText(PROMPT_TITLE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SWITCH_BUTTON })).not.toBeInTheDocument();
    // The standard error page renders a Back button
    expect(screen.getByRole('button', { name: /Back/ })).toBeInTheDocument();
  });

  it('falls back to the standard error page when the 13023 payload is malformed', async () => {
    server.use(
      http.get('/api/workitems/55698', () => failed('13023', OWNING_DIAGNOSTIC, {
        workspaceId: 'not-a-number',
        workspaceName: OTHER_WORKSPACE_NAME,
      })),
      ...pageHandlers(),
    );

    renderPage('/workitems/55698?from=notification');

    expect(await screen.findByText('Could not load the work item')).toBeInTheDocument();
    expect(screen.queryByText(PROMPT_TITLE)).not.toBeInTheDocument();
  });
});
