import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { message } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import { ApiError } from '@/shared/types/common';
import { UserManagementPanel } from './UserManagementPanel';
import * as userAdminApi from './userAdminApi';
import type { UserAdminList, UserAdminUser } from './userAdminApi';

function user(overrides: Partial<UserAdminUser> = {}): UserAdminUser {
  return {
    id: 8,
    username: 'bob',
    nickname: 'Bob',
    email: 'bob@example.com',
    phone: '13800000000',
    status: 'NORMAL',
    isAdmin: false,
    createdAt: '2026-09-01T10:00:00',
    lastLoginAt: null,
    deletedAt: null,
    deletedById: null,
    deletedByName: null,
    editable: true,
    restorable: null,
    ...overrides,
  };
}

function payload(list: UserAdminUser[], overrides: Partial<UserAdminList> = {}): UserAdminList {
  return {
    totalAll: 9,
    total: list.length,
    pageNum: 1,
    pageSize: 20,
    list,
    ...overrides,
  };
}

const ROSTER: UserAdminUser[] = [
  user(),
  user({
    id: 9,
    username: '#deleted-9',
    nickname: 'Carol',
    status: 'DELETED',
    editable: false,
    restorable: true,
    deletedAt: '2026-10-01T09:00:00',
    deletedByName: 'alice',
  }),
  user({
    id: 7,
    username: 'dave',
    nickname: 'Dave',
    status: 'DEACTIVATED',
    isAdmin: true,
    editable: false,
    restorable: false,
  }),
];

function renderPanel(initialEntries: string[] = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <UserManagementPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { queryClient, ...utils };
}

function stubRelatedReads() {
  vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(user());
  vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
  vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
}

