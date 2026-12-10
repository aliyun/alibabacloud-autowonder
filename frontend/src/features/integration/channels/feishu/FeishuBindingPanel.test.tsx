import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { message } from 'antd';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { FeishuBindingPanel } from './FeishuBindingPanel';
import type { FeishuBinding } from './feishuApi';

const binding: FeishuBinding = { id: 1, bindingMode: 'LEGACY', platformConfigId: null, groupId: null, routeVersion: 0,
  appId: 'cli_test', agentId: 7, status: 'ENABLED', version: 0,
  encryptKeyConfigured: true, callbackUrl: '/api/integrations/feishu/callback?bindingId=1', lastSuccessAt: null, lastError: null };
const ok = (data: unknown) => ({ success: true, code: '0', message: '', data });
function renderPanel() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><FeishuBindingPanel /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
  server.use(http.get('/api/agents', () => HttpResponse.json(ok([{ id: 7, name: 'Alpha' }]))));
});
afterEach(() => message.destroy());

describe('FeishuBindingPanel', () => {
  it('creates a shared group binding once and closes the form without a confirmation step', async () => {
    const user = userEvent.setup(); let payload: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([]))),
      http.post('/api/integrations/feishu/bindings', async ({ request }) => {
        payload = await request.json() as Record<string, unknown>;
        return HttpResponse.json(ok({
          ...binding, id: 2, bindingMode: 'SHARED', groupId: 'oc_group',
        }));
      }),
    );
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'New Feishu binding' }));
    expect(await screen.findByText('Get the group ID first')).toBeInTheDocument();
    expect(screen.getByText('The group ID is the chat_id (starting with oc_). Configure event subscriptions and the required permissions in Feishu first.')).toBeInTheDocument();
    await user.type(await screen.findByLabelText('Group ID'), 'oc_group');
    await user.click(screen.getByLabelText('Linked Agent'));
    await user.click(await screen.findByText('Alpha'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    // One save closes the drawer; no second save and no group confirmation step.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New Feishu binding' })).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog', { name: /awaiting group confirmation/ })).not.toBeInTheDocument();
    expect(payload).toMatchObject({ bindingMode: 'SHARED', groupId: 'oc_group', agentId: 7, status: 'ENABLED' });
    expect(payload).not.toHaveProperty('appSecret');
  });

  it('shows shared rows without any confirmation column while legacy rows keep unavailable group fields', async () => {
    const shared: FeishuBinding = {
      ...binding, id: 3, bindingMode: 'SHARED', groupId: 'oc_shared',
    };
    server.use(http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([shared, binding]))));
    renderPanel();

    expect(await screen.findByText('oc_shared')).toBeInTheDocument();
    expect(screen.getByText('Shared group chat')).toBeInTheDocument();
    expect(screen.getByText('Legacy standalone bot')).toBeInTheDocument();
    expect(screen.queryByText(/Confirmed:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Group confirmation')).not.toBeInTheDocument();
    // The legacy row is located by its application identity, never a fabricated group ID.
    expect(screen.getByText('cli_test')).toBeInTheDocument();
  });

  it('opens the existing same-group binding after an uncertain create instead of creating again', async () => {
    const user = userEvent.setup();
    let posts = 0;
    const existing: FeishuBinding = {
      ...binding, id: 10, bindingMode: 'SHARED', groupId: 'oc_group',
    };
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([existing]))),
      http.post('/api/integrations/feishu/bindings', () => {
        posts += 1;
        return HttpResponse.json({ success: false, code: '10000', message: 'network lost' });
      }),
    );
    renderPanel();
    await screen.findByText('oc_group');
    await user.click(screen.getByRole('button', { name: 'New Feishu binding' }));
    await user.type(await screen.findByLabelText('Group ID'), 'oc_group');
    await user.click(screen.getByLabelText('Linked Agent'));
    await user.click(await screen.findByText('Alpha', { selector: '.ant-select-item-option-content' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const detail = within(await screen.findByRole('dialog', { name: 'Binding details' }));
    expect(detail.getByText('oc_group')).toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it('editing preserves blank secrets and sends the version', async () => {
    const user = userEvent.setup(); let payload: Record<string, unknown> | undefined;
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([binding]))),
      http.put('/api/integrations/feishu/bindings/1', async ({ request }) => {
        payload = await request.json() as Record<string, unknown>; return HttpResponse.json(ok({ ...binding, version: 1 }));
      }),
    );
    renderPanel(); await user.click(await screen.findByRole('button', { name: /Edit/ }));
    expect(screen.getByLabelText('App ID')).toBeDisabled();
    expect(screen.getByLabelText('App Secret')).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(payload).toMatchObject({ version: 0, appId: 'cli_test', agentId: 7 }));
    expect(payload?.appSecret).toBeUndefined(); expect(payload?.verificationToken).toBeUndefined();
  });

  it('denies creation for read-only members', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([]))));
    renderPanel(); await userEvent.click(await screen.findByRole('button', { name: 'New Feishu binding' }));
    expect(await screen.findByText('Current access: Read-only access. New Feishu binding requires Administrator access.')).toBeInTheDocument();
    expect(screen.queryByLabelText('App ID')).not.toBeInTheDocument();
  });

  it('deletes a binding from the action column only after the confirmation is accepted', async () => {
    const user = userEvent.setup();
    const removed = vi.fn();
    let gone = false;
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok(gone ? [] : [binding]))),
      http.delete('/api/integrations/feishu/bindings/1', () => { removed(); gone = true; return HttpResponse.json(ok(null)); }),
    );
    renderPanel();
    await screen.findByText('cli_test');

    const row = screen.getByText('cli_test').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /Delete/ }));
    const popup = within(await screen.findByRole('tooltip'));
    expect(popup.getByText('Delete this binding?')).toBeInTheDocument();
    expect(popup.getByText('Deleting this binding stops its group-chat service immediately and cannot be undone.')).toBeInTheDocument();
    await user.click(popup.getByRole('button', { name: 'Delete binding' }));
    await waitFor(() => expect(removed).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByText('cli_test')).not.toBeInTheDocument());
  });

  it('keeps the row when the action-column deletion is cancelled', async () => {
    const user = userEvent.setup();
    const removed = vi.fn();
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([binding]))),
      http.delete('/api/integrations/feishu/bindings/1', () => { removed(); return HttpResponse.json(ok(null)); }),
    );
    renderPanel();
    await screen.findByText('cli_test');

    const row = screen.getByText('cli_test').closest('tr') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: /Delete/ }));
    const popup = within(await screen.findByRole('tooltip'));
    await user.click(popup.getByRole('button', { name: /Cancel/ }));

    expect(removed).not.toHaveBeenCalled();
    expect(screen.getByText('cli_test')).toBeInTheDocument();
  });

  it('still deletes from the details after a second confirmation', async () => {
    const removed = vi.fn();
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([binding]))),
      http.delete('/api/integrations/feishu/bindings/1', () => { removed(); return HttpResponse.json(ok(null)); }),
    );
    renderPanel();
    await screen.findByText('cli_test');
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    const detail = within(await screen.findByRole('dialog', { name: 'Binding details' }));
    await userEvent.click(detail.getByRole('button', { name: 'Delete binding' }));
    const confirm = await screen.findByRole('tooltip');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete binding' }));
    await waitFor(() => expect(removed).toHaveBeenCalledOnce());
  });

  it('blocks row deletion for read-only members before any request', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    const removed = vi.fn();
    server.use(
      http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(ok([binding]))),
      http.delete('/api/integrations/feishu/bindings/1', () => { removed(); return HttpResponse.json(ok(null)); }),
    );
    renderPanel();
    await screen.findByText('cli_test');

    const row = screen.getByText('cli_test').closest('tr') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: /Delete/ }));
    const popup = within(await screen.findByRole('tooltip'));
    await userEvent.click(popup.getByRole('button', { name: 'Delete binding' }));

    expect(await screen.findByText('Current access: Read-only access. Delete binding requires Administrator access.')).toBeInTheDocument();
    expect(removed).not.toHaveBeenCalled();
  });
});
