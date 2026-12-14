import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { BasicProfilePanel } from './BasicProfilePanel';
import { i18n } from '@/shared/i18n';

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

function profilePayload(data: unknown) {
  return { success: true, code: '0', message: '', traceId: null, data };
}

function profile(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    username: 'alice',
    nickname: 'Alice',
    email: 'alice@example.com',
    phone: '+86 138-0000-0000',
    ...overrides,
  };
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <BasicProfilePanel />
    </QueryClientProvider>,
  );
  return { queryClient, ...utils };
}

describe('BasicProfilePanel', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    successMock.mockClear();
    errorMock.mockClear();
    useAuthStore.getState().clear();
    useAuthStore.getState().setTokens('test-access', 'test-refresh');
    useAuthStore.getState().setUser({
      id: 1,
      username: 'alice',
      nickname: 'Old nickname',
      email: 'old@example.com',
      isAdmin: true,
    });
    server.use(
      http.get('/api/users/me/profile', () => HttpResponse.json(profilePayload(profile()))),
    );
  });

  it('renders readonly username and editable profile fields from the server', async () => {
    renderPanel();

    expect(await screen.findByText('alice · alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('Your username is your sign-in ID and cannot be changed.')).toBeInTheDocument();
    expect(screen.getByLabelText('Nickname')).toHaveValue('Alice');
    expect(screen.getByLabelText('Email')).toHaveValue('alice@example.com');
    expect(screen.getByLabelText('Phone number')).toHaveValue('+86 138-0000-0000');
  });

  it('disables save until the form is dirty and keeps it disabled while loading', async () => {
    renderPanel();

    const saveButton = screen.getByRole('button', { name: /Save changes/ });
    expect(saveButton).toBeDisabled();

    await waitFor(() => expect(screen.getByLabelText('Nickname')).toHaveValue('Alice'));
    expect(saveButton).toBeDisabled();
    expect(screen.getByText('No changes')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Nickname'), '!');
    await waitFor(() => expect(saveButton).toBeEnabled());
  });

  it('rejects a blank nickname without calling the api', async () => {
    renderPanel();

    const nicknameInput = await screen.findByLabelText('Nickname');
    await waitFor(() => expect(nicknameInput).not.toBeDisabled());
    await userEvent.clear(nicknameInput);
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));

    expect(await screen.findByText('Enter a nickname')).toBeInTheDocument();
    expect(errorMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid email without calling the api', async () => {
    renderPanel();

    const emailInput = await screen.findByLabelText('Email');
    await waitFor(() => expect(emailInput).not.toBeDisabled());
    await userEvent.clear(emailInput);
    await userEvent.type(emailInput, 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));

    expect(await screen.findByText('Invalid email address')).toBeInTheDocument();
    expect(errorMock).not.toHaveBeenCalled();
  });

  it.each([
    ['zh-CN', '', 'Enter your email address'],
    ['zh-CN', '   ', 'Enter your email address'],
    ['en-US', '', 'Enter your email address'],
    ['en-US', '   ', 'Enter your email address'],
  ])('requires a nonblank email before saving (%s, %j)', async (locale, value, expected) => {
    const previous = i18n.language;
    let updates = 0;
    server.use(
      http.get('/api/auth/email-verification/policy', () => HttpResponse.json(profilePayload({
        verificationEnabled: false, suffixRestrictionEnabled: false, allowedSuffixes: [],
        codeLength: 6, codeTtlSeconds: 600, resendIntervalSeconds: 60, maxAttempts: 5,
      }))),
      http.put('/api/users/me/profile', () => { updates += 1; return HttpResponse.json(profilePayload(profile())); }),
    );
    try {
      await i18n.changeLanguage(locale);
      renderPanel();
      const email = await screen.findByDisplayValue('alice@example.com');
      await waitFor(() => expect(email).toBeEnabled());
      await userEvent.clear(email);
      if (value) await userEvent.type(email, value);
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(await screen.findByText(expected)).toBeInTheDocument();
      expect(updates).toBe(0);
    } finally {
      await i18n.changeLanguage(previous);
    }
  });

  it('rejects a phone with letters without calling the api', async () => {
    renderPanel();

    const phoneInput = await screen.findByLabelText('Phone number');
    await waitFor(() => expect(phoneInput).not.toBeDisabled());
    await userEvent.clear(phoneInput);
    await userEvent.type(phoneInput, '13800abc');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));

    expect(await screen.findByText(/Use only digits, spaces and hyphens/)).toBeInTheDocument();
    expect(errorMock).not.toHaveBeenCalled();
  });

  it('saves trimmed values and refreshes the form and the user cache on success', async () => {
    let savedBody: Record<string, unknown> | null = null;
    server.use(
      http.put('/api/users/me/profile', async ({ request }) => {
        savedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json(profilePayload(profile({
          nickname: 'New nickname',
          email: 'new@example.com',
          phone: '+44 20 7946-0958',
        })));
      }),
    );

    renderPanel();

    const nicknameInput = await screen.findByLabelText('Nickname');
    await waitFor(() => expect(nicknameInput).not.toBeDisabled());
    await userEvent.clear(nicknameInput);
    await userEvent.type(nicknameInput, '  New nickname  ');
    await userEvent.clear(screen.getByLabelText('Email'));
    await userEvent.type(screen.getByLabelText('Email'), 'new@example.com');
    await userEvent.clear(screen.getByLabelText('Phone number'));
    await userEvent.type(screen.getByLabelText('Phone number'), '+44 20 7946-0958');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));

    await waitFor(() => {
      expect(savedBody).toEqual({
        nickname: 'New nickname',
        email: 'new@example.com',
        phone: '+44 20 7946-0958',
      });
      expect(successMock).toHaveBeenCalledWith('Basic information saved');
    });
    await waitFor(() => expect(screen.getByLabelText('Nickname')).toHaveValue('New nickname'));

    const user = useAuthStore.getState().user;
    expect(user).toMatchObject({
      id: 1,
      username: 'alice',
      nickname: 'New nickname',
      email: 'new@example.com',
      phone: '+44 20 7946-0958',
      isAdmin: true,
    });
    expect(useAuthStore.getState().accessToken).toBe('test-access');
    expect(useAuthStore.getState().refreshToken).toBe('test-refresh');
  });

  it('keeps user input and shows the server reason when the email is taken', async () => {
    server.use(
      http.put('/api/users/me/profile', () => HttpResponse.json({
        success: false,
        code: '10409',
        message: 'Email is already in use.',
        traceId: null,
        data: null,
      })),
    );

    renderPanel();

    const nicknameInput = await screen.findByLabelText('Nickname');
    await waitFor(() => expect(nicknameInput).not.toBeDisabled());
    await userEvent.clear(nicknameInput);
    await userEvent.type(nicknameInput, 'New nickname');
    await userEvent.clear(screen.getByLabelText('Email'));
    await userEvent.type(screen.getByLabelText('Email'), 'taken@example.com');
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));

    await waitFor(() => expect(errorMock).toHaveBeenCalledWith('Email is already in use.'));
    expect(screen.getByLabelText('Nickname')).toHaveValue('New nickname');
    expect(screen.getByLabelText('Email')).toHaveValue('taken@example.com');
    expect(useAuthStore.getState().user?.nickname).toBe('Old nickname');
  });

  it('shows a load error with retry and recovers after retry', async () => {
    let failures = 0;
    server.use(
      http.get('/api/users/me/profile', () => {
        failures += 1;
        if (failures === 1) {
          return HttpResponse.json({
            success: false,
            code: '10000',
            message: 'Service temporarily unavailable',
            traceId: null,
            data: null,
          });
        }
        return HttpResponse.json(profilePayload(profile()));
      }),
    );

    renderPanel();

    expect(await screen.findByText('Failed to load basic information')).toBeInTheDocument();
    expect(screen.getByText('Service temporarily unavailable')).toBeInTheDocument();
    // A failed load must not be presented as an empty profile overwriting the account.
    expect(useAuthStore.getState().user?.nickname).toBe('Old nickname');

    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));

    await waitFor(() => expect(screen.getByLabelText('Nickname')).toHaveValue('Alice'));
  });

  it('clears the optional phone while retaining the required email', async () => {
    let savedBody: Record<string, unknown> | null = null;
    server.use(
      http.put('/api/users/me/profile', async ({ request }) => {
        savedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json(profilePayload(profile({
          nickname: 'Alice',
          phone: null,
        })));
      }),
    );

    renderPanel();

    const nicknameInput = await screen.findByLabelText('Nickname');
    await waitFor(() => expect(nicknameInput).not.toBeDisabled());
    await userEvent.clear(screen.getByLabelText('Phone number'));
    await userEvent.click(screen.getByRole('button', { name: /Save changes/ }));

    await waitFor(() => {
      expect(savedBody).toEqual({ nickname: 'Alice', email: 'alice@example.com', phone: '' });
      expect(successMock).toHaveBeenCalledWith('Basic information saved');
    });
    await waitFor(() => {
      expect(useAuthStore.getState().user?.email).toBe('alice@example.com');
      expect(useAuthStore.getState().user?.phone).toBeNull();
    });
  });
});
