import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import { ApiError } from '@/shared/types/common';
import { UserDetailDrawer, type UserDetailInitialAction } from './UserDetailDrawer';
import * as userAdminApi from './userAdminApi';
import type {
  UserAdminImIdentity,
  UserAdminStatus,
  UserAdminUser,
  UserAdminWorkspace,
  WorkspaceAccessLevel,
} from './userAdminApi';

const successMock = vi.hoisted(() => vi.fn());
const errorMock = vi.hoisted(() => vi.fn());

vi.mock('antd', async () => {
  const actual = await vi.importActual<typeof import('antd')>('antd');
  return {
    ...actual,
    message: {
      ...actual.message,
      success: successMock,
      error: errorMock,
    },
  };
});

function profile(overrides: Partial<UserAdminUser> = {}): UserAdminUser {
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

function workspace(overrides: Partial<UserAdminWorkspace> = {}): UserAdminWorkspace {
  return {
    workspaceId: 1,
    name: 'Alpha',
    accessLevel: 'READ_ONLY',
    isOwner: false,
    joinedAt: null,
    ...overrides,
  };
}

const OWNER_WORKSPACE = workspace({ name: 'Alpha', isOwner: true });
const MEMBER_WORKSPACE = workspace({ workspaceId: 2, name: 'Beta', accessLevel: 'READ_WRITE' });

const READY_IDENTITY: UserAdminImIdentity = {
  provider: 'dingtalk',
  externalUserId: 'staff-1',
  configured: true,
  platformReady: true,
  testAvailable: true,
};

function renderDrawer(initialAction?: UserDetailInitialAction) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <UserDetailDrawer userId={8} open initialAction={initialAction} onClose={onClose} onChanged={onChanged} />
    </QueryClientProvider>,
  );
  return { queryClient, onClose, onChanged, ...view };
}

async function drawerBody(): Promise<HTMLElement> {
  return waitFor(() => {
    const body = document.querySelector('.ant-drawer-body');
    expect(body).not.toBeNull();
    return body as HTMLElement;
  });
}

