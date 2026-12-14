import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/test/mocks/server';
import { mockRoles } from '@/test/mocks/workspaceRoles';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import { WorkspaceRolesPanel } from './WorkspaceRolesPanel';

const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', data });
beforeEach(() => {
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'O', description: '' }, 'ADMIN');
  server.use(http.get('/api/workspaces/current/roles', () => ok(mockRoles)));
});
function mount(isAdmin = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><WorkspaceRolesPanel isAdmin={isAdmin} /></QueryClientProvider>);
}

describe('WorkspaceRolesPanel', () => {
  it('shows the role source, permission model and member count in the table', async () => {
    mount();
    const row = (await screen.findByText('Delivery Collaboration')).closest('tr')!;
    expect(within(row).getByText('Custom role')).toBeInTheDocument();
    expect(within(row).getByText('Custom')).toBeInTheDocument();
    expect(within(row).getByText('SDLC workflows')).toBeInTheDocument();
    const collaborator = screen.getByText('Collaborator').closest('tr')!;
    expect(within(collaborator).getByText('Built-in role')).toBeInTheDocument();
    expect(within(collaborator).getByText('Full read/write')).toBeInTheDocument();
    expect(screen.getByText(/4 roles/)).toBeInTheDocument();
  });

  it('creates a custom role by turning one feature read-only', async () => {
    const user = userEvent.setup();
    const saved = vi.fn();
    server.use(http.post('/api/workspaces/current/roles', async ({ request }) => { saved(await request.json()); return ok(mockRoles[3]); }));
    mount();
    await screen.findByText('Delivery Collaboration');
    await user.click(screen.getByRole('button', { name: 'Create role' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByRole('textbox', { name: 'Role name' }), '<QA> Acceptance');
    expect(dialog.getByText('Full read/write')).toBeInTheDocument();
    await user.click(dialog.getByRole('tab', { name: /^Workflow and workspace configuration/ }));
    await user.click(within(dialog.getByRole('radiogroup', { name: 'SDLC workflows permission' })).getByText('Read only', { selector: '.ant-segmented-item-label' }));
    expect(dialog.getByText('1 read-only · 28 read/write')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ name: '<QA> Acceptance', readOnlyDomains: ['SDLC'] }));
  });

  it('preserves draft and version across language switches and submits selected permissions', async () => {
    const user = userEvent.setup();
    const saved = vi.fn();
    server.use(http.put('/api/workspaces/current/roles/14', async ({ request }) => { saved(await request.json()); return ok(mockRoles[3]); }));
    mount();
    const row = (await screen.findByText('Delivery Collaboration')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Edit permissions' }));
    await act(async () => { await i18n.changeLanguage('en-US'); });
    try {
      const dialog = within(screen.getByRole('dialog'));
      expect(dialog.getByRole('textbox', { name: 'Role name' })).toHaveValue('Delivery Collaboration');
      expect(dialog.getByRole('tab', { name: /^Workflow and workspace configuration/ })).toHaveTextContent('1 read only');
      await user.click(dialog.getByRole('tab', { name: /^Workflow and workspace configuration/ }));
      await user.click(within(dialog.getByRole('radiogroup', { name: 'SDLC workflows permission' })).getByText('Read/write', { selector: '.ant-segmented-item-label' }));
      await user.click(dialog.getByRole('button', { name: 'Save role' }));
      await waitFor(() => expect(saved).toHaveBeenCalledWith({ name: 'Delivery Collaboration', readOnlyDomains: [], version: 2 }));
    } finally { await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
  });

  it('edits collaborator permissions without submitting its fixed localized name', async () => {
    const user = userEvent.setup();
    const saved = vi.fn();
    server.use(http.put('/api/workspaces/current/roles/12', async ({ request }) => {
      saved(await request.json());
      return ok({ ...mockRoles[1], readOnlyDomains: ['SDLC'], version: 1 });
    }));
    mount();
    const row = (await screen.findByText('Collaborator')).closest('tr')!;
    expect(within(row).queryByRole('button', { name: 'Delete role' })).not.toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Edit permissions' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('textbox', { name: 'Role name' })).toBeDisabled();
    await user.click(dialog.getByRole('tab', { name: /^Workflow and workspace configuration/ }));
    await user.click(within(dialog.getByRole('radiogroup', { name: 'SDLC workflows permission' })).getByText('Read only', { selector: '.ant-segmented-item-label' }));
    await user.click(dialog.getByRole('button', { name: 'Save role' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith({ readOnlyDomains: ['SDLC'], version: 0 }));
  });

  it('renders the view-only role with a fixed banner and no save action', async () => {
    const user = userEvent.setup();
    mount();
    const row = (await screen.findByText('Viewer')).closest('tr')!;
    expect(within(row).getByRole('button', { name: 'View permissions' })).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'View permissions' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Built-in permissions cannot be changed. Create a custom role for a different permission set.')).toBeInTheDocument();
    expect(dialog.getByRole('textbox', { name: 'Role name' })).toBeDisabled();
    expect(dialog.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
    for (const control of within(dialog.getByRole('radiogroup', { name: 'Work items permission' })).getAllByRole('radio')) expect(control).toBeDisabled();
  });

  it('shows administrators as all-permission roles without a matrix', async () => {
    const user = userEvent.setup();
    mount();
    const row = (await screen.findByText('Administrator')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'View permissions' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('All permissions')).toBeInTheDocument();
    expect(dialog.queryByRole('tablist')).not.toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
  });

  it('keeps view access but disables all role edits for non-admins', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessLevel('READ_WRITE');
    mount(false);
    expect(await screen.findByRole('button', { name: 'Create role' })).toBeDisabled();
    const collaborator = (await screen.findByText('Collaborator')).closest('tr')!;
    await user.click(within(collaborator).getByRole('button', { name: 'View permissions' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('textbox', { name: 'Role name' })).toBeDisabled();
    expect(dialog.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
    for (const control of within(dialog.getByRole('radiogroup', { name: 'Work items permission' })).getAllByRole('radio')) expect(control).toBeDisabled();
    const custom = screen.getByText('Delivery Collaboration').closest('tr')!;
    expect(within(custom).getByRole('button', { name: 'Delete role' })).toBeDisabled();
  });

  it('deletes an unused role with its version after confirmation', async () => {
    const user = userEvent.setup();
    const deleted = vi.fn();
    server.use(http.delete('/api/workspaces/current/roles/14', ({ request }) => { deleted(new URL(request.url).searchParams.get('version')); return ok(null); }));
    mount();
    await screen.findByText('Delivery Collaboration');
    await user.click(screen.getByRole('button', { name: 'Delete role' }));
    expect(deleted).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(deleted).toHaveBeenCalledWith('2'));
  });

  it('blocks deleting a role that still has members', async () => {
    server.use(http.get('/api/workspaces/current/roles', () => ok([
      ...mockRoles.slice(0, 3),
      { ...mockRoles[3], memberCount: 3 },
    ])));
    mount();
    const row = (await screen.findByText('Delivery Collaboration')).closest('tr')!;
    expect(within(row).getByRole('button', { name: 'Delete role' })).toBeDisabled();
  });
});
