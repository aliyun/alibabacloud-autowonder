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
const template = {
  templateKey: 'watch', templateVersion: 3, deployed: true, ready: true,
  definition: {
    name: 'My feed', objectName: 'Topic',
    maxConcurrency: 10, defaultIntervalSeconds: 900,
    properties: [
      { name: 'repository', type: 'string', required: true, primaryKey: true },
      { name: 'topicId', type: 'integer', required: true, primaryKey: true },
    ],
    context: [], script: 'async function check(params) { return { events: [] }; }',
    events: [
      { key: 'unread', name: 'New response', stop: false },
      { key: 'closed', name: 'Closed', stop: true },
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
    http.post('/api/listeners/list_listener_context', () => ok({ items: [
      { key: 'since', type: 'datetime' }, { key: 'lastSuccessAt', type: 'datetime' },
    ] })),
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

it('publishes only the current successful trial and leaves typed parameters out of the definition', async () => {
  const submitted: unknown[] = [];
  const previews: unknown[] = [];
  server.use(
    http.post('/api/listeners/preview_listener', async ({ request }) => {
      previews.push(await request.json());
      const results = [
        { complete: false, errorCode: 'TIMEOUT', events: [] },
        { complete: true, trialId: 'invalid', events: [{ type: 'unknown', id: '1' }] },
        { complete: true, trialId: 'valid', events: [{ type: 'unread', id: '2', summary: 'First item' }] },
        { complete: true, trialId: 'zero', events: [] },
      ];
      return ok({ ...results[previews.length - 1], durationMs: 10, observedAt: '2026-12-15T00:01:00Z' });
    }),
    http.post('/api/listeners/register_listener_template', async ({ request }) => {
      submitted.push(await request.json());
      return ok({ ...template, templateVersion: 4, ready: false, deployed: false });
    }),
  );
  page('/skills');
  fireEvent.click(await screen.findByText('监听器'));
  fireEvent.click(await screen.findByRole('button', { name: '编辑监听器 My feed' }));
  const modal = within(await screen.findByRole('dialog', { name: '编辑监听器' }));
  fireEvent.change(await modal.findByLabelText('最大并发'), { target: { value: '2' } });
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(modal.getByLabelText('Max concurrency')).toHaveValue('2');
  expect(modal.getByDisplayValue('My feed')).toBeInTheDocument();
  const next = () => fireEvent.click(modal.getByRole('button', { name: 'Next' }));
  next();
  expect(modal.getByDisplayValue('unread')).toBeInTheDocument();
  next();
  expect(modal.getByDisplayValue(template.definition.script)).toBeInTheDocument();
  next();
  fireEvent.change(modal.getByLabelText('repository'), { target: { value: 'example/project' } });
  fireEvent.change(modal.getByLabelText('topicId'), { target: { value: '45' } });
  const save = modal.getByRole('button', { name: 'Publish v4' });
  const run = modal.getByRole('button', { name: 'Run once' });
  fireEvent.click(run);
  expect(await modal.findByText(/TIMEOUT/)).toBeInTheDocument();
  expect(save).toBeDisabled();
  fireEvent.click(run);
  expect(await modal.findByText(/undeclared/i)).toBeInTheDocument();
  expect(save).toBeDisabled();
  fireEvent.click(run);
  expect(await modal.findByText('First item')).toBeInTheDocument();
  expect(save).toBeEnabled();
  fireEvent.change(modal.getByLabelText('topicId'), { target: { value: '0' } });
  expect(save).toBeDisabled();
  expect(modal.queryByText('First item')).toBeNull();
  fireEvent.click(run);
  await waitFor(() => expect(save).toBeEnabled());
  expect(previews[3]).toEqual({ templateKey: 'watch', definition: { ...template.definition, maxConcurrency: 2 },
    parameters: { repository: 'example/project', topicId: 0 } });
  fireEvent.click(save);
  await waitFor(() => expect(submitted).toEqual([{ templateKey: 'watch', expectedVersion: 3, trialId: 'zero',
    idempotencyKey: expect.any(String), definition: { ...template.definition, maxConcurrency: 2 } }]));
});

it('creates events before the script, locks primary keys and preserves imported code across edits', async () => {
  page('/skills');
  fireEvent.click(await screen.findByText('监听器'));
  fireEvent.click(await screen.findByRole('button', { name: '新增能力' }));
  const modal = within(await screen.findByRole('dialog', { name: '新增能力 · 监听器' }));
  const next = () => fireEvent.click(modal.getByRole('button', { name: '下一步' }));
  fireEvent.change(modal.getByLabelText('名称'), { target: { value: 'New feed' } });
  next();
  fireEvent.change(modal.getByLabelText('事件名称'), { target: { value: 'Update' } });
  fireEvent.change(modal.getByLabelText('事件标识'), { target: { value: 'UPDATE' } });
  next();
  const code = modal.getByLabelText('监听脚本');
  expect((code as HTMLTextAreaElement).value).toContain('UPDATE');
  fireEvent.click(modal.getByRole('button', { name: '添加属性' }));
  fireEvent.change(modal.getByLabelText('属性名'), { target: { value: 'feedId' } });
  fireEvent.click(modal.getByLabelText('主键'));
  expect(modal.getByLabelText('必填')).toBeChecked();
  expect(modal.getByLabelText('必填')).toBeDisabled();
  fireEvent.click(await modal.findByLabelText(/监听开始时间/));
  expect((code as HTMLTextAreaElement).value).toContain('since, feedId');
  const script = 'async function check(params) { return { events: [] }; }';
  const oversized = new File(['a'.repeat(32769)], 'big.js', { type: 'text/javascript' });
  fireEvent.change(modal.getByLabelText('导入 .js'), { target: { files: [oversized] } });
  expect(await modal.findByText(/32 KiB/)).toBeInTheDocument();
  const file = new File([script], 'watch.js', { type: 'text/javascript' });
  fireEvent.change(modal.getByLabelText('导入 .js'), { target: { files: [file] } });
  const confirm = await screen.findByRole('button', { name: '替换内容' });
  expect(code).not.toHaveValue(script);
  fireEvent.click(confirm);
  await waitFor(() => expect(code).toHaveValue(script));
  fireEvent.click(modal.getByRole('button', { name: '上一步' }));
  fireEvent.change(modal.getByLabelText('事件标识'), { target: { value: 'CHANGED' } });
  next();
  expect(modal.getByLabelText('监听脚本')).toHaveValue(script);
  fireEvent.click(modal.getByRole('button', { name: '生成骨架' }));
  fireEvent.click(await screen.findByRole('button', { name: '重新生成脚本' }));
  await waitFor(() => expect((modal.getByLabelText('监听脚本') as HTMLTextAreaElement).value).toContain('CHANGED'));
});

it('separates deployment confirmation from publishing and reloads executor readiness', async () => {
  let deployed = false;
  let sent: unknown;
  server.use(
    http.post('/api/listeners/list_listener_templates', () => ok({ items: [{ ...template, deployed, ready: deployed }] })),
    http.post('/api/listeners/deploy_listener_template', async ({ request }) => {
      sent = await request.json();
      deployed = true;
      return ok(template);
    }),
  );
  page('/skills');
  fireEvent.click(await screen.findByText('监听器'));
  fireEvent.click((await screen.findAllByRole('button', { name: '下发到执行器' }))[0]);
  expect(sent).toBeUndefined();
  fireEvent.click(await screen.findByRole('button', { name: '确认下发' }));
  expect(await screen.findByText('已就绪')).toBeInTheDocument();
  expect(sent).toEqual({ templateKey: 'watch', templateVersion: 3, idempotencyKey: expect.any(String) });
});

const policy = '{ "requiredEvidence": [{"kind":"REPORT"}], "checklistRequired":true, "askWhenUnclear":false }';
const existingBinding = { templateRef: { templateKey: 'watch', templateVersion: 3 },
  onEvent: { unread: { action: 'notify' }, closed: { action: 'record' } } };
function mockSteps(bound = false) {
  const updates: unknown[] = [];
  server.use(
    http.get('/api/sdlcs/1', () => ok({ id: '1', name: 'Delivery', version: 7, status: 'DRAFT', steps: [{
      id: '3', name: 'Submit', kind: 'handoff', stepOrder: 1, instructionMd: 'Review', gatePolicyJson: policy,
      checklistJson: '["Review"]', timeoutSeconds: 60, retryBudget: 2, listenerBindings: bound ? [existingBinding] : [],
    }] })),
    http.put('/api/sdlcs/1/steps/3', async ({ request }) => { updates.push(await request.json()); return ok({ id: '3' }); }),
    http.get('/api/agents', () => ok([{ id: '42', name: 'Anna', status: 'ONLINE', sdlcId: '53' }])),
    http.get('/api/sdlcs', () => ok([{ id: '53', name: 'Delivery', status: 'ENABLED' }])),
  );
  page('/sdlcs/1');
  return updates;
}
async function edit() {
  fireEvent.click(await screen.findByRole('button', { name: '编辑步骤' }));
  const modal = within(await screen.findByRole('dialog'));
  fireEvent.click(await modal.findByRole('tab', { name: '事件监听' }));
  return modal;
}

it('edits one event at a time and saves both tabs without touching the gate policy', async () => {
  const updates = mockSteps();
  const modal = await edit();
  const add = await modal.findByRole('button', { name: '添加监听器' });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
  const row = await modal.findByRole('button', { name: /New response.*仅记录/ });
  expect(modal.queryByText('预览绑定')).toBeNull();
  fireEvent.click(row);
  expect(modal.getByRole('button', { name: '完成当前工单' })).toBeDisabled();
  fireEvent.click(modal.getByRole('button', { name: '通知工单负责人' }));
  fireEvent.click(modal.getByRole('button', { name: /Closed.*终止监听/ }));
  expect(row).toHaveAttribute('aria-expanded', 'false');
  const complete = modal.getByRole('button', { name: '完成当前工单' });
  fireEvent.click(complete);
  fireEvent.keyDown(complete, { key: 'Escape', keyCode: 27 });
  expect(modal.queryByRole('group', { name: '执行动作' })).toBeNull();
  fireEvent.click(modal.getByRole('button', { name: '更换监听器' }));
  const current = await screen.findByRole('menuitemradio', { name: /My feed/ });
  expect(current).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(current);
  fireEvent.click(modal.getByRole('tab', { name: '步骤设置' }));
  fireEvent.change(modal.getByDisplayValue('Submit'), { target: { value: 'Send' } });
  fireEvent.click(modal.getByRole('tab', { name: '事件监听' }));
  expect(modal.getByText('通知工单负责人')).toBeInTheDocument();
  fireEvent.click(modal.getByRole('button', { name: '保存步骤' }));
  await waitFor(() => expect(updates).toHaveLength(1));
  expect(updates[0]).toMatchObject({ expectedVersion: 7, idempotencyKey: expect.any(String), gatePolicyJson: policy,
    name: 'Send', kind: 'handoff', instructionMd: 'Review', checklistJson: '["Review"]', timeoutSeconds: 60, retryBudget: 2 });
  expect((updates[0] as { listenerBindings: unknown[] }).listenerBindings).toEqual([{
    ...existingBinding, onEvent: { unread: { action: 'notify' }, closed: { action: 'complete' } },
  }]);
});

it('opens an existing workflow from a ready version without writing until step confirmation', async () => {
  let saved = false;
  server.use(
    http.get('/api/sdlcs', () => ok([{ id: '1', name: 'Delivery', status: 'DRAFT' }])),
    http.get('/api/sdlcs/1', () => ok({ id: '1', name: 'Delivery', status: 'DRAFT', version: 1,
      steps: [{ id: '3', name: 'Review', stepOrder: 1, kind: 'handoff', instructionMd: 'Send report' }] })),
    http.put('/api/sdlcs/1/steps/3', () => { saved = true; return ok({ id: '3' }); }),
  );
  page('/skills');
  fireEvent.click(await screen.findByText('监听器'));
  fireEvent.click(await screen.findByRole('button', { name: '配置 SDLC' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delivery' }));
  fireEvent.click(await screen.findByRole('button', { name: '绑定到此步' }));
  expect(await screen.findByRole('button', { name: /New response.*仅记录/ })).toBeInTheDocument();
  expect(saved).toBe(false);
});

it('only shows destination choices for handoffs, and saves agent and workflow IDs as strings', async () => {
  const updates = mockSteps(true);
  const modal = await edit();
  fireEvent.click(await modal.findByRole('button', { name: /New response/ }));
  expect(modal.queryByRole('combobox', { name: '数字员工' })).toBeNull();
  fireEvent.click(modal.getByRole('button', { name: '交给数字员工' }));
  fireEvent.mouseDown(await modal.findByRole('combobox', { name: '数字员工' }));
  fireEvent.click(await screen.findByText('Anna'));
  fireEvent.mouseDown(modal.getByRole('combobox', { name: '交付流程' }));
  fireEvent.click(await screen.findByText('Delivery', { selector: '.ant-select-item-option-content' }));
  fireEvent.click(modal.getByRole('button', { name: '保存步骤' }));
  await waitFor(() => expect(updates).toHaveLength(1));
  expect(updates[0]).toMatchObject({ listenerBindings: [{
    onEvent: { unread: { action: 'handoff', agentRef: '42', sdlcRef: '53' } },
  }] });
});

it('discards a replacement on cancel and sends [] only on confirmed removal', async () => {
  const updates = mockSteps(true);
  server.use(http.post('/api/listeners/list_listener_templates', () => ok({ items: [
    template, { ...template, templateVersion: 4, definition: { ...template.definition,
      events: [{ name: 'Other event', key: 'other', stop: false }] } },
    { ...template, templateVersion: 5, deployed: false, ready: false },
  ] })));
  let modal = await edit();
  fireEvent.click(await modal.findByRole('button', { name: '更换监听器' }));
  const items = await screen.findAllByRole('menuitemradio');
  expect(items).toHaveLength(2);
  fireEvent.click(screen.getByRole('menuitemradio', { name: /v4/ }));
  expect(modal.getByText('Other event')).toBeInTheDocument();
  fireEvent.click(modal.getByRole('button', { name: /Cancel|取\s*消/ }));
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(updates).toHaveLength(0);
  modal = await edit();
  expect(await modal.findByText('通知工单负责人')).toBeInTheDocument();
  fireEvent.click(modal.getByRole('button', { name: '移除监听' }));
  expect(modal.getByText('此步骤未绑定监听器')).toBeInTheDocument();
  fireEvent.click(modal.getByRole('button', { name: '保存步骤' }));
  await waitFor(() => expect(updates).toHaveLength(1));
  expect(updates[0]).toMatchObject({ expectedVersion: 7, listenerBindings: [], gatePolicyJson: policy });
});

it('requires explicit stop confirmation with a fresh idempotency key and reads back the object', async () => {
  let stopped = false;
  const requests: Record<string, unknown>[] = [];
  const run = () => ({ listenerRunId: 'lr-9', workitemId: 7, stateVersion: stopped ? 3 : 2,
    state: stopped ? 'STOPPED' : 'ACTIVE', queryState: 'IDLE', round: 1,
    templateKey: 'watch', templateVersion: 3, actionReason: stopped ? undefined : 'OBJECTS_INCOMPLETE', actionError: 'DISPATCH_ERROR', lastError: 'TIMEOUT',
    registeredAt: 1797290000000, nextCheckAt: 1797290900000,
    events: [{ type: 'unread', id: 'u1', summary: 'New reply!', action: 'notify', status: 'DONE', createdAt: 1797290900000 }],
    target: { repository: 'demo/client', topicId: 15 } });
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
  expect(await screen.findByText('其他对象尚未满足完成条件')).toBeInTheDocument();
  expect(screen.getByText('动作失败：DISPATCH_ERROR')).toBeInTheDocument();
  expect(screen.getByText('检查失败：查询超时')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: /详\s*情/ }));
  expect(await screen.findByText('New reply!')).toBeInTheDocument();
  expect(screen.getAllByText('首次注册').length).toBeGreaterThan(0);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Close|关闭/ }));
  fireEvent.click(await screen.findByRole('button', { name: /停\s*止/ }));
  const confirm = await screen.findByRole('button', { name: '确认停止' });
  expect(stopped).toBe(false);
  fireEvent.click(confirm);
  expect(await screen.findByText('已停止')).toBeInTheDocument();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({ listenerRunId: 'lr-9', expectedVersion: 2, action: 'stop', confirmationRef: 'once' });
  expect(requests[1].idempotencyKey).not.toBe(requests[0].idempotencyKey);
});
