import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { DispatchRequests } from './DispatchRequests';
import type { Artifact } from '@/shared/types/workitem';

beforeEach(() => {
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
});

afterEach(async () => { vi.unstubAllGlobals(); await act(async () => { await i18n.changeLanguage('zh-CN'); }); });

it('translates declared fallback labels and history headings while retaining raw names and answers', async () => {
  server.use(http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data: [
    { id: '1', kind: 'APPROVAL', status: 'PENDING', canReply: true, body: {
      stepName: 'Current task', stepNameKind: 'CURRENT_TASK', approvers: [
        { userId: 9, name: 'User 9', nameKind: 'USER_ID' },
        { userId: 10, name: 'User 10' }, { userId: 11, name: 'User 11', nameKind: 'unknown' },
      ],
    } },
    { id: '2', kind: 'APPROVAL', status: 'PENDING', canReply: false, body: { stepName: '当前任务' } },
    { id: '3', kind: 'INPUT', status: 'RESOLVED', canReply: false, body: {
      stepName: 'Original step', message: 'Your confirmation is needed', schema: { 'x-autowonder-message-kind': 'CONFIRMATION_REQUIRED' },
    }, answer: { action: 'accept', content: { answer: 'User original text {0}' } } },
  ] })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  await screen.findByText('Approvers: User 9, User 10, User 11. Approval from any one of them allows execution to continue.');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Current task · Awaiting human approval')).toBeInTheDocument();
  expect(screen.getByText('当前任务 · Awaiting human approval')).toBeInTheDocument();
  expect(screen.getByText('Approvers: User 9, User 10, User 11. Approval from any one of them allows execution to continue.')).toBeInTheDocument();
  expect(screen.getByText('Execution questions and human approval history')).toBeInTheDocument();
  expect(await screen.findByText('Original step · Your confirmation is needed')).toBeInTheDocument();
  expect(screen.getByText(/User original text \{0\}/)).toBeInTheDocument();
  view.unmount(); queryClient.clear();
});

it('shows the full step name and disables approval controls for other readers', async () => {
  server.use(http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data: [{
    id: '8', kind: 'APPROVAL', status: 'PENDING', canReply: false,
    body: { stepName: 'Write the acceptance summary and wait for approval', message: 'Step 10109', approvers: [{ userId: 9, name: 'Approver A' }] },
  }] })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  expect(await screen.findByText('Write the acceptance summary and wait for approval · Awaiting human approval')).toBeInTheDocument();
  expect(screen.queryByText('Step 10109')).not.toBeInTheDocument();
  expect(screen.getByText(/Approver A/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Approve and continue' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Request changes' })).toBeDisabled();
  expect(screen.getByLabelText('Approval note')).toBeDisabled();
  view.unmount(); queryClient.clear();
});

it('requires feedback for revision but allows approval without a note', async () => {
  const answers: unknown[] = [];
  server.use(
    http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data: [{
      id: '8', kind: 'APPROVAL', status: 'PENDING', canReply: true, body: { stepName: 'Acceptance summary' },
    }] })),
    http.post('/api/workitems/1/dispatch-requests/8/reply', async ({ request }) => {
      answers.push(await request.json()); return HttpResponse.json({ success: true, data: {} });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Request changes' }));
  expect(await screen.findByText('Enter a note when requesting changes')).toBeInTheDocument();
  expect(answers).toEqual([]);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Acceptance summary · Awaiting human approval')).toBeInTheDocument();
  expect(screen.getByText('Enter a note when requesting changes')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  fireEvent.click(screen.getByRole('button', { name: 'Approve and continue' }));
  await waitFor(() => expect(answers).toContainEqual({ action: 'approve', content: { note: '' } }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Request changes' })).not.toBeDisabled());
  fireEvent.change(screen.getByLabelText('Approval note'), { target: { value: '  Additional test results  ' } });
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByLabelText('Approval note')).toHaveValue('  Additional test results  ');
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
  await waitFor(() => expect(answers).toContainEqual({ action: 'reject', content: { note: 'Additional test results' } }));
  view.unmount(); queryClient.clear();
});

it('renders standard multiple choices and submits choices together with a custom answer', async () => {
  let answer: unknown;
  server.use(
    http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data: [{
      id: '9', kind: 'INPUT', status: 'PENDING', canReply: true, body: { stepName: 'Choose the verification scope', message: 'Select regions', schema: {
        type: 'object', properties: { regions: { type: 'array', items: { type: 'string', enum: ['Shanghai', 'Beijing'] } } }, required: ['regions'],
      } },
    }] })),
    http.post('/api/workitems/1/dispatch-requests/9/reply', async ({ request }) => {
      answer = await request.json(); return HttpResponse.json({ success: true, data: {} });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Shanghai' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Other ideas' }));
  fireEvent.change(screen.getByTestId('elicitation-other-input-regions'), { target: { value: 'Shenzhen' } });
  fireEvent.click(screen.getByTestId('elicitation-submit-9'));
  await waitFor(() => expect(answer).toEqual({ action: 'accept', content: { regions: ['Shanghai', 'Shenzhen'] } }));
  view.unmount(); queryClient.clear();
});

