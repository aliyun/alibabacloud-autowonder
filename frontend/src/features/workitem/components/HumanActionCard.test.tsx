import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse, delay } from 'msw';
import { server } from '@/test/mocks/server';
import { i18n } from '@/shared/i18n';
import type { Workitem } from '@/shared/types/workitem';
import { HumanActionCard, type HumanAction } from './HumanActionCard';

vi.mock('@/shared/ui/MarkdownView', () => ({ MarkdownView: ({ content }: { content: string }) => <div>{content}</div> }));
const action: HumanAction = { eventId: 52, dispatchId: 18, expectedVersion: 25, returnAgentId: 26,
  returnAgentName: '测试验收', summaryMd: '请补验新版浏览器并提供证据', documents: [], canContinue: true, blockedReason: null };
const item = { id: 8, version: 25, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN',
  assigneeRef: 10, assigneeName: '管理员' } as Workitem;
function setup(canWrite = true, data: HumanAction | null = action, isAssignee = true, onLoad = vi.fn()) {
  server.use(http.get('/api/workitems/8/human-action', () => {
    onLoad();
    return HttpResponse.json({ success: true, data });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><HumanActionCard item={item} canWrite={canWrite} isAssignee={isAssignee} /></QueryClientProvider>);
}
afterEach(async () => { cleanup(); await act(async () => { await i18n.changeLanguage('zh-CN'); }); });

describe('HumanActionCard', () => {
  it('shows the actual task and fixed recipient; one click records response without asking for a worker', async () => {
    const bodies: unknown[] = [];
    server.use(http.post('/api/workitems/8/human-action/continue', async ({ request }) => {
      bodies.push(await request.json()); await delay(50); return HttpResponse.json({ success: true, data: item });
    }));
    setup(); expect(await screen.findByText(action.summaryMd!)).toBeInTheDocument();
    expect(screen.getByText('处理后自动交回：测试验收')).toBeInTheDocument();
    const button=screen.getByRole('button', { name: '处理完成，继续' }); expect(button).toBeDisabled();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox'), '已完成补验，证据见附件');
    await userEvent.dblClick(button);
    await screen.findByText('已保存处理结果，并交回 测试验收');
    expect(bodies).toEqual([{ eventId: 52, expectedVersion: 25, response: '已完成补验，证据见附件' }]);
  });
  it('retains the response on failure and does not show success', async () => {
    server.use(http.post('/api/workitems/8/human-action/continue', () => HttpResponse.json({ success: false, code: '40001', message: 'stale' })));
    setup(); await screen.findByText(action.summaryMd!);
    await userEvent.type(screen.getByRole('textbox'), '确认实施计划');
    await userEvent.click(screen.getByRole('button', { name: '处理完成，继续' }));
    await screen.findByText(/未能确认交付成功/);
    expect(screen.getByRole('textbox')).toHaveValue('确认实施计划');
    expect(screen.queryByText(/已保存处理结果/)).not.toBeInTheDocument();
  });
  it('enforces read-only access and displays worker unavailability', async () => {
    setup(false, { ...action, canContinue: false, blockedReason: '接收角色当前不可用' });
    await screen.findByText(action.summaryMd!);
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByRole('button', { name: '处理完成，继续' })).toBeDisabled();
    expect(screen.getByText('接收角色当前不可用')).toBeInTheDocument();
  });
  it('switches system labels to English while retaining raw handoff and role names', async () => {
    setup(); await screen.findByText(action.summaryMd!);
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByText('Automatically return to: 测试验收')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete and continue' })).toBeDisabled();
    expect(screen.getByText(action.summaryMd!)).toBeInTheDocument();
  });
  it('leaves other assignees on the standard alert without fetching handoff details', async () => {
    const onLoad = vi.fn();
    setup(true, action, false, onLoad);
    expect(await screen.findByText(/需人工介入/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(onLoad).not.toHaveBeenCalled();
  });
  it('does not guess a recipient when no source handoff can be resolved', async () => {
    setup(true, null); await waitFor(() => expect(screen.getByText(/需人工介入/)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: '处理完成，继续' })).not.toBeInTheDocument();
  });
});
