import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import {
  AppLayout,
  getWorkspaceDeepLinkId,
  removeWorkspaceDeepLink,
} from './AppLayout';
import { useAuthStore } from '@/shared/auth/store';
import { refreshCurrentMembership } from '@/shared/auth/refreshCurrentMembership';

vi.mock('@/shared/ui/NotificationBell', () => ({
  NotificationBell: () => <div data-testid="notification-bell">bell</div>,
}));
// The reminder host owns its realtime subscriptions and timers; layout cases don't care about it, and it has its own component tests.
vi.mock('@/features/notification/NotificationReminderHost', () => ({
  NotificationReminderHost: () => null,
}));
vi.mock('@/shared/auth/refreshCurrentMembership', () => ({
  refreshCurrentMembership: vi.fn(),
}));

function renderWithQueryClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        {ui}
      </QueryClientProvider>,
    ),
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}{location.search}</div>;
}

describe('AppLayout', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    vi.clearAllMocks();
  });

  it('keeps the header on public help without platform navigation or workspace refresh', async () => {
    renderWithQueryClient(
      <MemoryRouter initialEntries={['/help?workspaceId=99']}>
        <Routes>
          <Route element={<AppLayout helpCenter />}>
            <Route path="/help" element={<h1>Help body</h1>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Help body' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /back to work items/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Help center' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open Chief' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Sign\s*in/ })).toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /menu/ })).not.toBeInTheDocument();
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(refreshCurrentMembership).not.toHaveBeenCalled());
  });

  it('refreshes current membership on mount and when the window regains focus', () => {
    useAuthStore.getState().setCurrentWorkspace(
      { id: 7, name: 'Nebula Workshop', description: '' },
      'ADMIN',
    );
    renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(refreshCurrentMembership).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));

    expect(refreshCurrentMembership).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['/workitems/new', true],
    ['/workitems/new/', true],
    ['/workitems/recycled', true],
    ['/workitems/42', false],
    ['/workitems/42/', false],
    ['/scheduled-task-runs/12', false],
    ['/scheduled-task-runs/12/', false],
    ['/scheduled-tasks/7', false],
    ['/scheduled-tasks/7/edit', true],
    ['/scheduled-tasks/new', true],
    ['/insights', false],
    ['/insights/', false],
    ['/agents/42', true],
    ['/settings/members', false],
    ['/agents', false],
    ['/agents/new', false],
    ['/agents/reviews', false],
    ['/executors', false],
    ['/repos', false],
    ['/memories', false],
    ['/skills', false],
    ['/sdlcs', false],
    ['/status-templates', false],
    ['/integrations', false],
    ['/audit-logs', false],
  ])('applies the global frame correctly on %s', (path, framed) => {
    const { container } = renderWithQueryClient(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="*" element={<div data-testid="page-body">Page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(container.querySelectorAll('.aw-content-frame')).toHaveLength(framed ? 1 : 0);
    if (framed) expect(screen.getByTestId('page-body').closest('.aw-content-frame')).not.toBeNull();
  });

  it('parses and removes one-shot workspace deep-link parameters', () => {
    expect(getWorkspaceDeepLinkId('?workspaceId=8')).toBe(8);
    expect(getWorkspaceDeepLinkId('?workspaceId=0')).toBeNull();
    expect(getWorkspaceDeepLinkId('?workspaceId=abc')).toBeNull();
    expect(removeWorkspaceDeepLink('?workspaceId=8&tab=timeline')).toBe('?tab=timeline');
    expect(removeWorkspaceDeepLink('?workspaceId=8')).toBe('');
  });

  it('aligns the sidebar brand divider with the page header divider', async () => {
    useAuthStore.getState().setCurrentWorkspace(
      { id: 7, name: 'Nebula Workshop', description: '' },
      'READ_ONLY',
    );

    renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const brand = await screen.findByRole('link', { name: /back to workbench/ });
    expect(brand.parentElement).toHaveClass('aw-brand');
  });

  it('renders workspace context and only a compact user avatar in the header', () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'ADMIN');

    renderWithQueryClient(
      <MemoryRouter initialEntries={['/settings/roles']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/settings/roles" element={<div>Roles & permissions page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('Nebula Workshop')).toHaveLength(1);
    const workspaceInitialMarks = screen.getAllByText('N');
    expect(workspaceInitialMarks).toHaveLength(1);
    workspaceInitialMarks.forEach((mark) => {
      expect(mark).toHaveClass('aw-initial-mark');
    });
    expect(screen.getByRole('button', { name: 'User menu' })).toHaveTextContent('A');
    // Configuration entries live in the Settings rail space and the panel lists settings pages; the "Settings" entry stays selected.
    expect(screen.queryByText('System settings')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Members' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'true');
    // Settings pages bring their own canvas from the shell; no global .aw-content-frame wrapper.
    expect(screen.queryByRole('region', { name: 'Page content' })).not.toBeInTheDocument();
    expect(screen.getByText('Roles & permissions page')).toBeInTheDocument();
    expect(document.querySelector('.aw-page-header-context')?.textContent).toBe('');
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();
    expect(screen.queryByText('alice@example.com')).not.toBeInTheDocument();
  });

  it('navigates to personal settings from user menu', async () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'READ_ONLY');

    renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
            <Route path="/profile/settings" element={<div>Personal settings page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    await userEvent.click(await screen.findByText('Profile settings'));

    expect(await screen.findByText('Personal settings page')).toBeInTheDocument();
  });

  it('switches to the deep-linked workitem workspace and cleans the url', async () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setAccessToken('workspace-7-token');
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'READ_ONLY');
    server.use(
      http.get('/api/workspaces/mine', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: [
          { id: 7, name: 'Nebula Workshop', description: 'R&D workspace' },
          { id: 8, name: 'Platform Commercialization', description: 'Private deployment workspace' },
        ],
      })),
      http.post('/api/workspaces/8/switch', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { accessToken: 'workspace-8-token', accessLevel: 'READ_ONLY' },
      })),
    );

    const { queryClient } = renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems/42?workspaceId=8']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems/:id" element={<><LocationProbe /><div>Work item detail page</div></>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    queryClient.setQueryData(['workitems', { page: 1 }], { list: [{ id: 101 }] });
    queryClient.setQueryData(['workitem', '42'], { id: 42, title: 'Old workspace detail cache' });
    queryClient.setQueryData(['workitem', '42', 'unified-timeline'], [{ id: 1 }]);

    await waitFor(() => {
      expect(useAuthStore.getState().currentWorkspace?.id).toBe(8);
    });
    expect(useAuthStore.getState().accessToken).toBe('workspace-8-token');
    expect(await screen.findByTestId('location-probe')).toHaveTextContent('/workitems/42');
    await waitFor(() => expect(screen.getByTestId('location-probe')).not.toHaveTextContent('workspaceId=8'));
    expect(queryClient.getQueryData(['workitems', { page: 1 }])).toBeUndefined();
    expect(queryClient.getQueryData(['workitem', '42'])).toBeUndefined();
    expect(queryClient.getQueryData(['workitem', '42', 'unified-timeline'])).toBeUndefined();
  });

  it('opens workspace dropdown menu from the sidebar workspace chip', async () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setAccessToken('workspace-7-token');
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'READ_ONLY');
    server.use(
      http.get('/api/workspaces/mine', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: [
          { id: 7, name: 'Nebula Workshop', description: 'R&D workspace' },
          { id: 8, name: 'Platform Commercialization', description: 'Private deployment workspace' },
        ],
      })),
    );

    renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText('Nebula Workshop');
    await userEvent.click(screen.getByText('Nebula Workshop'));

    expect(await screen.findByText('Platform Commercialization')).toBeInTheDocument();
    expect(await screen.findByText('Manage workspaces...')).toBeInTheDocument();
  });

  it('switches workspace from the sidebar dropdown without navigating away', async () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setAccessToken('workspace-7-token');
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'READ_ONLY');
    server.use(
      http.get('/api/workspaces/mine', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: [
          { id: 7, name: 'Nebula Workshop', description: 'R&D workspace' },
          { id: 8, name: 'Platform Commercialization', description: 'Private deployment workspace' },
        ],
      })),
      http.post('/api/workspaces/8/switch', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: { accessToken: 'workspace-8-token', accessLevel: 'READ_ONLY' },
      })),
    );

    const { queryClient } = renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<><LocationProbe /><div>Work items page</div></>} />
            <Route path="/workspaces" element={<div>Workspace selection page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    queryClient.setQueryData(['workitems', { page: 1 }], { list: [{ id: 101 }] });
    queryClient.setQueryData(['agents', 1, 10], { list: [{ id: 1, name: 'stale-agent' }] });

    await screen.findByText('Nebula Workshop');
    await userEvent.click(screen.getByText('Nebula Workshop'));
    await userEvent.click(await screen.findByText('Platform Commercialization'));

    await waitFor(() => {
      expect(useAuthStore.getState().currentWorkspace?.id).toBe(8);
    });
    expect(useAuthStore.getState().accessToken).toBe('workspace-8-token');
    expect(await screen.findByTestId('location-probe')).toHaveTextContent('/workitems');
    expect(screen.queryByText('Workspace selection page')).not.toBeInTheDocument();
    expect(queryClient.getQueryData(['workitems', { page: 1 }])).toBeUndefined();
    expect(queryClient.getQueryData(['agents', 1, 10])).toBeUndefined();
  });

  it('removes the legacy "Switch workspace" menu item from the user dropdown', async () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setAccessToken('workspace-7-token');
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'READ_ONLY');

    renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    expect(screen.queryByText('Switch workspace')).not.toBeInTheDocument();
    expect(screen.getByText('Profile settings')).toBeInTheDocument();
    expect(screen.getByText('Sign out')).toBeInTheDocument();
  });

  it('clears auth state and the entire query cache on logout', async () => {
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Alice',
      email: 'alice@example.com',
    });
    useAuthStore.getState().setAccessToken('session-token');
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }, 'ADMIN');

    const { queryClient } = renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
          </Route>
          <Route path="/login" element={<div>Sign-in page</div>} />
        </Routes>
      </MemoryRouter>,
    );
    queryClient.setQueryData(['workspaces', 'mine', 1], [{ id: 7, name: 'Nebula Workshop', description: 'R&D workspace' }]);
    queryClient.setQueryData(['workitems', { page: 1, size: 20 }], { content: [{ id: 101, title: 'Tenant data' }] });

    await userEvent.click(screen.getByRole('button', { name: 'User menu' }));
    await userEvent.click(screen.getByText('Sign out'));

    await waitFor(() => {
      expect(screen.getByText('Sign-in page')).toBeInTheDocument();
    });
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().currentWorkspace).toBeNull();
    expect(queryClient.getQueryData(['workspaces', 'mine', 1])).toBeUndefined();
    expect(queryClient.getQueryData(['workitems', { page: 1, size: 20 }])).toBeUndefined();
  });

  it('truncates workspace text and hides long user names and email', () => {
    const longWorkspaceName = 'Very long workspace name'.repeat(12);
    const longNickname = 'Very long nickname'.repeat(12);
    const longEmail = `${'verylong'.repeat(8)}@example.com`;

    useAuthStore.getState().setUser({
      id: 2,
      username: 'long-user',
      nickname: longNickname,
      email: longEmail,
    });
    useAuthStore.getState().setCurrentWorkspace({ id: 8, name: longWorkspaceName, description: 'Long workspace' }, 'READ_ONLY');

    renderWithQueryClient(
      <MemoryRouter initialEntries={['/status-templates']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/status-templates" element={<div>Status templates page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    // The switcher name no longer carries an unconditional native title; the hover tooltip is
    // owned by EllipsisText and only appears when the text actually overflows (no layout in
    // jsdom, so it never appears here). The ellipsis styling itself is still asserted.
    const workspaceText = screen.getByText(longWorkspaceName);
    expect(workspaceText).toHaveStyle({ textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    expect(screen.queryByTitle(longNickname)).not.toBeInTheDocument();
    expect(screen.queryByTitle(longEmail)).not.toBeInTheDocument();
    const userMenu = screen.getByRole('button', { name: 'User menu' });
    expect(userMenu).toHaveStyle({ width: '36px', height: '36px' });
    expect(userMenu.querySelector('.aw-initial-mark')).toHaveStyle({ width: '28px', height: '28px', borderRadius: '50%' });
    expect(screen.queryByTitle('Status templates')).not.toBeInTheDocument();
  });

  it('offers the Chief entry left of the help center only when signed in with a workspace', async () => {
    useAuthStore.getState().setUser({ id: 1, username: 'alice', nickname: 'Alice', email: 'alice@example.com' });
    useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: '' }, 'READ_ONLY');
    renderWithQueryClient(
      <MemoryRouter initialEntries={['/workitems']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/workitems" element={<div>Work items page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    const entry = await screen.findByRole('button', { name: 'Open Chief' });
    const help = screen.getByRole('link', { name: 'Help center' });
    expect(entry.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('falls back to the expanded rail without matchMedia and with unreadable layout preferences', () => {
    const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', { writable: true, value: undefined });
    // jsdom Storage is a proxy: defining an instance property writes a storage key.
    // Spy on the method owner, also supporting the plain-object fallback in setup.ts.
    const storage = window.localStorage;
    const owner = Object.prototype.hasOwnProperty.call(storage, 'getItem') ? storage : Object.getPrototypeOf(storage);
    let reads = 0;
    const getItem = vi.spyOn(owner, 'getItem').mockImplementation(() => { reads += 1; throw new Error('denied'); });
    try {
      useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: '' }, 'ADMIN');
      renderWithQueryClient(
        <MemoryRouter initialEntries={['/workitems']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/workitems" element={<div>Work items page</div>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByText('Work items page')).toBeInTheDocument();
      expect(document.querySelector('.aw-sider')).not.toHaveClass('collapsed');
      expect(screen.getByRole('link', { name: 'Work items' })).toBeInTheDocument();
      expect(reads).toBeGreaterThan(0);
    } finally {
      getItem.mockRestore();
      if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
    }
  });

  it('collapses the rail once the compact breakpoint matches', () => {
    const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: query === '(max-width: 1080px)', media: query, onchange: null,
        addListener: () => {}, removeListener: () => {},
        addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
      }),
    });
    try {
      useAuthStore.getState().setCurrentWorkspace({ id: 7, name: 'Nebula Workshop', description: '' }, 'ADMIN');
      renderWithQueryClient(
        <MemoryRouter initialEntries={['/workitems']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/workitems" element={<div>Work items page</div>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      );
      expect(document.querySelector('.aw-sider')).toHaveClass('collapsed');
      expect(screen.getByTitle('Nebula Workshop')).toBeInTheDocument();
    } finally {
      if (originalMatchMedia) Object.defineProperty(window, 'matchMedia', originalMatchMedia);
    }
  });
});
