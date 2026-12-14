import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import { SdlcDetailPage } from '../sdlc/SdlcDetailPage';
import { SkillListPage } from '../skill/SkillListPage';
import { ListenerRuns } from './ListenerRuns';

const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', message: '', data });
const source = {
  sourceRef: { key: 'topic', kind: 'script', version: 1 }, name: 'Public feed',
  parameterSchema: { type: 'object', required: ['repository', 'mrId'], additionalProperties: false,
    properties: { repository: { type: 'string' }, mrId: { type: 'string' } } },
};
const template = {
  templateKey: 'watch', templateVersion: 3,
  definition: {
    sourceRef: source.sourceRef, parameterSchema: source.parameterSchema, name: 'My feed', mode: 'continuous',
    maxConcurrency: 10, defaultIntervalSeconds: 900,
    fieldMap: { state: '/state', items: '/items', id: '/id', revision: '/revision', changedAt: '/changedAt', itemState: '/state', summary: '/summary' },
    startBoundary: 'registration', trackRevision: true,
    events: [
      { key: 'unread', name: 'New response', when: { field: 'item.state', op: 'eq', value: 'unread' } },
      { key: 'closed', name: 'Closed', when: { field: 'state', op: 'eq', value: 'closed' } },
    ],
  },
};
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.getState().setCurrentWorkspace({ id: 3, name: 'Space', description: '' }, 'READ_WRITE');
  server.use(
    http.get('/api/listeners/capabilities', () => ok({ available: true })),
    http.get('/api/skills', () => ok({ list: [], total: 0 })),
    http.get('/api/workitems/7/recovery', () => ok({ executions: [], registrationIssues: [] })),
    http.get('/api/workspaces/current/members', () => ok([])),
    http.post('/api/listeners/list_listener_sources', () => ok({ items: [source] })),
    http.post('/api/listeners/list_listener_templates', () => ok({ items: [template] })),
    http.post('/api/listeners/get_listener_template', () => ok(template)),
  );
});
afterEach(async () => {
  cleanup();
  client.clear();
  useAuthStore.getState().clear();
  await i18n.changeLanguage('zh-CN');
});
function page(route: string) {
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route path="/sdlcs/:id" element={<SdlcDetailPage />} />
        <Route path="/skills" element={<SkillListPage />} />
        <Route path="/runs" element={<ListenerRuns workitemId="7" canControl />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

it('shows only discovered listener capabilities and requires a successful fresh preview to publish a new version', async () => {
  const submitted: unknown[] = [];
  const previews: unknown[] = [];
  server.use(
    http.post('/api/listeners/preview_listener', async ({ request }) => {
      previews.push(await request.json());
      return ok(previews.length === 1
        ? { complete: false, errorCode: 'TIMEOUT', events: [], excluded: [] }
        : { complete: true, events: [{ key: 'unread', summary: 'First item' }], excluded: [] });
    }),
    http.post('/api/listeners/register_listener_template', async ({ request }) => {
      submitted.push(await request.json());
      return ok({ templateKey: 'watch', templateVersion: 4 });
    }),
  );
  page('/skills');
  fireEvent.click(await screen.findByText('监听器'));
  fireEvent.click(await screen.findByRole('button', { name: '编辑监听器 My feed' }));
  const modal = within(await screen.findByRole('dialog', { name: '编辑监听器' }));
  const concurrency = await modal.findByLabelText('最大并发');
  expect(concurrency).toHaveValue('10');
  fireEvent.change(concurrency, { target: { value: '2' } });
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(modal.getByLabelText('Max concurrency')).toHaveValue('2');
  expect(modal.getByDisplayValue('My feed')).toBeInTheDocument();
  for (let i = 0; i < 3; i++) fireEvent.click(await modal.findByRole('button', { name: 'Next' }));
  fireEvent.change(modal.getByLabelText('repository'), { target: { value: 'example/project' } });
  fireEvent.change(modal.getByLabelText('mrId'), { target: { value: '45' } });
  const save = modal.getByRole('button', { name: 'Save new version' });
  const run = modal.getByRole('button', { name: 'Run preview' });
  fireEvent.click(run);
  expect(await modal.findByText(/TIMEOUT/)).toBeInTheDocument();
  expect(save).toBeDisabled();
  fireEvent.click(run);
  expect(await modal.findByText(/First item/)).toBeInTheDocument();
  expect(save).toBeEnabled();
  fireEvent.change(modal.getByLabelText('mrId'), { target: { value: '46' } });
  expect(save).toBeDisabled();
  expect(modal.queryByText(/First item/)).toBeNull();
  fireEvent.click(run);
  await waitFor(() => expect(save).toBeEnabled());
  expect(previews).toHaveLength(3);
  expect(previews[2]).toMatchObject({ templateKey: 'watch', parameters: { mrId: '46' } });
  fireEvent.click(save);
  await waitFor(() => expect(submitted).toHaveLength(1));
  expect(submitted[0]).toMatchObject({ templateKey: 'watch', expectedVersion: 3, idempotencyKey: expect.any(String),
    definition: { ...template.definition, maxConcurrency: 2 } });
  expect(submitted[0]).not.toHaveProperty('parameters');
});

it('adds a pinned continuous binding inside the original step modal without replacing other gate requirements', async () => {
  const existing = { requiredEvidence: [{ kind: 'REPORT' }], checklistRequired: true };
  let update: Record<string, unknown> | undefined;
  server.use(
    http.get('/api/sdlcs/1', () => ok({ id: '1', name: 'Delivery', version: 7, status: 'DRAFT', steps: [{
      id: '3', name: 'Submit', kind: 'handoff', stepOrder: 1, instructionMd: 'Review', gatePolicyJson: JSON.stringify(existing),
    }] })),
    http.put('/api/sdlcs/1/steps/3', async ({ request }) => { update = await request.json() as Record<string, unknown>; return ok({ id: '3' }); }),
  );
  page('/sdlcs/1');
  fireEvent.click(await screen.findByRole('button', { name: '编辑步骤' }));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.queryByRole('button', { name: '添加监听器' })).toBeNull();
  fireEvent.click(await modal.findByText('事件监听（可选）'));
  const add = await modal.findByRole('button', { name: '添加监听器' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  expect(await modal.findByText('New response')).toBeInTheDocument();
  expect(modal.queryByText('最大并发')).toBeNull();
  fireEvent.click(modal.getByRole('button', { name: '预览绑定' }));
  expect(await modal.findByText(/demo\/library/)).toBeInTheDocument();
  expect(modal.getByText(/demo\/service/)).toBeInTheDocument();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  fireEvent.click(modal.getByRole('button', { name: /OK|确\s*定/ }));
  await waitFor(() => expect(update).toBeDefined());
  expect(update).toMatchObject({ expectedVersion: 7, idempotencyKey: expect.any(String), listenerBindings: [{
    templateRef: { templateKey: 'watch', templateVersion: 3 }, pollIntervalSeconds: 900,
    parameterBindings: { mrId: { field: 'externalId' } },
  }] });
  expect(JSON.parse(update!.gatePolicyJson as string)).toMatchObject({ ...existing, evidenceDeclarations: [{ kind: 'CODE_REVIEW' }] });
});

it('requires explicit stop confirmation with a fresh idempotency key and reads back the object', async () => {
  let stopped = false;
  const requests: Record<string, unknown>[] = [];
  const run = () => ({ listenerRunId: 'lr-9', workitemId: 7, stateVersion: stopped ? 3 : 2,
    state: stopped ? 'STOPPED' : 'ACTIVE', queryState: 'IDLE', round: 1,
    templateKey: 'watch', templateVersion: 3, target: { repository: 'demo/client', mrId: '15' } });
  server.use(
    http.post('/api/listeners/list_listener_runs', () => ok({ items: [run()] })),
    http.post('/api/listeners/get_listener_run', () => ok(run())),
    http.post('/api/listeners/control_listener_run', async ({ request }) => {
      const args = await request.json() as Record<string, unknown>;
      requests.push(args);
      if (!args.confirmationRef) return ok({ code: 'CONFIRMATION_REQUIRED', confirmationRef: 'once' });
      stopped = true;
      return ok({ accepted: true, stateVersion: 3 });
    }),
  );
  page('/runs');
  fireEvent.click(await screen.findByText('监听记录'));
  fireEvent.click(await screen.findByRole('button', { name: /停\s*止/ }));
  const confirm = await screen.findByRole('button', { name: '确认停止' });
  expect(stopped).toBe(false);
  fireEvent.click(confirm);
  expect(await screen.findByText('已停止')).toBeInTheDocument();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({ listenerRunId: 'lr-9', expectedVersion: 2, action: 'stop', confirmationRef: 'once' });
  expect(requests[1].idempotencyKey).not.toBe(requests[0].idempotencyKey);
});