it('keeps approval distinct from live choices and submits custom answers', async () => {
  const answers: unknown[] = [];
  server.use(
    http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, code: '0', data: [
      { id: '1', dispatchId: '10', kind: 'INPUT', status: 'PENDING', canReply: true, body: { message: 'Choose an environment', schema: {
        type: 'object', properties: { target: { type: 'string', enum: ['dev', 'test'] } }, required: ['target'],
      } } },
      { id: '2', dispatchId: '10', kind: 'APPROVAL', status: 'PENDING', canReply: true, body: { message: 'Review the implementation', context: { fingerprint: 'version-1' } } },
    ] })),
    http.post('/api/workitems/1/dispatch-requests/:id/reply', async ({ request, params }) => {
      answers.push({ id: params.id, ...await request.json() as object });
      return HttpResponse.json({ success: true, code: '0', data: {} });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  await screen.findByText('Choose an environment');
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workitem', '1'] }));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workitems'] });
  expect(screen.getByText('dev')).toBeInTheDocument();
  expect(screen.queryByTestId('elicitation-skip-2')).toBeNull();
  // Work item 56330: collapse/expand is only enabled by the clarification panel; this dispatch-request confirmation reuse must not show a collapse entry.
  expect(screen.queryByTestId('elicitation-toggle-1')).toBeNull();
  expect(screen.queryByTestId('elicitation-collapsed-1')).toBeNull();
  fireEvent.click(screen.getByTestId('elicitation-option-target-other'));
  fireEvent.change(screen.getByTestId('elicitation-other-input-target'), { target: { value: 'staging' } });
  fireEvent.click(screen.getByTestId('elicitation-submit-1'));
  await waitFor(() => expect(answers).toContainEqual({ id: '1', action: 'accept', content: { target: 'staging' } }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Approve and continue' })).not.toHaveClass('ant-btn-loading'));
  fireEvent.change(screen.getByLabelText('Approval note'), { target: { value: 'checked' } });
  fireEvent.click(screen.getByRole('button', { name: 'Approve and continue' }));
  await waitFor(() => expect(answers).toContainEqual({ id: '2', action: 'approve', content: { note: 'checked' } }));
  view.unmount(); queryClient.clear();
});

const historyTitle = 'Execution questions and human approval history';

it.each([{ data: [] }, { data: [{ id: '1', kind: 'INPUT', status: 'PENDING', body: { message: 'Choose an environment' } }] }])('only renders sections that have records: %j', async ({ data }) => {
  server.use(http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  await waitFor(() => expect(queryClient.getQueryData(['dispatch-requests', '1'])).toEqual(data));
  expect(Boolean(screen.queryByText(historyTitle))).toBe(data.length > 0);
  view.unmount(); queryClient.clear();
});

it('keeps approval controls inside the human history alongside structured answers', async () => {
  const data = [
    { id: '4', kind: 'APPROVAL', status: 'PENDING', canReply: true, body: { stepName: 'Approval step', stepAttempt: 3, context: { evidenceRefs: ['report.md'], fingerprint: 'version-3' } } },
    { id: '3', kind: 'APPROVAL', status: 'RESOLVED', actorId: '10000', actorName: 'Approver A', answeredAt: new Date(2026, 9, 12, 14, 4, 47).getTime(), body: { stepName: 'Approval step', stepAttempt: 2 }, answer: { action: 'reject', content: { note: 'Additional acceptance evidence' } } },
    { id: '2', kind: 'INPUT', status: 'RESOLVED', actorId: '9', answeredAt: new Date(2026, 9, 12, 13, 3, 21).toISOString(), body: { stepName: 'Select scope', message: 'Which regions should be selected?', schema: { type: 'object', properties: { regions: { type: 'array', title: 'Regions' }, confirm: { type: 'boolean', title: 'Confirmed' } } } }, answer: { action: 'accept', content: { regions: ['Shanghai', 'Beijing'], confirm: false } } },
  ];
  server.use(http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  const human = await screen.findByRole('region', { name: historyTitle });
  expect(within(human).getByLabelText('Approval note')).toBeVisible();
  expect(within(human).getByRole('button', { name: 'Approve and continue' })).toBeVisible();
  expect(within(human).getByText('Approver: Approver A')).toBeVisible();
  expect(within(screen.getByTestId('dispatch-request-3')).getByText('Approval time: 2026年10月12日 14:04:47')).toBeVisible();
  expect(within(screen.getByTestId('dispatch-request-2')).getByText('Answered at: 2026年10月12日 13:03:21')).toBeVisible();
  expect(within(screen.getByTestId('dispatch-request-4')).queryByText(/Approval time/)).not.toBeInTheDocument();
  expect(within(human).getByText('Additional acceptance evidence')).toBeVisible();
  expect(within(human).getByText('Regions')).toBeVisible();
  expect(within(human).getByText('Shanghai')).toBeVisible();
  expect(within(human).getByText('No')).toBeVisible();
  expect(within(human).getByText('Answered by Unknown user')).toBeVisible();
  expect(human.querySelector('pre')).toBeNull();
  expect(within(human).getAllByTestId(/^dispatch-request-/).map(card => card.dataset.testid)).toEqual(['dispatch-request-4', 'dispatch-request-3', 'dispatch-request-2']);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Approver: Approver A')).toBeVisible();
  expect(screen.getByText('Answered by Unknown user')).toBeVisible();
  expect(screen.getByText('Approval time: Oct 12, 2026, 2:04:47 PM')).toBeVisible();
  expect(screen.getByText('Answered at: Oct 12, 2026, 1:03:21 PM')).toBeVisible();
  expect(screen.getByText('Additional acceptance evidence')).toBeVisible();
  expect(screen.getByText('No')).toBeVisible();
  view.unmount(); queryClient.clear();
});

it('sizes the scroll viewport to the first two complete cards', async () => {
  const data = [3, 2, 1].map(id => ({ id: String(id), kind: 'APPROVAL', status: 'RESOLVED', body: { stepName: 'Approval step' }, answer: { action: 'approve', content: { note: `Round ${id}` } } }));
  server.use(http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data })));
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { height: (this as HTMLElement).dataset.testid === 'dispatch-request-3' ? 180 : 220 } as DOMRect;
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" /></QueryClientProvider>);
  fireEvent.click(await screen.findByText(historyTitle));
  const region = screen.getByRole('region', { name: historyTitle });
  await waitFor(() => expect(region).toHaveStyle({ maxHeight: '416px', overflowY: 'auto' }));
  expect(within(region).getAllByTestId(/^dispatch-request-/)).toHaveLength(3);
  view.unmount(); queryClient.clear(); bounds.mockRestore();
});

