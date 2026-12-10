import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import type { Notification } from '@/shared/types/notification';
import { NotificationCenterPage, parseNotificationDeepLink } from './NotificationCenterPage';
import { NotificationBell } from '@/shared/ui/NotificationBell';
import { i18n } from '@/shared/i18n';
import { message } from 'antd';

const browserNotification = vi.hoisted(() => ({
  getBrowserNotificationPermission: vi.fn(() => 'default'),
  requestBrowserNotificationPermission: vi.fn(async () => 'granted'),
}));

vi.mock('@/shared/notifications/browserNotification', () => ({
  getBrowserNotificationPermission: browserNotification.getBrowserNotificationPermission,
  requestBrowserNotificationPermission: browserNotification.requestBrowserNotificationPermission,
}));

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

let store: Notification[] = [];
let listRequests: Array<{ status: string | null; page: number; size: number }> = [];
let unreadCountCalls = 0;
let readCalls: number[] = [];
let readAllCalls = 0;
let deleteCalls: number[] = [];
let detailRequests: number[] = [];
let detailStore = new Map<number, Notification>();
let detailFailures = 0;

function notification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 1,
    type: 'DISPATCH_ALERT',
    title: 'Dispatch failed',
    content: 'Dispatch execution for work item 42 failed; check the executor status',
    link: '/workitems/42',
    refType: 'WORKITEM',
    refId: 42,
    status: 'UNREAD',
    gmtCreate: '2026-09-01T10:00:00.000Z',
    relatedLinks: null,
    ...overrides,
  };
}

// The backend returns items newest-first by creation time; here smaller IDs are newer, matching real ordering
function manyNotifications(count: number, status: Notification['status'] = 'UNREAD'): Notification[] {
  return Array.from({ length: count }, (_, index) => notification({
    id: index + 1,
    title: `Notification ${index + 1}`,
    status,
    gmtCreate: new Date(1789000000000 - index * 3600000).toISOString(),
  }));
}

function lastListRequest() {
  return listRequests[listRequests.length - 1];
}

function rows(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('li.ant-list-item'));
}

async function openRowMenu(container: HTMLElement, index = 0) {
  await userEvent.click(within(rows(container)[index]).getByRole('button', { name: 'More actions' }));
}

// Low-frequency row actions live in the "···" menu; expand the current row's menu before clicking a menu item.
async function clickRowAction(container: HTMLElement, name: string | RegExp, index = 0) {
  await openRowMenu(container, index);
  await userEvent.click(await screen.findByRole('menuitem', { name }));
}

// Clicking the whole row of a single-target notification goes straight to the related page, so checking the details requires the "Details" menu item;
// with no direct target, the row click itself opens the details, and the menu does not duplicate a "Details" entry.
async function openDetailByAction(container: HTMLElement, index = 0) {
  await openRowMenu(container, index);
  const detailItem = screen.queryByRole('menuitem', { name: 'Details' });
  if (detailItem) {
    await userEvent.click(detailItem);
    return;
  }
  await userEvent.keyboard('{Escape}');
  await userEvent.click(rows(container)[index]);
}

// A fake backend that mutates on write operations, so assertions verify "the UI and badge really refresh after the action" rather than just that a request was sent
function installApi() {
  server.use(
    http.get('/api/notifications', ({ request }) => {
      const url = new URL(request.url);
      const status = url.searchParams.get('status');
      const page = Number(url.searchParams.get('page') ?? '1');
      const size = Number(url.searchParams.get('size') ?? '10');
      listRequests.push({ status, page, size });
      const filtered = status ? store.filter((n) => n.status === status) : store;
      return ok({
        items: filtered.slice((page - 1) * size, page * size),
        total: filtered.length,
      });
    }),
    http.get('/api/notifications/unread-count', () => {
      unreadCountCalls += 1;
      return ok(store.filter((n) => n.status === 'UNREAD').length);
    }),
    http.post('/api/notifications/:id/read', ({ params }) => {
      const id = Number(params.id);
      readCalls.push(id);
      const target = store.find((n) => n.id === id);
      if (target) target.status = 'READ';
      return ok(null);
    }),
    http.post('/api/notifications/read-all', () => {
      readAllCalls += 1;
      store = store.map((n) => ({ ...n, status: 'READ' as const }));
      return ok(null);
    }),
    http.delete('/api/notifications/:id', ({ params }) => {
      const id = Number(params.id);
      deleteCalls.push(id);
      store = store.filter((n) => n.id !== id);
      return ok(null);
    }),
    http.get('/api/notifications/:id', ({ params }) => {
      const id = Number(params.id);
      detailRequests.push(id);
      if (detailFailures > 0) {
        detailFailures -= 1;
        return HttpResponse.json(
          { success: false, code: '10000', message: 'boom', traceId: null, data: null },
          { status: 500 },
        );
      }
      const target = detailStore.get(id);
      if (!target) {
        return HttpResponse.json(
          { success: false, code: '10404', message: 'Notification not found', traceId: null, data: null },
          { status: 404 },
        );
      }
      return ok(target);
    }),
  );
}

