import { beforeEach, afterEach, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { message } from 'antd';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { WeComBindingPanel } from './WeComBindingPanel';

const ok = (data: unknown) => ({ success: true, code: '0', message: '', data });
beforeEach(() => {
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
  server.use(
    http.get('/api/agents', () => HttpResponse.json(ok([{ id: 7, name: 'Alpha' }]))),
    http.get('/api/integrations/wecom/bindings', () => HttpResponse.json(ok([]))),
  );
});
afterEach(() => message.destroy());

it('creates a workspace group binding without collecting platform credentials', async () => {
  const user = userEvent.setup();
  let payload: unknown;
  server.use(http.post('/api/integrations/wecom/bindings', async ({ request }) => {
    payload = await request.json();
    return HttpResponse.json(ok({ id: 1, groupId: 'group-1', agentId: 7, status: 'ENABLED', version: 0 }));
  }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><WeComBindingPanel /></MemoryRouter>
  </QueryClientProvider>);
  await user.click(screen.getByRole('button', { name: '新增企业微信群绑定' }));
  await user.type(screen.getByLabelText('企业微信群 ID'), 'group-1');
  await user.click(screen.getByLabelText('数字人'));
  await user.click(await screen.findByText('Alpha'));
  expect(screen.queryByLabelText('Secret')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '保存企业微信绑定' }));
  await waitFor(() => expect(payload).toEqual({ groupId: 'group-1', agentId: 7, status: 'ENABLED' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});
