import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { AxiosResponse } from 'axios';
import { server } from '@/test/mocks/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NotificationBell } from './NotificationBell';
import { apiClient } from '@/shared/api/client';

function renderBell(fetchUnread = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<NotificationBell fetchUnread={fetchUnread} />} />
          <Route path="/notifications" element={<div data-testid="notifications-page">notifications page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockUnreadCount(count: number) {
  server.use(
    http.get('/api/notifications/unread-count', () =>
      HttpResponse.json({ success: true, code: '0', message: '', data: count })),
  );
}

describe('NotificationBell', () => {
  it('keeps the help header notification action without requesting or polling workspace data', async () => {
    vi.useFakeTimers();
    try {
      const get = vi.spyOn(apiClient, 'get');
      renderBell(false);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
      expect(get).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
  it('renders an accessible notification action', () => {
    renderBell(false);
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('shows the unread dot when there are unread notifications', async () => {
    mockUnreadCount(3);
    const { container } = renderBell();
    await waitFor(() => expect(container.querySelector('.aw-bell-dot')).not.toBeNull());
  });

  it('hides the dot when there is nothing unread', async () => {
    let countCalls = 0;
    server.use(
      http.get('/api/notifications/unread-count', () => {
        countCalls += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', data: 0 });
      }),
    );
    const { container } = renderBell();

    // Wait until the endpoint actually returns 0; otherwise "no dot" might just mean the request has not landed yet
    await waitFor(() => expect(countCalls).toBe(1));
    await waitFor(() => expect(container.querySelector('.aw-bell-dot')).toBeNull());
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('navigates to the notification center when clicked', async () => {
    mockUnreadCount(1);
    const { container } = renderBell();
    await waitFor(() => expect(container.querySelector('.aw-bell-dot')).not.toBeNull());

    await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));

    expect(await screen.findByTestId('notifications-page')).toBeInTheDocument();
  });

  // NB-3: the bell must be a semantically correct, focusable button so keyboard users can reach the notification center.
  // Enter/Space activation is guaranteed by the browser's default behavior for native buttons; jsdom does not implement that default action,
  // so this pins "exposed as a button + focusable + click navigates" instead of simulating key-triggered clicks.
  it('is exposed as a focusable button that opens the notification center', async () => {
    mockUnreadCount(2);
    const { container } = renderBell();
    await waitFor(() => expect(container.querySelector('.aw-bell-dot')).not.toBeNull());

    const bell = screen.getByRole('button', { name: 'Notifications' });
    bell.focus();
    expect(bell).toHaveFocus();

    await userEvent.click(bell);

    expect(await screen.findByTestId('notifications-page')).toBeInTheDocument();
  });

  it('no longer opens a popover with a recent notification list', async () => {
    let listCalls = 0;
    server.use(
      http.get('/api/notifications/unread-count', () =>
        HttpResponse.json({ success: true, code: '0', message: '', data: 1 })),
      http.get('/api/notifications', () => {
        listCalls += 1;
        return HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          data: { items: [], total: 0 },
        });
      }),
    );
    renderBell();
    await waitFor(() => expect(document.querySelector('.aw-bell-dot')).not.toBeNull());

    await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));

    expect(await screen.findByTestId('notifications-page')).toBeInTheDocument();
    expect(screen.queryByText('No notifications')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark all as read/ })).not.toBeInTheDocument();
    expect(listCalls).toBe(0);
  });

  it('keeps polling the unread count every 30 seconds', async () => {
    vi.useFakeTimers();
    try {
      const get = vi.spyOn(apiClient, 'get')
        .mockResolvedValue({ data: 1 } as unknown as AxiosResponse);
      renderBell();
      await act(async () => {});

      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith('/api/notifications/unread-count');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(29_999);
      });
      expect(get).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(get).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});