function renderPage(options: { withBell?: boolean; initialEntries?: string[] } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={options.initialEntries ?? ['/notifications']}>
        <Routes>
          <Route
            path="/notifications"
            element={
              <>
                {options.withBell ? <NotificationBell /> : null}
                <NotificationCenterPage />
              </>
            }
          />
          <Route path="/workitems/:id" element={<div data-testid="workitem-page">workitem page</div>} />
          <Route path="/settings/members" element={<div data-testid="members-page">members page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  store = [];
  listRequests = [];
  unreadCountCalls = 0;
  readCalls = [];
  readAllCalls = 0;
  deleteCalls = [];
  detailRequests = [];
  detailStore = new Map();
  detailFailures = 0;
  browserNotification.getBrowserNotificationPermission.mockReturnValue('default');
  browserNotification.requestBrowserNotificationPermission.mockResolvedValue('granted');
  installApi();
});

describe('NotificationCenterPage', () => {
  it('defaults to the All tab and requests the list without a status filter', async () => {
    store = [
      notification({ id: 1, title: 'Unread one', status: 'UNREAD' }),
      notification({ id: 2, title: 'Read one', status: 'READ' }),
    ];
    renderPage();

    // The default "All" tab means rows of both statuses must appear, and the request carries no status
    expect(await screen.findByText('Unread one')).toBeInTheDocument();
    expect(screen.getByText('Read one')).toBeInTheDocument();
    expect(listRequests[0]).toEqual({ status: null, page: 1, size: 10 });
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows the unread marker, title, truncated summary and time on each row', async () => {
    const longContent = 'A'.repeat(80);
    store = [
      notification({ id: 1, title: 'Unread one', content: longContent, status: 'UNREAD' }),
      notification({ id: 2, title: 'Read one', content: 'Short content', status: 'READ' }),
    ];
    const { container } = renderPage();
    await screen.findByText('Unread one');

    const [unreadRow, readRow] = rows(container);
    expect(within(unreadRow).getByText('Unread')).toBeInTheDocument();
    expect(within(readRow).queryByText('Unread')).not.toBeInTheDocument();
    // Prototype 17: titles are uniformly 13px/600, unread is distinguished only by the dot; the unread text stays in the row for screen readers and status assertions
    const titleOf = (row: HTMLElement) => row.querySelector('.ntf-line1 .ntf-title') as HTMLElement;
    expect(titleOf(unreadRow).textContent).toBe('Unread one');
    expect(titleOf(readRow).textContent).toBe('Read one');
    expect(unreadRow.querySelector('.ntf-unread-dot')).not.toBeNull();
    expect(readRow.querySelector('.ntf-unread-dot')).toBeNull();
    // The list only shows a 60-character summary; the full body is left to the drawer
    expect(within(unreadRow).getByText(`${'A'.repeat(60)}...`)).toBeInTheDocument();
    expect(within(unreadRow).queryByText(longContent)).not.toBeInTheDocument();
    expect(within(readRow).getByText('Short content')).toBeInTheDocument();
    expect(unreadRow.textContent).toContain(new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date('2026-09-01T10:00:00.000Z')));
  });

  it('filters by status when switching tabs and jumps back to the first page', async () => {
    store = [notification({ id: 1, title: 'Unread one', status: 'UNREAD' }), notification({ id: 2, title: 'Read one', status: 'READ' })];
    renderPage();
    await screen.findByText('Unread one');

    await userEvent.click(screen.getByRole('tab', { name: 'Unread' }));
    await waitFor(() => expect(screen.queryByText('Read one')).not.toBeInTheDocument());
    expect(lastListRequest()).toEqual({ status: 'UNREAD', page: 1, size: 10 });

    await userEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(await screen.findByText('Read one')).toBeInTheDocument();
    expect(lastListRequest()).toEqual({ status: 'READ', page: 1, size: 10 });
  });

  it('paginates ten per page using the total returned by the API', async () => {
    store = manyNotifications(25);
    renderPage();
    await screen.findByText('Notification 1');

    expect(screen.getByText('25 notifications')).toBeInTheDocument();
    expect(listRequests[0]).toEqual({ status: null, page: 1, size: 10 });
    expect(screen.queryByText('Notification 11')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTitle('3'));

    expect(await screen.findByText('Notification 21')).toBeInTheDocument();
    expect(lastListRequest()).toEqual({ status: null, page: 3, size: 10 });
  });

  it('opens the drawer with the full body, type, time and related object', async () => {
    const longContent = 'Full body'.repeat(30);
    store = [notification({
      id: 7,
      title: 'Dispatch failed',
      content: longContent,
      type: 'DISPATCH_ALERT',
      refType: 'WORKITEM',
      refId: 42,
      status: 'READ',
    })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);

    expect(await screen.findByText('Notification details')).toBeInTheDocument();
    expect(screen.getByText(longContent)).toBeInTheDocument();
    // The inline type Tag and the drawer both show the same type text, so scope the assertion to the drawer
    expect(within(screen.getByRole('dialog')).getByText('DISPATCH_ALERT')).toBeInTheDocument();
    expect(screen.getByText('Work item #42')).toBeInTheDocument();
  });

  it('omits the related object when the notification has none', async () => {
    store = [notification({ id: 11, refType: null, refId: null, status: 'READ' })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('Related object')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('—')).not.toBeInTheDocument();
  });

  it('auto-marks an unread notification as read when its drawer opens', async () => {
    store = [notification({ id: 7, title: 'Unread one', status: 'UNREAD' })];
    const { container } = renderPage();
    await screen.findByText('Unread one');
    expect(within(rows(container)[0]).getByText('Unread')).toBeInTheDocument();

    await openDetailByAction(container);

    await waitFor(() => expect(readCalls).toEqual([7]));
    // The drawer stays open showing the snapshot from when it opened; the unread marker in the list disappears
    expect(screen.getByText('Notification details')).toBeInTheDocument();
    await waitFor(() => expect(within(rows(container)[0]).queryByText('Unread')).not.toBeInTheDocument());
  });

  it('does not call mark-read when the opened notification is already read', async () => {
    store = [notification({ id: 8, status: 'READ' })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);

    expect(await screen.findByText('Notification details')).toBeInTheDocument();
    expect(readCalls).toEqual([]);
  });

  it('navigates from Open related item when the notification carries a link', async () => {
    store = [notification({ id: 9, status: 'READ', link: '/workitems/42' })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);
    await userEvent.click(await screen.findByRole('button', { name: 'Open related item' }));

    expect(await screen.findByTestId('workitem-page')).toBeInTheDocument();
  });

  it('hides Open related item when the notification has no link', async () => {
    store = [notification({ id: 10, status: 'READ', link: null })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await userEvent.click(rows(container)[0]);

    expect(await screen.findByText('Notification details')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open related item' })).not.toBeInTheDocument();
  });

  it('jumps straight to the related work item when a linked row is clicked', async () => {
    store = [notification({ id: 21, title: 'Work item progress update', link: '/workitems/42', status: 'UNREAD' })];
    const { container } = renderPage();
    await screen.findByText('Work item progress update');

    await userEvent.click(rows(container)[0]);

    expect(await screen.findByTestId('workitem-page')).toBeInTheDocument();
    // Mark the unread notification read before navigating, so the user doesn't still see an unread badge after returning to the list
    await waitFor(() => expect(readCalls).toEqual([21]));
  });

  it('jumps straight to the access requests tab for member application notifications', async () => {
    store = [notification({
      id: 22,
      type: 'WORKSPACE_ACCESS_REQUEST',
      title: 'New workspace access request',
      content: 'Zhang San requested to join workspace “Project” with the Read-only role.',
      link: '/settings/members?tab=requests&workspaceId=10002',
      refType: 'WORKSPACE_ACCESS_REQUEST',
      refId: 9,
      status: 'READ',
    })];
    const { container } = renderPage();
    await screen.findByText('New workspace access request');

    await userEvent.click(rows(container)[0]);

    expect(await screen.findByTestId('members-page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open related item' })).not.toBeInTheDocument();
  });

  it('keeps the detail drawer instead of jumping for duplicate-intent snapshots', async () => {
    store = [notification({
      id: 23,
      type: 'DUPLICATE_INTENT',
      title: 'Duplicate work item',
      status: 'READ',
      relatedLinks: [
        { kind: 'SUBMITTED', title: 'New work item', url: '/workitems/55?workspaceId=10002' },
        { kind: 'DUPLICATE', title: 'Old work item', url: '/workitems/2?workspaceId=10002' },
      ],
    })];
    const { container } = renderPage();
    // This type's Tag text equals the title, so it appears twice in the row; locate by row
    await screen.findAllByText('Duplicate work item');
    await waitFor(() => expect(rows(container)).toHaveLength(1));

    // With multiple work item targets, the whole row only opens the details so the user can choose; the menu does not offer a "Details" entry that jumps straight to a single link
    await openRowMenu(container);
    expect(screen.queryByRole('menuitem', { name: 'Details' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(rows(container)[0]);

    expect(await screen.findByText('Notification details')).toBeInTheDocument();
    expect(screen.queryByTestId('workitem-page')).not.toBeInTheDocument();
  });

  it('keeps the detail drawer instead of jumping when the notification has no link', async () => {
    store = [notification({ id: 24, title: 'Notification without a link', link: null, status: 'READ' })];
    const { container } = renderPage();
    await screen.findByText('Notification without a link');

    await openRowMenu(container);
    expect(screen.queryByRole('menuitem', { name: 'Details' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(rows(container)[0]);

    expect(await screen.findByText('Notification details')).toBeInTheDocument();
    expect(screen.queryByTestId('workitem-page')).not.toBeInTheDocument();
  });

  it('keeps the current page after the detail modal is closed', async () => {
    store = manyNotifications(25, 'READ');
    const { container } = renderPage();
    await screen.findByText('Notification 1');

    await userEvent.click(screen.getByTitle('2'));
    expect(await screen.findByText('Notification 11')).toBeInTheDocument();

    await openDetailByAction(container);
    expect(await screen.findByText('Notification details')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // After the modal closes, its content still hangs in a portal on body, so scope assertions to the page container
    expect(within(container).getByText('Notification 11')).toBeInTheDocument();
    expect(within(container).getByTitle('2')).toHaveClass('ant-pagination-item-active');
    expect(readCalls).toEqual([]);
  });

  it('keeps the active status tab after the detail modal is closed', async () => {
    store = [notification({ id: 1, title: 'Unread one', status: 'UNREAD' }), notification({ id: 2, title: 'Read one', status: 'READ' })];
    const { container } = renderPage();
    await screen.findByText('Unread one');

    await userEvent.click(screen.getByRole('tab', { name: 'Unread' }));
    await waitFor(() => expect(screen.queryByText('Read one')).not.toBeInTheDocument());

    await openDetailByAction(container);
    expect(await screen.findByText('Notification details')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.getByRole('tab', { name: 'Unread' })).toHaveAttribute('aria-selected', 'true');
    expect(lastListRequest()).toEqual({ status: 'UNREAD', page: 1, size: 10 });
  });

  it('shows Mark as read only on unread rows and refreshes the row and the bell badge', async () => {
    store = [
      notification({ id: 1, title: 'Unread one', status: 'UNREAD' }),
      notification({ id: 2, title: 'Read one', status: 'READ' }),
    ];
    const { container } = renderPage({ withBell: true });
    await screen.findByText('Unread one');

    await openRowMenu(container, 1);
    expect(screen.queryByRole('menuitem', { name: 'Mark as read' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    const callsBefore = unreadCountCalls;
    await clickRowAction(container, 'Mark as read');

    await waitFor(() => expect(readCalls).toEqual([1]));
    await waitFor(() => expect(within(rows(container)[0]).queryByText('Unread')).not.toBeInTheDocument());
    await waitFor(() => expect(unreadCountCalls).toBeGreaterThan(callsBefore));
  });

  it('does not open the drawer when an action button is clicked', async () => {
    store = [notification({ id: 1, title: 'Unread one', status: 'UNREAD' })];
    const { container } = renderPage();
    await screen.findByText('Unread one');

    await clickRowAction(container, 'Mark as read');

    await waitFor(() => expect(readCalls).toEqual([1]));
    expect(screen.queryByText('Notification details')).not.toBeInTheDocument();
  });

  it('marks everything read and clears every unread marker', async () => {
    store = [
      notification({ id: 1, title: 'Unread one', status: 'UNREAD' }),
      notification({ id: 2, title: 'Unread two', status: 'UNREAD' }),
    ];
    const { container } = renderPage({ withBell: true });
    await screen.findByText('Unread one');
    expect(screen.getByText('2 notifications')).toBeInTheDocument();

    const callsBefore = unreadCountCalls;
    await userEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => expect(readAllCalls).toBe(1));
    await waitFor(() => {
      expect(rows(container).some((row) => within(row).queryByText('Unread') !== null)).toBe(false);
    });
    await waitFor(() => expect(unreadCountCalls).toBeGreaterThan(callsBefore));
  });

  it('asks for confirmation before deleting and keeps the row when cancelled', async () => {
    store = [notification({ id: 1, title: 'Unread one', status: 'UNREAD' })];
    const { container } = renderPage();
    await screen.findByText('Unread one');

    await clickRowAction(container, 'Delete');
    expect(await screen.findByText('Delete this notification?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeInTheDocument();
    // Clicking "Delete" must only pop the second confirmation, not send the delete request directly
    expect(deleteCalls).toEqual([]);

    // antd's auto-spacing only applies to two-character Chinese labels; the English accessible name is plain "Cancel"
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(deleteCalls).toEqual([]);
    expect(within(rows(container)[0]).getByText('Unread one')).toBeInTheDocument();
  });

  it('deletes after confirmation and refreshes the list total and the bell badge', async () => {
    store = [
      notification({ id: 1, title: 'Unread one', status: 'UNREAD' }),
      notification({ id: 2, title: 'Read one', status: 'READ' }),
    ];
    const { container } = renderPage({ withBell: true });
    await screen.findByText('Unread one');
    expect(screen.getByText('2 notifications')).toBeInTheDocument();

    const callsBefore = unreadCountCalls;
    await clickRowAction(container, 'Delete');
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm deletion' }));

    await waitFor(() => expect(deleteCalls).toEqual([1]));
    expect(await screen.findByText('1 notifications')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Unread one')).not.toBeInTheDocument());
    await waitFor(() => expect(unreadCountCalls).toBeGreaterThan(callsBefore));
  });

  it('shows the empty state when the current filter has no notification', async () => {
    store = [];
    renderPage();

    expect(await screen.findByText('No notifications')).toBeInTheDocument();
  });

  it('shows a loading indicator while the list request is in flight', async () => {
    store = [notification({ id: 1, title: 'Unread one' })];
    let release: () => void = () => {};
    server.use(
      http.get('/api/notifications', async () => {
        await new Promise<void>((resolve) => { release = resolve; });
        return ok({ items: store, total: store.length });
      }),
    );
    const { container } = renderPage();

    await waitFor(() => expect(container.querySelector('.ant-spin-spinning')).not.toBeNull());

    release();
    expect(await screen.findByText('Unread one')).toBeInTheDocument();
  });

  it('shows the failure reason with a retry action when the list request fails', async () => {
    server.use(
      http.get('/api/notifications', () => HttpResponse.json({
        success: false, code: '10500', message: 'Service temporarily unavailable', traceId: null, data: null,
      })),
    );
    renderPage();

    expect(await screen.findByText('Failed to load notifications')).toBeInTheDocument();
    expect(screen.getByText('Service temporarily unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  // CR-1: after the only row on the last page is deleted, total shrinks and controlled Pagination won't roll back on its own; the page number must clamp to the last page
  it('falls back to the previous page after the only row on the last page is deleted', async () => {
    store = manyNotifications(21);
    const { container } = renderPage();
    await screen.findByText('Notification 1');

    await userEvent.click(screen.getByTitle('3'));
    expect(await screen.findByText('Notification 21')).toBeInTheDocument();
    expect(rows(container)).toHaveLength(1);

    await clickRowAction(container, 'Delete');
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm deletion' }));

    await waitFor(() => expect(deleteCalls).toEqual([21]));
    expect(await screen.findByText('20 notifications')).toBeInTheDocument();
    await waitFor(() => expect(within(container).getByTitle('2')).toHaveClass('ant-pagination-item-active'));
    // After falling back, page 2's data must actually be fetched, instead of leaving a fake empty state with "No notifications" and "20 notifications" on screen together
    expect(await screen.findByText('Notification 11')).toBeInTheDocument();
    expect(within(container).queryByText('No notifications')).not.toBeInTheDocument();
    expect(lastListRequest()).toEqual({ status: null, page: 2, size: 10 });
  });

  // CR-1: on the "Unread" tab, the only row on the last page leaves the filter after being auto-read; total shrinks the same way and the page number must fall back
  it('falls back to the first page when the last unread row on the current page is auto-read', async () => {
    store = manyNotifications(11, 'UNREAD');
    const { container } = renderPage();
    await screen.findByText('Notification 1');

    await userEvent.click(screen.getByRole('tab', { name: 'Unread' }));
    await waitFor(() => expect(lastListRequest()).toEqual({ status: 'UNREAD', page: 1, size: 10 }));
    await waitFor(() => expect(rows(container)).toHaveLength(10));

    await userEvent.click(screen.getByTitle('2'));
    expect(await screen.findByText('Notification 11')).toBeInTheDocument();
    expect(lastListRequest()).toEqual({ status: 'UNREAD', page: 2, size: 10 });

    await openDetailByAction(container);

    await waitFor(() => expect(readCalls).toEqual([11]));
    expect(await screen.findByText('10 notifications')).toBeInTheDocument();
    await waitFor(() => expect(within(container).getByTitle('1')).toHaveClass('ant-pagination-item-active'));
    expect(within(container).getByText('Notification 1')).toBeInTheDocument();
    expect(within(container).queryByText('No notifications')).not.toBeInTheDocument();
    // The modal must not go empty because the row left the filter; it still shows the snapshot from when it opened
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(lastListRequest()).toEqual({ status: 'UNREAD', page: 1, size: 10 });
  });

  // The CR-1 clamp must not knock the page back to page 1 while a request is in flight (data empty, total temporarily 0)
  it('does not rewind the page while its own request is still in flight', async () => {
    store = manyNotifications(25);
    const { container } = renderPage();
    await screen.findByText('Notification 1');

    let release: () => void = () => {};
    server.use(
      http.get('/api/notifications', async ({ request }) => {
        const url = new URL(request.url);
        const status = url.searchParams.get('status');
        const page = Number(url.searchParams.get('page') ?? '1');
        const size = Number(url.searchParams.get('size') ?? '10');
        listRequests.push({ status, page, size });
        if (page === 3) {
          await new Promise<void>((resolve) => { release = resolve; });
        }
        const filtered = status ? store.filter((n) => n.status === status) : store;
        return ok({ items: filtered.slice((page - 1) * size, page * size), total: filtered.length });
      }),
    );

    await userEvent.click(screen.getByTitle('3'));

    await waitFor(() => expect(lastListRequest()).toEqual({ status: null, page: 3, size: 10 }));
    await waitFor(() => expect(container.querySelector('.ant-spin-spinning')).not.toBeNull());
    expect(listRequests.filter((request) => request.page === 1)).toHaveLength(1);

    release();

    expect(await screen.findByText('Notification 21')).toBeInTheDocument();
    expect(within(container).getByTitle('3')).toHaveClass('ant-pagination-item-active');
    // Only the initial first-page request is allowed throughout; the clamp must not cause jitter
    expect(listRequests.filter((request) => request.page === 1)).toHaveLength(1);
    expect(lastListRequest()).toEqual({ status: null, page: 3, size: 10 });
  });

  // NB-1: the details are now a centered modal; the width no longer fixedly fills the right side and won't overflow narrow viewports
  it('renders the detail in a centered modal with a scrollable body', async () => {
    store = [notification({ id: 12, status: 'READ' })];
    const { container, baseElement } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);
    expect(await screen.findByText('Notification details')).toBeInTheDocument();

    const modal = baseElement.querySelector('.ant-modal') as HTMLElement;
    expect(modal).not.toBeNull();
    expect(modal.closest('.ant-modal-centered')).not.toBeNull();
    // The body scrolls independently (max-height 80vh comes from the stylesheet; jsdom doesn't load CSS, so only the structure is asserted here)
    expect(baseElement.querySelector('.ntf-detail-modal .ant-modal-body')).not.toBeNull();
  });

  // NB-2: the confirm button must be disabled while the delete request is in flight, otherwise a second click hits the backend's 0-row branch and pops "Failed to delete notification"
  it('disables the delete confirmation while the delete request is in flight', async () => {
    store = [notification({ id: 1, title: 'Unread one', status: 'UNREAD' })];
    let release: () => void = () => {};
    server.use(
      http.delete('/api/notifications/:id', async ({ params }) => {
        const id = Number(params.id);
        deleteCalls.push(id);
        await new Promise<void>((resolve) => { release = resolve; });
        store = store.filter((n) => n.id !== id);
        return ok(null);
      }),
    );
    const { container } = renderPage();
    await screen.findByText('Unread one');

    await clickRowAction(container, 'Delete');
    await userEvent.click(await screen.findByRole('button', { name: /Confirm deletion/ }));

    await waitFor(() => expect(deleteCalls).toEqual([1]));
    // While the request is in flight, the confirm bubble stays open with the confirm button disabled; the inline "···" is also disabled, so delete cannot be triggered again from the menu.
    await waitFor(() => expect(screen.getByRole('button', { name: /Confirm deletion/ })).toBeDisabled());
    expect(within(rows(container)[0]).getByRole('button', { name: 'More actions' })).toBeDisabled();

    release();
    await waitFor(() => expect(screen.queryByText('Unread one')).not.toBeInTheDocument());
    // Only one delete request is allowed throughout, so there is no second "Failed to delete notification" popup after hitting NOT_FOUND
    expect(deleteCalls).toEqual([1]);
    expect(screen.queryByText('Failed to delete notification')).not.toBeInTheDocument();
  });

  // NB-2: mark-read must likewise be disabled while its request is in flight, so repeated clicks don't send duplicate requests
  it('disables Mark as read while the mark-read request is in flight', async () => {
    store = [notification({ id: 1, title: 'Unread one', status: 'UNREAD' })];
    let release: () => void = () => {};
    server.use(
      http.post('/api/notifications/:id/read', async ({ params }) => {
        const id = Number(params.id);
        readCalls.push(id);
        await new Promise<void>((resolve) => { release = resolve; });
        const target = store.find((n) => n.id === id);
        if (target) target.status = 'READ';
        return ok(null);
      }),
    );
    const { container } = renderPage();
    await screen.findByText('Unread one');

    await clickRowAction(container, 'Mark as read');

    await waitFor(() => expect(readCalls).toEqual([1]));
    // The menu item is disabled while the request is in flight; reopening the menu cannot trigger the same action again
    await openRowMenu(container);
    expect(await screen.findByRole('menuitem', { name: 'Mark as read' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('{Escape}');
    expect(readCalls).toEqual([1]);

    release();
    await waitFor(() => expect(within(rows(container)[0]).queryByText('Unread')).not.toBeInTheDocument());
    expect(readCalls).toEqual([1]);
  });

  it('opens submitted and duplicate titles in new tabs', async () => {
    store = [notification({
      id: 7,
      type: 'DUPLICATE_INTENT',
      title: 'Potential duplicate work item',
      content: 'Plain text summary',
      relatedLinks: [
        { kind: 'SUBMITTED', title: 'New work item [draft]', url: '/workitems/55?workspaceId=10002' },
        { kind: 'DUPLICATE', title: 'Old work item', url: '/workitems/2?workspaceId=10002' },
      ],
    })];
    const { container } = renderPage();
    await screen.findByText('Potential duplicate work item');

    await userEvent.click(rows(container)[0]);

    const submitted = await screen.findByRole('link', { name: 'New work item [draft]' });
    const duplicate = screen.getByRole('link', { name: 'Old work item' });
    for (const link of [submitted, duplicate]) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(submitted).toHaveAttribute('href', '/workitems/55?workspaceId=10002');
    expect(duplicate).toHaveAttribute('href', '/workitems/2?workspaceId=10002');
    expect(screen.getByText('Submitted work item')).toBeInTheDocument();
    expect(screen.getByText('Existing duplicate work items')).toBeInTheDocument();
    // With a complete snapshot, titles are rendered as links and the plain-text summary is not rendered again.
    expect(within(screen.getByRole('dialog')).queryByText('Plain text summary')).not.toBeInTheDocument();
  });

  it('keeps legacy duplicate notifications as plain text without link groups', async () => {
    store = [notification({
      id: 12,
      type: 'DUPLICATE_INTENT',
      content: 'Legacy notification plain-text body',
      status: 'READ',
      relatedLinks: null,
    })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Legacy notification plain-text body')).toBeInTheDocument();
    expect(screen.queryByText('Existing duplicate work items')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Old work item' })).not.toBeInTheDocument();
  });

  it('ignores duplicate links whose title is blank', async () => {
    store = [notification({
      id: 13,
      type: 'DUPLICATE_INTENT',
      content: 'Blank-title snapshot body',
      status: 'READ',
      relatedLinks: [
        { kind: 'SUBMITTED', title: 'New work item', url: '/workitems/55?workspaceId=10002' },
        { kind: 'DUPLICATE', title: '   ', url: '/workitems/2?workspaceId=10002' },
      ],
    })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Blank-title snapshot body')).toBeInTheDocument();
    expect(screen.queryByText('Existing duplicate work items')).not.toBeInTheDocument();
  });

  it('ignores duplicate links that do not point at a workitem', async () => {
    store = [notification({
      id: 14,
      type: 'DUPLICATE_INTENT',
      content: 'Unsafe-link body',
      status: 'READ',
      relatedLinks: [
        { kind: 'SUBMITTED', title: 'New work item', url: '/workitems/55?workspaceId=10002' },
        { kind: 'DUPLICATE', title: 'Old work item', url: 'javascript:alert(1)' },
      ],
    })];
    const { container } = renderPage();
    await screen.findByText('Dispatch failed');

    await openDetailByAction(container);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Unsafe-link body')).toBeInTheDocument();
    expect(screen.queryByText('Existing duplicate work items')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'New work item' })).not.toBeInTheDocument();
  });

  it('localizes duplicate link group labels', async () => {
    store = [notification({
      id: 15,
      type: 'DUPLICATE_INTENT',
      title: 'Potential duplicate work item',
      content: 'Plain text summary',
      status: 'READ',
      relatedLinks: [
        { kind: 'SUBMITTED', title: 'New work item [draft]', url: '/workitems/55?workspaceId=10002' },
        { kind: 'DUPLICATE', title: 'Old work item', url: '/workitems/2?workspaceId=10002' },
      ],
    })];
    const { container } = renderPage();
    await screen.findByText('Potential duplicate work item');
    await switchLanguage('en-US');

    await userEvent.click(rows(container)[0]);

    expect(await screen.findByText('Submitted work item')).toBeInTheDocument();
    expect(screen.getByText('Existing duplicate work items')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'New work item [draft]' })).toHaveAttribute('target', '_blank');
  });
});

const switchLanguage = (locale: string) => act(async () => { await i18n.changeLanguage(locale); });
afterEach(async () => { vi.restoreAllMocks(); message.destroy(); await i18n.changeLanguage('zh-CN'); });
it('keeps both history languages, current page and drawer while translating known codes without rereading', async () => {
  store = manyNotifications(11, 'READ');
  store[0] = notification({ title: 'Historical title<img src=x>', content: 'Historical body<img src=x>', status: 'READ', type: 'WORKITEM_ASSIGNED' });
  store[10] = notification({ id: 11, title: 'Past English title', content: 'Past English body <b>raw</b>', status: 'READ', type: 'SCHEDULED_TASK_RUN_FAILED' });
  const { container } = renderPage(); await screen.findByText('Historical title<img src=x>');
  await switchLanguage('en-US'); expect(screen.getByRole('heading', { name: 'Notification center' })).toBeInTheDocument();
  expect(screen.getByText('Historical body<img src=x>')).toBeInTheDocument(); expect(screen.getByText('11 notifications')).toBeInTheDocument();
  expect(within(rows(container)[0]).getByText(new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date('2026-09-01T10:00:00.000Z')))).toBeInTheDocument();
  await userEvent.click(screen.getByTitle('2')); await screen.findByText('Past English title');
  await openDetailByAction(container); await screen.findByText('Notification details');
  expect(within(screen.getByRole('dialog')).getByText('Scheduled task run failed')).toBeInTheDocument(); expect(screen.getByText('Work item #42')).toBeInTheDocument();
  const body = within(screen.getByRole('dialog')).getByText('Past English body <b>raw</b>'); const calls = listRequests.length;
  expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  await switchLanguage('zh-CN'); expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  expect(within(screen.getByRole('dialog')).getByText('Scheduled task run failed')).toBeInTheDocument(); expect(screen.getByText('Work item #42')).toBeInTheDocument();
  expect(within(screen.getByRole('dialog')).getByText('Past English body <b>raw</b>')).toBe(body); expect(within(container).getByTitle('2')).toHaveClass('ant-pagination-item-active');
  expect(listRequests).toHaveLength(calls); expect(readCalls).toEqual([]); expect(document.querySelector('b')).toBeNull();
});
it('retains an unread snapshot and pending delete while completion feedback uses the latest locale', async () => {
  store = [notification({ title: 'raw held', content: null, type: 'future.type', refType: 'future.ref' })];
  let release!: () => void;
  server.use(http.delete('/api/notifications/:id', async () => { await new Promise<void>(resolve => { release = resolve; }); return HttpResponse.json({ success: false, code: '10500', message: '', data: null }); }));
  const error = vi.spyOn(message, 'error').mockImplementation(() => undefined as unknown as ReturnType<typeof message.error>);
  const { container } = renderPage(); await screen.findByText('raw held'); await userEvent.click(screen.getByRole('tab', { name: 'Unread' }));
  await waitFor(() => expect(lastListRequest().status).toBe('UNREAD')); await openDetailByAction(container); await waitFor(() => expect(readCalls).toEqual([1]));
  await waitFor(() => expect(rows(container)).toHaveLength(0)); await switchLanguage('en-US');
  expect(screen.getByRole('tab', { name: 'Unread' })).toHaveAttribute('aria-selected', 'true'); expect(screen.getByText('No body')).toBeInTheDocument();
  expect(screen.getByText('future.type')).toBeInTheDocument(); expect(screen.getByText('future.ref #42')).toBeInTheDocument(); expect(readCalls).toEqual([1]);
  await userEvent.click(screen.getByRole('button', { name: 'Close' })); await userEvent.click(screen.getByRole('tab', { name: 'All' })); await waitFor(() => expect(rows(container)).toHaveLength(1));
  await clickRowAction(container, 'Delete'); await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' })); await waitFor(() => expect(release).toBeDefined());
  await switchLanguage('zh-CN'); expect(screen.getByRole('button', { name: 'Confirm deletion' })).toBeDisabled(); await act(async () => { release(); }); await waitFor(() => expect(error).toHaveBeenCalledWith('Failed to delete notification'));
});
it('resolves zero count during pending loading and singular totals in English', async () => {
  let release!: () => void; server.use(http.get('/api/notifications', async () => { await new Promise<void>(resolve => { release = resolve; }); return ok({ items: [notification({ status: 'READ' })], total: 1 }); }));
  renderPage(); await waitFor(() => expect(release).toBeDefined()); await switchLanguage('en-US'); expect(screen.getByText('0 notifications')).toBeInTheDocument();
  await act(async () => { release(); }); expect(await screen.findByText('1 notification')).toBeInTheDocument();
});

it('keeps notification error details raw and its icon decorative in both languages', async () => {
  const rawError = 'raw failure <b>kept</b>';
  server.use(http.get('/api/notifications', () => HttpResponse.json({ success: false, code: '10500', message: rawError, data: null })));
  renderPage();
  await screen.findByText(rawError);
  for (const locale of ['zh-CN', 'en-US']) {
    await switchLanguage(locale);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(rawError);
    expect(alert).toHaveTextContent('Failed to load notifications');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toBeEnabled();
    expect.soft(within(alert).queryByRole('img')).not.toBeInTheDocument();
  }
});
it('keeps the open deletion confirmation decorative and cancellable in both languages', async () => {
  store = [notification({ title: 'raw history', status: 'READ' })];
  const { container } = renderPage();
  await screen.findByText('raw history');
  await clickRowAction(container, 'Delete');
  const popup = await screen.findByRole('tooltip');
  for (const locale of ['zh-CN', 'en-US']) {
    await switchLanguage(locale);
    expect(popup).toHaveTextContent('Delete this notification?');
    expect(popup).toHaveTextContent('Deletion cannot be undone');
    expect(within(popup).getByRole('button', { name: 'Confirm deletion' })).toBeEnabled();
    expect.soft(within(popup).queryByRole('img')).not.toBeInTheDocument();
  }
  await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByText('raw history')).toBeInTheDocument();
  expect(deleteCalls).toEqual([]); expect(readCalls).toEqual([]); expect(listRequests).toHaveLength(1);
});

describe('browser notification entry', () => {
  it('shows the current permission state and only asks after a click', async () => {
    renderPage();

    expect(await screen.findByText('Not requested yet. Click to ask your browser.')).toBeInTheDocument();
    expect(browserNotification.requestBrowserNotificationPermission).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Enable browser notifications' }));

    await waitFor(() => expect(browserNotification.requestBrowserNotificationPermission).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Notifications are allowed in this browser.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enable browser notifications' })).not.toBeInTheDocument();
  });

  it('does not prompt again when permission was denied', async () => {
    browserNotification.getBrowserNotificationPermission.mockReturnValue('denied');
    renderPage();

    expect(await screen.findByText('Notifications are blocked. Change this in your browser site settings.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enable browser notifications' })).not.toBeInTheDocument();
  });

  it('explains an environment without browser notification support', async () => {
    browserNotification.getBrowserNotificationPermission.mockReturnValue('unsupported');
    renderPage();

    expect(await screen.findByText(/Browser notifications are unavailable here/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enable browser notifications' })).not.toBeInTheDocument();
  });
});

describe('notification deep link', () => {
  it('parses only positive safe integers', () => {
    expect(parseNotificationDeepLink('99')).toBe(99);
    expect(parseNotificationDeepLink(null)).toBeNull();
    expect(parseNotificationDeepLink('abc')).toBeNull();
    expect(parseNotificationDeepLink('0')).toBeNull();
    expect(parseNotificationDeepLink('-1')).toBeNull();
    expect(parseNotificationDeepLink('1.5')).toBeNull();
  });

  it('opens a notification outside the current page and marks it read', async () => {
    detailStore.set(99, notification({ id: 99, title: 'Notification outside the current page', content: 'Body outside the current page', status: 'UNREAD' }));
    renderPage({ initialEntries: ['/notifications?notificationId=99'] });

    expect(await screen.findByText('Notification outside the current page')).toBeInTheDocument();
    await waitFor(() => expect(readCalls).toContain(99));
    // Marking read invalidates the ['notifications'] prefix, so the detail query fetches again; the first request must be for the deep-link ID.
    expect(detailRequests[0]).toBe(99);
  });

  it('never requests a malformed deep-link id', async () => {
    renderPage({ initialEntries: ['/notifications?notificationId=abc'] });

    await screen.findByRole('tab', { name: 'All' });
    expect(detailRequests).toEqual([]);
  });

  it('reports a deleted or foreign notification without marking it read', async () => {
    renderPage({ initialEntries: ['/notifications?notificationId=404'] });

    expect(await screen.findByText('This notification no longer exists')).toBeInTheDocument();
    expect(readCalls).toEqual([]);
  });

  it('offers a retry when the deep-link read fails and opens after success', async () => {
    detailFailures = 1;
    detailStore.set(99, notification({ id: 99, title: 'Visible after retry', status: 'READ' }));
    renderPage({ initialEntries: ['/notifications?notificationId=99'] });

    expect(await screen.findByText('Could not load the notification details')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Visible after retry')).toBeInTheDocument();
  });
});
