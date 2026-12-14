import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { ChangePasswordPanel } from './ChangePasswordPanel';

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ChangePasswordPanel />
    </QueryClientProvider>,
  );
}

describe('ChangePasswordPanel', () => {
  it('renders password form fields', async () => {
    renderPanel();
    expect(await screen.findByPlaceholderText('Enter your current password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter a new password')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter the new password again')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change password' })).toBeInTheDocument();
  });

  it('shows validation error when passwords do not match', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.type(screen.getByPlaceholderText('Enter your current password'), 'oldPass1');
    await user.type(screen.getByPlaceholderText('Enter a new password'), 'newPass1');
    await user.type(screen.getByPlaceholderText('Enter the new password again'), 'different');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  });

  it('submits successfully with valid data', async () => {
    const user = userEvent.setup();
    server.use(
      http.put('/api/users/me/password', async ({ request }) => {
        const body = (await request.json()) as Record<string, string>;
        if (body.oldPassword === 'oldPass1' && body.newPassword === 'newPass123') {
          return HttpResponse.json({
            success: true, code: '0', message: '', traceId: null, data: null,
          });
        }
        return HttpResponse.json({
          success: false, code: '10401', message: 'Incorrect old password.', traceId: null, data: null,
        }, { status: 200 });
      }),
    );

    renderPanel();

    await user.type(screen.getByPlaceholderText('Enter your current password'), 'oldPass1');
    await user.type(screen.getByPlaceholderText('Enter a new password'), 'newPass123');
    await user.type(screen.getByPlaceholderText('Enter the new password again'), 'newPass123');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('Your password has been changed. Sign in with your new password.')).toBeInTheDocument();
  });

  it('shows error when old password is wrong', async () => {
    const user = userEvent.setup();
    server.use(
      http.put('/api/users/me/password', () => HttpResponse.json({
        success: false, code: '10401', message: 'Incorrect old password.', traceId: null, data: null,
      })),
    );

    renderPanel();

    await user.type(screen.getByPlaceholderText('Enter your current password'), 'wrongOld');
    await user.type(screen.getByPlaceholderText('Enter a new password'), 'newPass123');
    await user.type(screen.getByPlaceholderText('Enter the new password again'), 'newPass123');
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    await waitFor(() => {
      expect(document.querySelector('.ant-message-error')).toBeTruthy();
    }, { timeout: 3000 });
    expect((screen.getByPlaceholderText('Enter your current password') as HTMLInputElement).value).toBe('wrongOld');
  });
});
