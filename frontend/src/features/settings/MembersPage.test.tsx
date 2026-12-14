import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockRoles } from '@/test/mocks/workspaceRoles';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { DEFAULT_MEMBERS_TAB, MembersPage, resolveMembersTab } from './MembersPage';

const mockMembers = [
  {
    userId: 1,
    username: 'admin',
    email: 'admin@co.com',
    nickname: 'Administrator',
    accessLevel: 'ADMIN',
    roleId: 13, roleCode: 'ADMIN', roleName: null, readOnlyDomains: [],
    identityTags: ['Requirement administrator'],
    joinedAt: '2026-07-01',
    owner: true,
  },
  {
    userId: 2,
    username: 'dev1',
    email: 'dev1@co.com',
    nickname: 'Developer',
    accessLevel: 'READ_WRITE',
    roleId: 12, roleCode: 'READ_WRITE', roleName: null, readOnlyDomains: [],
    identityTags: ['Clarifier', 'Development'],
    joinedAt: '2026-07-05',
    owner: false,
  },
];

let currentMembershipRequests = 0;

beforeEach(() => {
  currentMembershipRequests = 0;
  useAuthStore.getState().clear();
  useAuthStore.getState().setUser({
    id: 1,
    username: 'admin',
    email: 'admin@co.com',
    nickname: 'Administrator',
  });
  useAuthStore.getState().setCurrentWorkspace(
    { id: 7, name: 'Test workspace', description: '' },
    'ADMIN',
  );
  server.use(
    http.get('/api/workspaces/current/roles', () => HttpResponse.json({ success: true, code: '0', data: mockRoles })),
    http.get('/api/workspaces/current/members', () => HttpResponse.json({
      success: true, code: '0', message: '', data: mockMembers, traceId: null,
    })),
    http.get('/api/workspaces/current/membership', () => {
      currentMembershipRequests += 1;
      return HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        data: mockMembers[0],
        traceId: null,
      });
    }),
  );
});