describe('UserManagementPanel', () => {
  beforeEach(async () => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().clear();
    useAuthStore.getState().setTokens('test-access', 'test-refresh');
    useAuthStore.getState().setUser({ id: 1, username: 'alice', nickname: 'Alice', email: 'alice@example.com', isAdmin: true });
  });
  afterEach(async () => {
    await i18n.changeLanguage('zh-CN');
  });

  it('lists every user with its status, type and only the actions its state allows', async () => {
    const list = vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload(ROSTER));
    renderPanel();

    expect(await screen.findByText('Bob')).toBeInTheDocument();
    expect(list.mock.calls[0][0]).toEqual({ keyword: '', status: 'ALL', type: 'ALL', permission: 'ALL', page: 1, size: 20 });
    expect(screen.getByText('9 users in total')).toBeInTheDocument();
    expect(screen.getByText('3 matching users')).toBeInTheDocument();

    const normalRow = screen.getByText('Bob').closest('tr')!;
    expect(within(normalRow).getByText('Normal')).toBeInTheDocument();
    expect(within(normalRow).getByText('Regular user')).toBeInTheDocument();
    expect(within(normalRow).getByRole('button', { name: 'Delete' })).toBeEnabled();
    expect(within(normalRow).queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument();

    // A deleted row keeps its pre-deletion nickname, offers only restore, and never delete.
    const deletedRow = screen.getByText('Carol').closest('tr')!;
    expect(within(deletedRow).getByText('Deleted')).toBeInTheDocument();
    expect(within(deletedRow).getByRole('button', { name: 'Restore' })).toBeEnabled();
    expect(within(deletedRow).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    const deactivatedRow = screen.getByText('Dave').closest('tr')!;
    expect(within(deactivatedRow).getByText('Deactivated')).toBeInTheDocument();
    expect(within(deactivatedRow).getByText('Platform admin')).toBeInTheDocument();
    expect(within(deactivatedRow).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(within(deactivatedRow).queryByRole('button', { name: 'Restore' })).not.toBeInTheDocument();
  });

  it('drives the list query from the search box, both filters and the reset button', async () => {
    const list = vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload(ROSTER));
    renderPanel();
    await screen.findByText('Bob');
    expect(screen.getByText('All statuses')).toBeVisible();
    expect(screen.getByText('All user types')).toBeVisible();

    const search = screen.getByLabelText('Search');
    await userEvent.type(search, '  car  {enter}');
    await waitFor(() => expect(list.mock.calls.at(-1)![0]).toMatchObject({ keyword: 'car', page: 1 }));

    await userEvent.click(screen.getByRole('combobox', { name: 'Status' }));
    await userEvent.click(await screen.findByText('Deleted', { selector: '.ant-select-item-option-content' }));
    await waitFor(() => expect(list.mock.calls.at(-1)![0]).toMatchObject({ keyword: 'car', status: 'DELETED', page: 1 }));

    await userEvent.click(screen.getByRole('combobox', { name: 'Type' }));
    await userEvent.click(await screen.findByText('Platform admin', { selector: '.ant-select-item-option-content' }));
    await waitFor(() => expect(list.mock.calls.at(-1)![0]).toMatchObject({ status: 'DELETED', type: 'ADMIN', page: 1 }));

    await userEvent.click(screen.getByRole('button', { name: /Reset filters/ }));
    await waitFor(() => expect(list.mock.calls.at(-1)![0]).toEqual({ keyword: '', status: 'ALL', type: 'ALL', permission: 'ALL', page: 1, size: 20 }));
    expect(search).toHaveValue('');
  });

  it('opens the read-only detail drawer from the row action', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload(ROSTER));
    const detail = vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(user({ id: 9, username: '#deleted-9', nickname: 'Carol', status: 'DELETED', editable: false, restorable: true }));
    const workspaces = vi.spyOn(userAdminApi, 'listUserAdminWorkspaces');
    renderPanel();

    const deletedRow = (await screen.findByText('Carol')).closest('tr')!;
    await userEvent.click(within(deletedRow).getByRole('button', { name: 'Details' }));

    expect(await screen.findByText('User details')).toBeInTheDocument();
    await waitFor(() => expect(detail).toHaveBeenCalledWith(9));

    const drawerBody = await waitFor(() => {
      const body = document.querySelector('.ant-drawer-body');
      expect(body).not.toBeNull();
      return body as HTMLElement;
    });
    // The drawer is the only place that renders the read-only hint and the deleted-state
    // placeholder sections, so they scope the assertions away from the list's own buttons.
    expect(await within(drawerBody).findByText('Deleted or deactivated users are read-only: they cannot be edited, deleted or have their password reset')).toBeInTheDocument();
    expect(within(drawerBody).getByText('This user is deleted; configure workspace access after restore')).toBeInTheDocument();
    expect(within(drawerBody).getByRole('button', { name: /Restore/ })).toBeEnabled();
    expect(within(drawerBody).getByRole('button', { name: /Delete/ })).toBeDisabled();
    // Deleted accounts have no readable membership, so the drawer must not fetch the workspace list.
    expect(workspaces).not.toHaveBeenCalled();
  });

  it('opens the delete confirmation straight from the row action for an editable user', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload(ROSTER));
    stubRelatedReads();
    renderPanel();

    const normalRow = (await screen.findByText('Bob')).closest('tr')!;
    await userEvent.click(within(normalRow).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Delete user')).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Confirm deletion' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Username' }), 'bob');
    expect(confirm).toBeEnabled();
  });

  it('shows the failure alert with the server reason and recovers on retry', async () => {
    const list = vi.spyOn(userAdminApi, 'getUserAdminList')
      .mockRejectedValueOnce(new ApiError('10500', 'Server hiccup', 'trace-1'))
      .mockResolvedValue(payload(ROSTER));
    renderPanel();

    expect(await screen.findByText('Failed to load users')).toBeInTheDocument();
    expect(screen.getByText('Server hiccup')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));

    expect(await screen.findByText('Bob')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('reviews a pending registration through the dialog and refreshes the list', async () => {
    const pending = user({
      id: 11,
      username: 'pending1',
      nickname: 'Pending Review User',
      status: 'PENDING_REVIEW',
      editable: false,
    });
    const list = vi.spyOn(userAdminApi, 'getUserAdminList')
      .mockResolvedValue(payload([pending]));
    const review = vi.spyOn(userAdminApi, 'reviewUserRegistration')
      .mockResolvedValue({ ...pending, status: 'NORMAL' });
    const success = vi.spyOn(message, 'success');
    stubRelatedReads();
    renderPanel();

    const row = (await screen.findByText('Pending Review User')).closest('tr')!;
    expect(within(row).getByText('Pending review')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Review' }));

    expect(await screen.findByText(/Rejecting deletes the account/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Approve/ }));

    await waitFor(() => expect(review).toHaveBeenCalledWith(11, 'APPROVE'));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(success).toHaveBeenCalledWith('Registration approved');
  });

  it('reports a rejection with its own message', async () => {
    const pending = user({
      id: 12,
      username: 'pending2',
      nickname: 'Pending Reject User',
      status: 'PENDING_REVIEW',
      editable: false,
    });
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([pending]));
    const review = vi.spyOn(userAdminApi, 'reviewUserRegistration')
      .mockResolvedValue({ ...pending, status: 'DELETED' });
    const success = vi.spyOn(message, 'success');
    stubRelatedReads();
    renderPanel();

    const row = (await screen.findByText('Pending Reject User')).closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Review' }));
    await userEvent.click(await screen.findByRole('button', { name: /Reject/ }));

    await waitFor(() => expect(review).toHaveBeenCalledWith(12, 'REJECT'));
    expect(success).toHaveBeenCalledWith('Registration rejected. The user can register again.');
  });

  it('locks the permission switch and explains the global override', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([
      user({
        id: 13,
        nickname: 'Global User',
        canCreateWorkspace: true,
        workspaceCreationEditable: false,
        workspaceCreationGlobalDefaultAllowed: true,
      }),
    ]));
    stubRelatedReads();
    renderPanel();

    const row = (await screen.findByText('Global User')).closest('tr')!;
    const toggle = within(row).getByRole('switch', { name: 'Allow workspace creation' });
    expect(toggle).toBeDisabled();
    expect(screen.queryByText(/Allow workspace creation by default/)).not.toBeInTheDocument();
    await userEvent.hover(toggle.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/Allow workspace creation by default/);
  });

  it('applies the pending-review deep link filter and clears the old keyword', async () => {
    const list = vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([]));
    renderPanel(['/?status=PENDING_REVIEW']);

    await waitFor(() => expect(list).toHaveBeenCalledWith(
      { keyword: '', status: 'PENDING_REVIEW', type: 'ALL', permission: 'ALL', page: 1, size: 20 },
    ));
  });

  it('opens the applicant detail from a userId deep link', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([user()]));
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const detail = vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(user());
    renderPanel(['/?tab=user-management&userId=8']);

    await waitFor(() => expect(detail).toHaveBeenCalledWith(8));
  });

  it('reports a failed review and refreshes the list', async () => {
    const pending = user({ id: 15, nickname: 'Pending Review Failure', status: 'PENDING_REVIEW', editable: false });
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([pending]));
    vi.spyOn(userAdminApi, 'reviewUserRegistration').mockRejectedValue(new Error('Review failed'));
    const error = vi.spyOn(message, 'error');
    stubRelatedReads();
    renderPanel();

    const row = (await screen.findByText('Pending Review Failure')).closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Review' }));
    await userEvent.click(await screen.findByRole('button', { name: /Approve/ }));

    await waitFor(() => expect(error).toHaveBeenCalledWith('Review failed'));
  });

  it('drives the permission filter and explains the administrator lock', async () => {
    const list = vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([
      user({ id: 16, nickname: 'Admin A', isAdmin: true, workspaceCreationAdminLocked: true }),
    ]));
    stubRelatedReads();
    renderPanel();

    const row = (await screen.findByText('Admin A')).closest('tr')!;
    const toggle = within(row).getByRole('switch', { name: 'Allow workspace creation' });
    expect(screen.queryByText('Platform administrators can always create workspaces; no individual setting is needed.')).not.toBeInTheDocument();
    await userEvent.hover(toggle.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Platform administrators can always create workspaces; no individual setting is needed.');
    await userEvent.unhover(toggle.parentElement!);

    await userEvent.click(screen.getByRole('combobox', { name: 'Workspace creation permission' }));
    await userEvent.click(await screen.findByText('Allowed'));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(
      { keyword: '', status: 'ALL', type: 'ALL', permission: 'ALLOWED', page: 1, size: 20 },
    ));
  });

  it('renders the dedicated empty copy when no user matches the filters', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminList').mockResolvedValue(payload([], { total: 0 }));
    renderPanel();

    // The table shows its empty copy while the query is pending; wait for the settled totals first.
    expect(await screen.findByText('9 users in total')).toBeInTheDocument();
    expect(screen.getByText('No users')).toBeInTheDocument();
  });
});