describe('UserDetailDrawer', () => {
  beforeEach(async () => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    successMock.mockClear();
    errorMock.mockClear();
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().clear();
    useAuthStore.getState().setTokens('test-access', 'test-refresh');
  });
  afterEach(async () => {
    await i18n.changeLanguage('zh-CN');
  });

  it('updates the workspace creation permission from the detail switch', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile({
      canCreateWorkspace: false,
      workspaceCreationEditable: true,
      workspaceCreationGlobalDefaultAllowed: false,
    }));
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const update = vi.spyOn(userAdminApi, 'updateUserWorkspaceCreationPermission')
      .mockResolvedValue(profile({ canCreateWorkspace: true, workspaceCreationEditable: true }));
    renderDrawer();

    const body = await drawerBody();
    const toggle = await within(body).findByRole('switch', { name: 'Allow workspace creation' });
    await userEvent.click(toggle);

    await waitFor(() => expect(update).toHaveBeenCalledWith(8, true));
    await waitFor(() => expect(successMock).toHaveBeenCalledWith('Workspace creation permission updated'));
  });

  it.each([
    [{ isAdmin: true, workspaceCreationAdminLocked: true }, 'Platform administrators can always create workspaces; no individual setting is needed.'],
    [{ workspaceCreationGlobalDefaultAllowed: true }, '“Allow workspace creation by default” is on. Turn it off in Platform settings → Feature switches before granting individual access.'],
  ] as const)('explains the locked permission on focus (%j)', async (policy, hint) => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile({
      ...policy,
      canCreateWorkspace: true,
      workspaceCreationEditable: false,
    }));
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    renderDrawer();

    const body = await drawerBody();
    const toggle = await within(body).findByRole('switch', { name: 'Allow workspace creation' });
    expect(toggle).toBeDisabled();
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    const trigger = toggle.parentElement!;
    act(() => trigger.focus());
    expect(trigger).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(hint);
    expect(within(body).getByText('Allow workspace creation')).toHaveStyle({ whiteSpace: 'nowrap' });
  });

  it('renders the profile, the workspace access and the IM binding of an editable user', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([OWNER_WORKSPACE, MEMBER_WORKSPACE]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([READY_IDENTITY]);
    renderDrawer();

    const body = await drawerBody();
    await within(body).findByText('Bob');
    expect(within(body).getByText('bob@example.com')).toBeInTheDocument();
    expect(within(body).getByText('13800000000')).toBeInTheDocument();
    expect(within(body).getByText('Normal')).toBeInTheDocument();
    expect(within(body).getByText('Regular user')).toBeInTheDocument();
    expect(within(body).queryByText('Deleted or deactivated users are read-only: they cannot be edited, deleted or have their password reset')).not.toBeInTheDocument();

    expect(within(body).getByRole('button', { name: 'Edit profile' })).toBeEnabled();
    expect(within(body).getByRole('button', { name: 'Reset password' })).toBeEnabled();
    expect(within(body).getByRole('button', { name: /Delete/ })).toBeEnabled();
    expect(within(body).queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument();

    const ownerRow = (await within(body).findByText('Alpha')).closest('tr')!;
    expect(within(ownerRow).getByText('Owner')).toBeInTheDocument();
    expect(within(ownerRow).getByRole('combobox', { name: 'Access level' })).toBeDisabled();
    expect(within(ownerRow).getByRole('button', { name: 'Remove' })).toBeDisabled();

    const memberRow = within(body).getByText('Beta').closest('tr')!;
    expect(within(memberRow).getByRole('combobox', { name: 'Access level' })).toBeEnabled();
    expect(within(memberRow).getByText('—')).toBeInTheDocument();

    expect(within(body).getByRole('textbox', { name: 'IM user ID (externalUserId)' })).toHaveValue('staff-1');
  });

  it('validates the profile form and saves the trimmed values', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const update = vi.spyOn(userAdminApi, 'updateUserAdminProfile').mockResolvedValue(profile({ nickname: 'Bob II' }));
    renderDrawer();

    const body = await drawerBody();
    await userEvent.click(await within(body).findByRole('button', { name: 'Edit profile' }));

    const dialog = await screen.findByRole('dialog', { name: 'Edit user profile' });
    const nicknameInput = within(dialog).getByLabelText('Nickname');
    expect(nicknameInput).toHaveValue('Bob');

    await userEvent.clear(nicknameInput);
    await userEvent.click(within(dialog).getByRole('button', { name: /Save/ }));
    expect(await within(dialog).findByText('Nickname is required')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await userEvent.type(nicknameInput, '  Bob II  ');
    await userEvent.click(within(dialog).getByRole('button', { name: /Save/ }));

    await waitFor(() => expect(update).toHaveBeenCalledWith(8, {
      nickname: 'Bob II',
      email: 'bob@example.com',
      phone: '13800000000',
    }));
    expect(successMock).toHaveBeenCalledWith('User profile updated');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit user profile' })).not.toBeInTheDocument());
  });

  it('blocks mismatching passwords and resets the password once they match', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const reset = vi.spyOn(userAdminApi, 'resetUserAdminPassword').mockResolvedValue();
    renderDrawer();

    const body = await drawerBody();
    await userEvent.click(await within(body).findByRole('button', { name: 'Reset password' }));

    const dialog = await screen.findByRole('dialog', { name: 'Reset user password' });
    await userEvent.type(within(dialog).getByLabelText('New password'), 'abcdef');
    await userEvent.type(within(dialog).getByLabelText('Confirm new password'), 'abcdeg');
    await userEvent.click(within(dialog).getByRole('button', { name: /Save/ }));

    expect(await within(dialog).findByText('The two passwords do not match')).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();

    await userEvent.clear(within(dialog).getByLabelText('Confirm new password'));
    await userEvent.type(within(dialog).getByLabelText('Confirm new password'), 'abcdef');
    await userEvent.click(within(dialog).getByRole('button', { name: /Save/ }));

    await waitFor(() => expect(reset).toHaveBeenCalledWith(8, {
      newPassword: 'abcdef',
      confirmPassword: 'abcdef',
    }));
    expect(successMock).toHaveBeenCalledWith('Password reset and the user has been notified');
  });

  it('gates the delete confirmation on the exact username and reports the deletion', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const remove = vi.spyOn(userAdminApi, 'deleteUserAdmin').mockResolvedValue();
    const { onChanged } = renderDrawer();

    const body = await drawerBody();
    await userEvent.click(await within(body).findByRole('button', { name: /Delete/ }));

    const dialog = await screen.findByRole('dialog', { name: 'Delete user' });
    expect(within(dialog).getByText('The user cannot sign in immediately after deletion, and all issued credentials become invalid.')).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: 'Confirm deletion' });
    expect(confirm).toBeDisabled();

    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Username' }), 'bob!');
    expect(confirm).toBeDisabled();
    await userEvent.clear(within(dialog).getByRole('textbox', { name: 'Username' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Username' }), 'bob');
    expect(confirm).toBeEnabled();

    await userEvent.click(confirm);
    await waitFor(() => expect(remove).toHaveBeenCalledWith(8, 'bob'));
    expect(successMock).toHaveBeenCalledWith('User deleted');
    expect(onChanged).toHaveBeenCalled();
  });

  it('auto-opens the restore dialog for a deleted user and keeps the reason inline on rejection', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile({
      id: 9,
      username: '#deleted-9',
      nickname: 'Carol',
      status: 'DELETED',
      editable: false,
      restorable: true,
      deletedAt: '2026-10-01T09:00:00',
      deletedByName: 'alice',
    }));
    const workspaces = vi.spyOn(userAdminApi, 'listUserAdminWorkspaces');
    const identities = vi.spyOn(userAdminApi, 'listUserAdminImIdentities');
    vi.spyOn(userAdminApi, 'restoreUserAdmin')
      .mockRejectedValueOnce(new ApiError('36005', 'This user is not deleted', 'trace-1'))
      .mockResolvedValueOnce();
    const { onChanged } = renderDrawer('restore');

    const dialog = await screen.findByRole('dialog', { name: 'Restore user' });
    expect(within(dialog).getByText('Restore user #deleted-9?')).toBeInTheDocument();
    expect(within(dialog).getByText('Profile and password are kept after restore, but workspace access and the IM user ID must be reconfigured.')).toBeInTheDocument();

    const body = await drawerBody();
    await within(body).findByText('Deleted or deactivated users are read-only: they cannot be edited, deleted or have their password reset');
    expect(within(body).getByRole('button', { name: 'Edit profile' })).toBeDisabled();
    expect(within(body).getByRole('button', { name: 'Reset password' })).toBeDisabled();
    expect(within(body).getByRole('button', { name: /Delete/ })).toBeDisabled();
    expect(within(body).getByRole('button', { name: /Restore/ })).toBeEnabled();
    expect(within(body).getByText('This user is deleted; configure workspace access after restore')).toBeInTheDocument();
    expect(within(body).getByText('This user was deleted; reconfigure the IM user ID after restoring the account')).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm restore' }));
    expect(await within(dialog).findByText('This user is not deleted')).toBeInTheDocument();
    // The rejection stays in the dialog (spec 4.7), so no toast is fired.
    expect(errorMock).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm restore' }));
    await waitFor(() => expect(successMock).toHaveBeenCalledWith('User restored and can sign in with the previous password'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Restore user' })).not.toBeInTheDocument());
    expect(onChanged).toHaveBeenCalled();

    // A deleted account has no readable membership, so neither related list may be fetched.
    expect(workspaces).not.toHaveBeenCalled();
    expect(identities).not.toHaveBeenCalled();
  });

  it('closes from the header and forgets transient dialog state when reopened', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const onClose = vi.fn();
    const drawer = (open: boolean) => (
      <QueryClientProvider client={queryClient}>
        <UserDetailDrawer userId={8} open={open} onClose={onClose} onChanged={vi.fn()} />
      </QueryClientProvider>
    );
    const { rerender } = render(drawer(true));

    const body = await drawerBody();
    await userEvent.click(await within(body).findByRole('button', { name: /Delete/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete user' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Username' }), 'bob');

    // The drawer header X and the delete modal's built-in X are both named "Close" now;
    // this test closes from the drawer header specifically.
    const drawerHeader = document.querySelector('.ant-drawer-header') as HTMLElement;
    await userEvent.click(within(drawerHeader).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();

    rerender(drawer(false));
    rerender(drawer(true));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete user' })).not.toBeInTheDocument());

    await userEvent.click(within(await drawerBody()).getByRole('button', { name: /Delete/ }));
    expect(await screen.findByRole('dialog', { name: 'Delete user' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Username' })).toHaveValue('');
  });

  it('changes a member access level and removes the membership through the confirmation', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([OWNER_WORKSPACE, MEMBER_WORKSPACE]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const updated = [OWNER_WORKSPACE, { ...MEMBER_WORKSPACE, accessLevel: 'ADMIN' as WorkspaceAccessLevel }];
    const level = vi.spyOn(userAdminApi, 'updateUserAdminWorkspaceLevel').mockResolvedValue(updated);
    const removed = [OWNER_WORKSPACE];
    const remove = vi.spyOn(userAdminApi, 'removeUserAdminWorkspace').mockResolvedValue(removed);
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    const { queryClient } = renderDrawer();

    const body = await drawerBody();
    const memberRow = (await within(body).findByText('Beta')).closest('tr')!;
    await userEvent.click(within(memberRow).getByRole('combobox', { name: 'Access level' }));
    await userEvent.click(await screen.findByText('Admin', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(level).toHaveBeenCalledWith(8, 2, 'ADMIN'));
    await waitFor(() => expect(queryClient.getQueryData(userAdminApi.userAdminWorkspacesQueryKey(8))).toEqual(updated));
    expect(successMock).toHaveBeenCalledWith('Access level updated');

    const refreshedRow = (await within(await drawerBody()).findByText('Beta')).closest('tr')!;
    await userEvent.click(within(refreshedRow).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText("Remove this user's access to the workspace?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith(8, 2));
    expect(successMock).toHaveBeenCalledWith('Workspace access removed');
    await waitFor(() => expect(queryClient.getQueryData(userAdminApi.userAdminWorkspacesQueryKey(8))).toEqual(removed));
  });

  it('denies the workspace removal confirmation for members without admin access', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([OWNER_WORKSPACE, MEMBER_WORKSPACE]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    const remove = vi.spyOn(userAdminApi, 'removeUserAdminWorkspace').mockResolvedValue([OWNER_WORKSPACE]);
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    renderDrawer();

    const body = await drawerBody();
    const memberRow = (await within(body).findByText('Beta')).closest('tr')!;
    await userEvent.click(within(memberRow).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText("Remove this user's access to the workspace?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));

    await waitFor(() => expect(errorMock).toHaveBeenCalledWith('Current access: Read-only access. Remove the user\'s workspace access requires Administrator access.'));
    expect(remove).not.toHaveBeenCalled();
  });

  it('adds a workspace from the candidate list, skipping existing memberships', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([OWNER_WORKSPACE, MEMBER_WORKSPACE]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    server.use(http.get('/api/workspaces/all', () => HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      traceId: null,
      data: {
        list: [
          { id: 2, name: 'Beta', description: '', membershipStatus: 'NOT_MEMBER', accessLevel: null },
          { id: 11, name: 'Gamma', description: '', membershipStatus: 'NOT_MEMBER', accessLevel: null },
        ],
        total: 2,
        pageNum: 1,
        pageSize: 8,
      },
    })));
    const added = [OWNER_WORKSPACE, MEMBER_WORKSPACE, workspace({ workspaceId: 11, name: 'Gamma' })];
    const add = vi.spyOn(userAdminApi, 'addUserAdminWorkspace').mockResolvedValue(added);
    const { queryClient } = renderDrawer();

    const body = await drawerBody();
    await userEvent.click(await within(body).findByRole('combobox', { name: 'Select workspace' }));

    expect(await screen.findByText('Gamma', { selector: '.ant-select-item-option-content' })).toBeInTheDocument();
    expect(screen.queryByText('Beta', { selector: '.ant-select-item-option-content' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('Gamma', { selector: '.ant-select-item-option-content' }));
    const addButton = within(await drawerBody()).getByRole('button', { name: /Add/ });
    await waitFor(() => expect(addButton).toBeEnabled());
    await userEvent.click(addButton);

    await waitFor(() => expect(add).toHaveBeenCalledWith(8, 11, 'READ_ONLY'));
    expect(successMock).toHaveBeenCalledWith('Workspace access added');
    await waitFor(() => expect(queryClient.getQueryData(userAdminApi.userAdminWorkspacesQueryKey(8))).toEqual(added));
  });

  it('falls back to raw tags for unknown status and level values and hides unbound IM actions', async () => {
    vi.spyOn(userAdminApi, 'getUserAdminDetail').mockResolvedValue(profile({
      nickname: null,
      email: null,
      phone: null,
      status: 'SUSPENDED' as unknown as UserAdminStatus,
    }));
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([
      workspace({ workspaceId: 3, name: 'Legacy', accessLevel: 'OWNER_LIKE' as unknown as WorkspaceAccessLevel }),
    ]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    renderDrawer();

    const body = await drawerBody();
    const legacyRow = (await within(body).findByText('Legacy')).closest('tr')!;
    expect(within(body).getByText('SUSPENDED')).toBeInTheDocument();
    expect(within(legacyRow).getByText('OWNER_LIKE')).toBeInTheDocument();
    expect(within(legacyRow).getByText('—')).toBeInTheDocument();

    expect(within(body).getByText('Save a user ID before sending a test')).toBeInTheDocument();
    expect(within(body).getByRole('button', { name: /Save/ })).toBeDisabled();
    expect(within(body).getByRole('button', { name: 'Send test' })).toBeDisabled();
  });

  it('offers a retry when the profile fails to load', async () => {
    const detail = vi.spyOn(userAdminApi, 'getUserAdminDetail')
      .mockRejectedValueOnce(new ApiError('10500', 'Query timeout', 'trace-1'))
      .mockResolvedValueOnce(profile());
    vi.spyOn(userAdminApi, 'listUserAdminWorkspaces').mockResolvedValue([]);
    vi.spyOn(userAdminApi, 'listUserAdminImIdentities').mockResolvedValue([]);
    renderDrawer();

    const body = await drawerBody();
    expect(await within(body).findByText('Failed to load users')).toBeInTheDocument();
    expect(within(body).getByText('Query timeout')).toBeInTheDocument();

    await userEvent.click(within(body).getByRole('button', { name: /Retry/ }));

    expect(await within(await drawerBody()).findByText('Bob')).toBeInTheDocument();
    expect(detail).toHaveBeenCalledTimes(2);
  });
});