it('opens approval evidence from its own execution in the authenticated preview and retains the version', async () => {
  const artifact: Artifact = { id: 7, workitemId: 1, dispatchId: 10, name: 'artifacts/output/approval-summary.md', type: 'DELIVERABLE', size: 100, gmtCreate: '2026-10-12T05:35:00Z' };
  const requests = [{ id: '8', dispatchId: 10, kind: 'APPROVAL', status: 'PENDING', canReply: false,
    body: { stepName: 'Approval step', context: { fingerprint: 'version-1', evidenceRefs: ['output/approval-summary.md', 'missing.md'] } } }];
  server.use(
    http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data: requests })),
    http.get('/api/artifacts/7/download', () => HttpResponse.json({ success: true, data: 'https://oss.example/approval-summary.md' })),
  );
  useAuthStore.getState().setTokens('preview-token', 'refresh-token');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('# Approval summary\nVersion one original text {0}', { status: 200 })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" artifacts={[artifact, { ...artifact, id: 99, dispatchId: 11 }]} /></QueryClientProvider>);
  fireEvent.click(await screen.findByText('View the artifacts and version for this approval'));
  expect(screen.getByText('version-1')).toBeVisible();
  expect(screen.getByText('missing.md').closest('button, a')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'output/approval-summary.md' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Approval summary' })).toBeVisible());
  expect(screen.getByText('Version one original text {0}')).toBeVisible();
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe('/api/artifacts/7/preview');
  expect((init?.headers as Headers).get('Authorization')).toBe('Bearer preview-token');
  expect(await screen.findByRole('link', { name: /Download/ })).toHaveAttribute('href', 'https://oss.example/approval-summary.md');
  expect(screen.getByRole('button', { name: 'Approve and continue' })).toBeDisabled();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('Artifact version')).toBeInTheDocument();
  expect(screen.getByText('version-1')).toBeInTheDocument();
  expect(screen.getByText('Version one original text {0}')).toBeVisible();
  view.unmount(); queryClient.clear();
});

it('does not link missing, ambiguous or unsafe evidence to unrelated artifacts', async () => {
  const artifact: Artifact = { id: 7, workitemId: 1, dispatchId: 10, name: 'output/a/report.md', type: 'DELIVERABLE', size: 100, gmtCreate: '2026-10-12T05:35:00Z' };
  server.use(http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, data: [{
    id: '8', dispatchId: '10', kind: 'APPROVAL', status: 'PENDING', canReply: true,
    body: { context: { fingerprint: 'version-1', evidenceRefs: ['report.md', 'other-run.md', 'javascript:alert(1)'] } },
  }] })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={queryClient}><DispatchRequests workitemId="1" artifacts={[
    artifact, { ...artifact, id: 8, name: 'output/b/report.md' }, { ...artifact, id: 9, dispatchId: 11, name: 'other-run.md' },
  ]} /></QueryClientProvider>);
  fireEvent.click(await screen.findByText('View the artifacts and version for this approval'));
  for (const name of ['report.md', 'other-run.md', 'javascript:alert(1)']) {
    expect(screen.getByText(name)).toBeVisible();
    expect(screen.getByText(name).closest('button, a')).toBeNull();
  }
  view.unmount(); queryClient.clear();
});