function renderPage(initialEntry = '/settings/members') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <MembersPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** Router variant for cases that assert the query string a tab click writes back. */
function renderPageWithRouter(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createMemoryRouter(
    [{ path: '/settings/members', element: <MembersPage /> }],
    { initialEntries: [initialEntry] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

// The shared test server runs with onUnhandledRequest: 'error', so every case that
// mounts the approval pane has to stub its endpoint.
function stubAccessRequests(data: unknown[] = []) {
  server.use(
    http.get('/api/workspaces/current/access-requests', () => HttpResponse.json({
      success: true, code: '0', message: '', data, traceId: null,
    })),
  );
}

async function waitForAdminControls() {
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Transfer Owner' })).toBeEnabled();
  });
}

describe('MembersPage', () => {
  it('filters members by the assigned role', async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText('dev1@co.com')).toBeInTheDocument();

    await selectRole(user, 'Filter by role', 'Collaborator');

    expect(screen.getByText('dev1@co.com')).toBeInTheDocument();
    expect(screen.queryByText('admin@co.com')).not.toBeInTheDocument();

    await selectRole(user, 'Filter by role', 'Administrator');

    expect(screen.getByText('admin@co.com')).toBeInTheDocument();
    expect(screen.queryByText('dev1@co.com')).not.toBeInTheDocument();
  });

  it('renders a dash for members without identity tags or join date', async () => {
    server.use(
      http.get('/api/workspaces/current/members', () => HttpResponse.json({
        success: true, code: '0', message: '',
        data: [
          {
            userId: 3, username: 'newbie', email: '', nickname: '',
            accessLevel: 'READ_ONLY', identityTags: [], joinedAt: '', owner: false, roleId: 11, roleCode: 'READ_ONLY', roleName: null, readOnlyDomains: [],
          },
        ],
        traceId: null,
      })),
    );
    renderPage();

    const row = (await screen.findByText('newbie')).closest('tr');
    expect(within(row!).getAllByText('-').length).toBeGreaterThanOrEqual(2);
    expect(within(row!).getByText('Viewer')).toBeInTheDocument();
  });

  it('renders owner, role names, and raw identity tags', async () => {
    renderPage();

    await screen.findByText('admin@co.com');
    expect(screen.getByLabelText('Workspace Owner')).toBeInTheDocument();
    expect(screen.getByText('Collaborator')).toBeInTheDocument();
    expect(screen.getByText('Requirement administrator')).toBeInTheDocument();
    expect(screen.getByText('Clarifier')).toBeInTheDocument();
    expect(screen.queryByText('Assign role')).not.toBeInTheDocument();
  });

  it('synchronizes the refreshed current membership into the auth store', async () => {
    server.use(
      http.get('/api/workspaces/current/membership', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        data: { ...mockMembers[0], accessLevel: 'READ_ONLY' },
        traceId: null,
      })),
    );

    renderPage();

    await waitFor(() => {
      expect(useAuthStore.getState().accessLevel).toBe('READ_ONLY');
    });
  });

  it('assigns another member a role and updates identity tags', async () => {
    const user = userEvent.setup();
    const accessHandler = vi.fn();
    const tagsHandler = vi.fn();
    server.use(
      http.put('/api/workspaces/current/members/2/role', async ({ request }) => {
        accessHandler(await request.json());
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
      http.put('/api/workspaces/current/members/2/identity-tags', async ({ request }) => {
        tagsHandler(await request.json());
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPage();

    const devRow = (await screen.findByText('dev1@co.com')).closest('tr');
    expect(devRow).not.toBeNull();
    await waitForAdminControls();
    await user.click(within(devRow!).getByRole('button', { name: 'Edit member' }));
    await selectRole(user, 'Role', 'Viewer');
    const tagsInput = screen.getByRole('combobox', { name: 'Identity tags' });
    await user.type(tagsInput, 'Acceptance reviewer{enter}');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(accessHandler).toHaveBeenCalledWith({ roleId: 11 });
      expect(tagsHandler).toHaveBeenCalledWith({
        identityTags: ['Clarifier', 'Development', 'Acceptance reviewer'],
      });
    });
  });

  it('does not write unchanged role or tags and removes per-member feature overrides', async () => {
    const user = userEvent.setup();
    const roleHandler = vi.fn();
    const tagsHandler = vi.fn();
    server.use(http.put('/api/workspaces/current/members/2/role', roleHandler), http.put('/api/workspaces/current/members/2/identity-tags', tagsHandler));
    renderPage();
    const row = (await screen.findByText('dev1@co.com')).closest('tr');
    await waitForAdminControls();
    await user.click(within(row!).getByRole('button', { name: 'Edit member' }));
    expect(screen.queryByText('Access level')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    // The save button stays disabled until something changes, to avoid empty write requests.
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Cancel/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(roleHandler).not.toHaveBeenCalled();
    expect(tagsHandler).not.toHaveBeenCalled();
  });

  it('disables every edit control for non-admin members and shows the admin-only tip', async () => {
    const user = userEvent.setup();
    const writeHandler = vi.fn();
    useAuthStore.getState().setCurrentWorkspace(
      { id: 7, name: 'Test workspace', description: '' },
      'READ_ONLY',
    );
    server.use(
      http.get('/api/workspaces/current/membership', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        data: { ...mockMembers[0], accessLevel: 'READ_ONLY' },
        traceId: null,
      })),
      http.put('/api/workspaces/current/members/2/role', writeHandler),
      http.delete('/api/workspaces/current/members/2', writeHandler),
      http.post('/api/workspaces/current/owner/transfer', writeHandler),
    );
    renderPage();

    const devRow = (await screen.findByText('dev1@co.com')).closest('tr');
    expect(devRow).not.toBeNull();
    const transferButton = screen.getByRole('button', { name: 'Transfer Owner' });
    const addButton = screen.getByRole('button', { name: 'Add member' });
    const editButton = within(devRow!).getByRole('button', { name: 'Edit member' });
    const removeButton = within(devRow!).getByRole('button', { name: 'Remove member' });
    expect(transferButton).toBeDisabled();
    expect(addButton).toBeDisabled();
    expect(editButton).toBeDisabled();
    expect(removeButton).toBeDisabled();

    await user.hover(transferButton.parentElement!);
    expect(await screen.findByText('Administrators only')).toBeInTheDocument();

    await user.click(addButton);
    expect(screen.queryByRole('dialog', { name: 'Add member' })).not.toBeInTheDocument();
    await user.click(editButton);
    expect(screen.queryByRole('dialog', { name: 'Edit member' })).not.toBeInTheDocument();
    await user.click(transferButton);
    expect(screen.queryByRole('dialog', { name: 'Transfer workspace Owner' })).not.toBeInTheDocument();
    await user.click(removeButton);
    expect(screen.queryByText('Remove this member?')).not.toBeInTheDocument();
    expect(writeHandler).not.toHaveBeenCalled();
  });

  it.each(['ADMIN', 'READ_WRITE', 'READ_ONLY'])('does not render any owner removal item for %s viewers', async (accessLevel) => {
    useAuthStore.getState().setAccessLevel(accessLevel as 'ADMIN' | 'READ_WRITE' | 'READ_ONLY');
    server.use(http.get('/api/workspaces/current/membership', () => HttpResponse.json({
      success: true, code: '0', data: { ...mockMembers[0], accessLevel },
    })));
    renderPage();
    const ownerRow = (await screen.findByText('admin@co.com')).closest('tr')!;
    await waitFor(() => expect(useAuthStore.getState().accessLevel).toBe(accessLevel));
    if (accessLevel === 'ADMIN') await waitForAdminControls();
    expect(within(ownerRow).queryByRole('button', { name: 'Remove member' })).not.toBeInTheDocument();
    expect(ownerRow.querySelector('.aw-op-btn--del')).toBeNull();
    expect(within(ownerRow).getAllByRole('button')).toHaveLength(1);
    expect(within(ownerRow).getByRole('button', { name: 'Edit member' })).toBeInTheDocument();
    const otherRow = screen.getByText('dev1@co.com').closest('tr')!;
    const remove = within(otherRow).getByRole('button', { name: 'Remove member' });
    if (accessLevel === 'ADMIN') expect(remove).toBeEnabled();
    else expect(remove).toBeDisabled();
  });

  it('removes only a non-owner after confirmation and performs no delete on cancellation', async () => {
    const user = userEvent.setup();
    const ownerDelete = vi.fn();
    const otherDelete = vi.fn();
    server.use(
      http.delete('/api/workspaces/current/members/1', ownerDelete),
      http.delete('/api/workspaces/current/members/2', () => {
        otherDelete();
        return HttpResponse.json({ success: true, code: '0', data: null });
      }),
    );
    renderPage();
    const row = (await screen.findByText('dev1@co.com')).closest('tr')!;
    await waitForAdminControls();
    const remove = within(row).getByRole('button', { name: 'Remove member' });
    await user.click(remove);
    const firstPopup = await screen.findByRole('tooltip');
    expect(firstPopup).toHaveTextContent('Remove this member?');
    expect(otherDelete).not.toHaveBeenCalled();
    await user.click(within(firstPopup).getByRole('button', { name: /取\s*消|Cancel/ }));
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(otherDelete).not.toHaveBeenCalled();
    await user.click(remove);
    const popup = await screen.findByRole('tooltip');
    await user.click(within(popup).getByRole('button', { name: /确\s*定|OK/ }));
    await waitFor(() => expect(otherDelete).toHaveBeenCalledTimes(1));
    expect(ownerDelete).not.toHaveBeenCalled();
  });

  it('enables edit controls for admin members once membership loads', async () => {
    const user = userEvent.setup();
    renderPage();

    const devRow = (await screen.findByText('dev1@co.com')).closest('tr');
    expect(devRow).not.toBeNull();
    await waitForAdminControls();
    const addButton = screen.getByRole('button', { name: 'Add member' });
    expect(addButton).toBeEnabled();
    expect(within(devRow!).getByRole('button', { name: 'Edit member' })).toBeEnabled();
    expect(within(devRow!).getByRole('button', { name: 'Remove member' })).toBeEnabled();

    await user.click(addButton);
    const dialog = screen.getByRole('dialog', { name: 'Add member' });
    expect(within(dialog).getByRole('combobox', { name: 'Search people' })).toBeEnabled();
  });

  it('rechecks access when an already-open member editor is submitted', async () => {
    const user = userEvent.setup();
    const accessHandler = vi.fn();
    server.use(
      http.put('/api/workspaces/current/members/2/role', accessHandler),
    );
    renderPage();

    const devRow = (await screen.findByText('dev1@co.com')).closest('tr');
    await waitForAdminControls();
    await user.click(within(devRow!).getByRole('button', { name: 'Edit member' }));
    await selectRole(user, 'Role', 'Viewer');
    act(() => {
      useAuthStore.getState().setAccessLevel('READ_ONLY');
    });
    expect(useAuthStore.getState().accessLevel).toBe('READ_ONLY');
    expect(accessHandler).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Save/ }));

    expect(useAuthStore.getState().accessLevel).toBe('READ_ONLY');
    expect(
      (await screen.findAllByText('Current access: Read-only access. Edit member requires Administrator access.')).length,
    ).toBeGreaterThan(0);
    expect(accessHandler).not.toHaveBeenCalled();
  });

  it('transfers owner only after explicit selection and refreshes current membership', async () => {
    const user = userEvent.setup();
    const transferHandler = vi.fn();
    server.use(
      http.post('/api/workspaces/current/owner/transfer', async ({ request }) => {
        transferHandler(await request.json());
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPage();

    await screen.findByText('dev1@co.com');
    await waitForAdminControls();
    const initialMembershipRequests = currentMembershipRequests;
    await user.click(screen.getByRole('button', { name: 'Transfer Owner' }));
    const dialog = screen.getByRole('dialog', { name: 'Transfer workspace Owner' });
    expect(within(dialog).getByRole('button', { name: 'Confirm transfer' })).toBeDisabled();

    await user.click(within(dialog).getByRole('combobox', { name: 'Target member' }));
    await user.click(await screen.findByText('Developer (dev1@co.com)'));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm transfer' }));

    await waitFor(() => {
      expect(transferHandler).toHaveBeenCalledWith({ targetUserId: 2 });
      expect(currentMembershipRequests).toBeGreaterThan(initialMembershipRequests);
    });
    expect(useAuthStore.getState().accessLevel).toBe('ADMIN');
  });

  it('surfaces the original backend conflict message', async () => {
    const user = userEvent.setup();
    server.use(
      http.put('/api/workspaces/current/members/2/role', () => HttpResponse.json(
        {
          success: false,
          code: '10409',
          message: 'The Owner access level cannot be changed directly. Transfer ownership first.',
          data: null,
          traceId: 'trace-1',
        },
        { status: 409 },
      )),
    );
    renderPage();

    const devRow = (await screen.findByText('dev1@co.com')).closest('tr');
    await waitForAdminControls();
    await user.click(within(devRow!).getByRole('button', { name: 'Edit member' }));
    await selectRole(user, 'Role', 'Viewer');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    expect(await screen.findByText('The Owner access level cannot be changed directly. Transfer ownership first.')).toBeInTheDocument();
  });

  it('searches global people after opening the add-member dialog and adds the selected user', async () => {
    const user = userEvent.setup();
    const addHandler = vi.fn();
    server.use(
      http.get('/api/workspaces/current/member-candidates', ({ request }) => {
        expect(new URL(request.url).searchParams.get('keyword')).toBe('new');
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          data: [{ userId: 3, username: 'newbie', email: 'newbie@co.com', nickname: 'Newcomer' }],
          traceId: null,
        });
      }),
      http.post('/api/workspaces/current/members', async ({ request }) => {
        addHandler(await request.json());
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPage();

    await screen.findByText('admin@co.com');
    await waitForAdminControls();
    await user.click(screen.getByRole('button', { name: 'Add member' }));
    const dialog = screen.getByRole('dialog', { name: 'Add member' });
    expect(within(dialog).getByRole('button', { name: 'Add member' })).toBeDisabled();
    expect(within(dialog).getByRole('combobox', { name: 'Search people' })).toHaveValue('');

    await user.type(within(dialog).getByRole('combobox', { name: 'Search people' }), 'new');
    await user.click(await screen.findByText('Newcomer (newbie@co.com)'));
    await user.click(within(dialog).getByRole('button', { name: 'Add member' }));

    await waitFor(() => expect(addHandler).toHaveBeenCalledWith({ userId: 3 }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Add member' })).not.toBeInTheDocument());
  });

  it('adds a member with the role chosen in the dialog and defaults to the read-only role', async () => {
    const user = userEvent.setup();
    const addHandler = vi.fn();
    server.use(
      http.get('/api/workspaces/current/member-candidates', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        data: [{ userId: 3, username: 'newbie', email: 'newbie@co.com', nickname: 'Newcomer' }],
        traceId: null,
      })),
      http.post('/api/workspaces/current/members', async ({ request }) => {
        addHandler(await request.json());
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPage();

    await screen.findByText('admin@co.com');
    await waitForAdminControls();
    await user.click(screen.getByRole('button', { name: 'Add member' }));
    const dialog = screen.getByRole('dialog', { name: 'Add member' });
    const roleSelect = within(dialog).getByRole('combobox', { name: 'Role' });
    expect(roleSelect.closest('.ant-select')).toHaveTextContent('Viewer');

    await user.type(within(dialog).getByRole('combobox', { name: 'Search people' }), 'new');
    await user.click(await screen.findByText('Newcomer (newbie@co.com)'));
    await user.click(roleSelect);
    await user.click(screen.getAllByText('Administrator')
      .find((element) => element.classList.contains('ant-select-item-option-content'))!);
    await user.click(within(dialog).getByRole('button', { name: 'Add member' }));

    await waitFor(() => expect(addHandler).toHaveBeenCalledWith({ userId: 3, roleId: 13 }));
  });

  it('clears the candidate selection and search text when the add-member dialog is cancelled', async () => {
    const user = userEvent.setup();
    let candidateFetches = 0;
    server.use(
      http.get('/api/workspaces/current/member-candidates', () => {
        candidateFetches += 1;
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          data: [{ userId: 3, username: 'newbie', email: 'newbie@co.com', nickname: 'Newcomer' }],
          traceId: null,
        });
      }),
    );
    renderPage();

    await screen.findByText('admin@co.com');
    await waitForAdminControls();
    await user.click(screen.getByRole('button', { name: 'Add member' }));
    let dialog = screen.getByRole('dialog', { name: 'Add member' });
    expect(candidateFetches).toBe(0);
    await user.type(within(dialog).getByRole('combobox', { name: 'Search people' }), 'new');
    await user.click(await screen.findByText('Newcomer (newbie@co.com)'));
    const fetchesAfterSelect = candidateFetches;
    expect(fetchesAfterSelect).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: /Cancel/ }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Add member' })).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Add member' }));
    dialog = screen.getByRole('dialog', { name: 'Add member' });
    expect(within(dialog).getByRole('button', { name: 'Add member' })).toBeDisabled();
    expect(within(dialog).getByRole('combobox', { name: 'Search people' })).toHaveValue('');
    expect(candidateFetches).toBe(fetchesAfterSelect);
  });

  it('shows the empty candidate hint, falls back to the username and clears the selection', async () => {
    const user = userEvent.setup();
    server.use(
      http.get('/api/workspaces/current/member-candidates', ({ request }) => {
        const keyword = new URL(request.url).searchParams.get('keyword');
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          data: keyword === 'zzz'
            ? []
            : [{ userId: 4, username: 'plain', email: '', nickname: '' }],
          traceId: null,
        });
      }),
    );
    renderPage();

    await screen.findByText('admin@co.com');
    await waitForAdminControls();
    await user.click(screen.getByRole('button', { name: 'Add member' }));
    const dialog = screen.getByRole('dialog', { name: 'Add member' });
    const search = within(dialog).getByRole('combobox', { name: 'Search people' });

    await user.type(search, 'zzz');
    expect(await screen.findByText('No available people')).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'plain');
    await user.click(await screen.findByText('plain'));
    const clear = dialog.querySelector('.ant-select-clear');
    expect(clear).not.toBeNull();
    fireEvent.mouseDown(clear!);

    expect(search).toHaveValue('');
    expect(within(dialog).getByRole('button', { name: 'Add member' })).toBeDisabled();
  });

  it('shows the approval tab but does not fetch requests until it is opened', async () => {
    const user = userEvent.setup();
    let accessRequestsFetches = 0;
    server.use(
      http.get('/api/workspaces/current/access-requests', () => {
        accessRequestsFetches += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', data: [], traceId: null,
        });
      }),
    );
    renderPage();

    await screen.findByText('admin@co.com');
    expect(screen.getByRole('tab', { name: 'Access requests' })).toBeInTheDocument();
    expect(accessRequestsFetches).toBe(0);

    await user.click(screen.getByRole('tab', { name: 'Access requests' }));

    expect(await screen.findByText('No pending requests')).toBeInTheDocument();
    expect(accessRequestsFetches).toBe(1);
  });

  it('an admin can approve a pending request from the approval tab', async () => {
    const user = userEvent.setup();
    const approveHandler = vi.fn();
    server.use(
      http.get('/api/workspaces/current/access-requests', () => HttpResponse.json({
        success: true, code: '0', message: '', data: [
          {
            id: 101, tenantId: 7, requesterId: 2, requesterName: 'Zhang San',
            requestedLevel: 'READ_WRITE', status: 'PENDING',
            reviewerId: null, reviewerName: null, rejectReason: null,
            gmtCreate: '2026-08-20T10:30:00',
          },
        ], traceId: null,
      })),
      http.post('/api/workspaces/current/access-requests/101/approve', () => {
        approveHandler();
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Access requests' }));

    const row = (await screen.findByText('Zhang San')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Approve' }));
    // Approving a request requires a second confirmation.
    const approvePopup = await screen.findByRole('tooltip');
    await user.click(within(approvePopup).getByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(approveHandler).toHaveBeenCalledTimes(1));
  });

  it('a rejection from the approval tab submits its reason', async () => {
    const user = userEvent.setup();
    const rejectHandler = vi.fn();
    server.use(
      http.get('/api/workspaces/current/access-requests', () => HttpResponse.json({
        success: true, code: '0', message: '', data: [
          {
            id: 101, tenantId: 7, requesterId: 2, requesterName: 'Zhang San',
            requestedLevel: 'READ_WRITE', status: 'PENDING',
            reviewerId: null, reviewerName: null, rejectReason: null,
            gmtCreate: '2026-08-20T10:30:00',
          },
        ], traceId: null,
      })),
      http.post('/api/workspaces/current/access-requests/101/reject', async ({ request }) => {
        rejectHandler(await request.json().catch(() => null));
        return HttpResponse.json({ success: true, code: '0', message: '', data: null, traceId: null });
      }),
    );
    renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Access requests' }));

    const row = (await screen.findByText('Zhang San')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Reject' }));

    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'Internal workspace');
    await user.click(within(dialog).getByRole('button', { name: /Confirm rejection/ }));

    await waitFor(() => expect(rejectHandler).toHaveBeenCalledWith({ reason: 'Internal workspace' }));
  });

  it('a non-admin cannot mutate requests from the approval tab', async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setCurrentWorkspace(
      { id: 7, name: 'Test workspace', description: '' },
      'READ_WRITE',
    );
    const mutateHandler = vi.fn();
    server.use(
      http.get('/api/workspaces/current/membership', () => HttpResponse.json({
        success: true, code: '0', message: '',
        data: { ...mockMembers[0], accessLevel: 'READ_WRITE' }, traceId: null,
      })),
      http.get('/api/workspaces/current/access-requests', () => HttpResponse.json({
        success: true, code: '0', message: '', data: [
          {
            id: 101, tenantId: 7, requesterId: 2, requesterName: 'Zhang San',
            requestedLevel: 'READ_WRITE', status: 'PENDING',
            reviewerId: null, reviewerName: null, rejectReason: null,
            gmtCreate: '2026-08-20T10:30:00',
          },
        ], traceId: null,
      })),
      http.post('/api/workspaces/current/access-requests/101/approve', mutateHandler),
      http.post('/api/workspaces/current/access-requests/101/reject', mutateHandler),
    );
    renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Access requests' }));

    const row = (await screen.findByText('Zhang San')).closest('tr');
    await user.click(within(row!).getByRole('button', { name: 'Approve' }));
    const approvePopup = await screen.findByRole('tooltip');
    await user.click(within(approvePopup).getByRole('button', { name: 'Approve' }));
    expect(
      await screen.findAllByText('Current access: Read and write access. Approve access request requires Administrator access.'),
    ).toHaveLength(1);
    expect(mutateHandler).not.toHaveBeenCalled();
  });

  it('opens the approval tab directly from a notification deep link', async () => {
    stubAccessRequests();
    renderPage('/settings/members?tab=requests');

    expect(await screen.findByRole('tab', { name: 'Access requests' }))
      .toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Members' }))
      .toHaveAttribute('aria-selected', 'false');
    expect(await screen.findByText('No pending requests')).toBeInTheDocument();
  });

  it('keeps the members tab selected when the entry carries no tab parameter', async () => {
    renderPage();

    await screen.findByText('admin@co.com');
    expect(screen.getByRole('tab', { name: 'Members' }))
      .toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Access requests' }))
      .toHaveAttribute('aria-selected', 'false');
  });

  it('ignores an unknown tab parameter and keeps the default members tab', async () => {
    renderPage('/settings/members?tab=bogus');

    await screen.findByText('admin@co.com');
    expect(screen.getByRole('tab', { name: 'Members' }))
      .toHaveAttribute('aria-selected', 'true');
  });

  it('writes the tab choice back to the query string and preserves unrelated params', async () => {
    const user = userEvent.setup();
    stubAccessRequests();
    const router = renderPageWithRouter('/settings/members?workspaceId=7');
    const requestsTab = await screen.findByRole('tab', { name: 'Access requests' });
    const membersTab = screen.getByRole('tab', { name: 'Members' });

    await user.click(requestsTab);
    await waitFor(() => {
      expect(router.state.location.search).toBe('?workspaceId=7&tab=requests');
      // Router state changes before its React transition commits the controlled tabs.
      // rc-tabs adds a live position announcement to the focused tab's accessible name.
      expect(requestsTab).toBeInTheDocument();
      expect(requestsTab).toHaveAttribute('aria-selected', 'true');
    });

    await user.click(membersTab);
    await waitFor(() => {
      expect(router.state.location.search).toBe('?workspaceId=7');
      expect(membersTab).toBeInTheDocument();
      expect(membersTab).toHaveAttribute('aria-selected', 'true');
    });
  });
});

describe('resolveMembersTab', () => {
  it('accepts only the known tab keys', () => {
    expect(resolveMembersTab('requests')).toBe('requests');
    expect(resolveMembersTab('roles')).toBe('roles');
    expect(resolveMembersTab(DEFAULT_MEMBERS_TAB)).toBe(DEFAULT_MEMBERS_TAB);
  });

  it('falls back to the default tab for absent, empty, or unknown values', () => {
    expect(resolveMembersTab(null)).toBe(DEFAULT_MEMBERS_TAB);
    expect(resolveMembersTab('')).toBe(DEFAULT_MEMBERS_TAB);
    expect(resolveMembersTab('bogus')).toBe(DEFAULT_MEMBERS_TAB);
  });
});

async function selectRole(user: ReturnType<typeof userEvent.setup>, field: string, label: string) {
  await user.click(screen.getByRole('combobox', { name: field }));
  await user.click(screen.getAllByText(label).find((element) => element.classList.contains('ant-select-item-option-content'))!);
}
