import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { AUTH_RETURN_PATH_KEY } from '@/shared/auth/returnPath';
import { SsoCompletePage } from './SsoCompletePage';

function apiOk(data: unknown) {
  return { success: true, code: '0', message: '', traceId: null, data };
}

function apiFail(code: string, message: string) {
  return { success: false, code, message, data: null, traceId: null };
}

function loginPayload(accessToken: string) {
  return {
    userId: 1,
    accessToken,
    refreshToken: `${accessToken}-refresh`,
    user: { id: 1, username: 'alice', nickname: 'Alice', email: 'alice@example.com' },
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="route-probe">{`${location.pathname}${location.search}`}</div>;
}

function renderPage(entry: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/sso/complete" element={<SsoCompletePage />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SsoCompletePage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    window.sessionStorage.clear();
  });

  it('exchanges a one-time ticket for an AW session and enters the workspace list', async () => {
    let exchangedBody: unknown = null;
    server.use(
      http.post('/api/auth/sso/session', async ({ request }) => {
        exchangedBody = await request.json();
        return HttpResponse.json(apiOk(loginPayload('sso-access')));
      }),
    );

    renderPage('/sso/complete?ticket=t-1');

    expect(screen.getByTestId('sso-completing')).toBeInTheDocument();
    expect(screen.getByText('Completing sign-in…')).toBeInTheDocument();

    await waitFor(() => expect(screen.getByTestId('route-probe')).toHaveTextContent('/workspaces'));
    expect(exchangedBody).toEqual({ ticket: 't-1' });
    expect(useAuthStore.getState().accessToken).toBe('sso-access');
    expect(useAuthStore.getState().user?.username).toBe('alice');
  });

  it('returns to the remembered in-site page once the SSO session is established', async () => {
    window.sessionStorage.setItem(AUTH_RETURN_PATH_KEY, '/workitems/42?tab=discussion');
    server.use(
      http.post('/api/auth/sso/session', () => HttpResponse.json(apiOk(loginPayload('sso-return')))),
    );

    renderPage('/sso/complete?ticket=t-2');

    await waitFor(() => {
      expect(screen.getByTestId('route-probe')).toHaveTextContent('/workitems/42?tab=discussion');
    });
  });

  it('returns to the return target carried through the SSO state', async () => {
    server.use(
      http.post('/api/auth/sso/session', () => HttpResponse.json(apiOk(loginPayload('sso-next')))),
    );

    renderPage(`/sso/complete?ticket=t-3&next=${encodeURIComponent('/workitems/42?tab=discussion')}`);

    await waitFor(() => {
      expect(screen.getByTestId('route-probe')).toHaveTextContent('/workitems/42?tab=discussion');
    });
  });

  it('rejects a cross-site next target and falls back to the workspace list', async () => {
    server.use(
      http.post('/api/auth/sso/session', () => HttpResponse.json(apiOk(loginPayload('sso-evil')))),
    );

    renderPage(`/sso/complete?ticket=t-4&next=${encodeURIComponent('https://evil.example.com/steal')}`);

    await waitFor(() => {
      expect(screen.getByTestId('route-probe')).toHaveTextContent('/workspaces');
    });
  });

  it('keeps the pending state until the exchange settles', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    server.use(
      http.post('/api/auth/sso/session', async () => {
        await gate;
        return HttpResponse.json(apiOk(loginPayload('sso-late')));
      }),
    );

    renderPage('/sso/complete?ticket=t-late');

    // Finish the gated request even when a pending-state assertion fails.
    try {
      expect(await screen.findByTestId('sso-completing')).toBeInTheDocument();
      expect(screen.queryByTestId('route-probe')).not.toBeInTheDocument();
      expect(useAuthStore.getState().accessToken).toBeNull();
    } finally {
      release();
    }

    await waitFor(() => expect(useAuthStore.getState().accessToken).toBe('sso-late'));
    expect(screen.getByTestId('route-probe')).toHaveTextContent('/workspaces');
  });

  it('surfaces a ticket exchange rejection without navigating', async () => {
    server.use(
      http.post('/api/auth/sso/session', () => {
        return HttpResponse.json(apiFail('36012', 'The binding request has expired. Start the binding again'), { status: 400 });
      }),
    );

    renderPage('/sso/complete?ticket=used-ticket');

    expect(await screen.findByTestId('sso-error')).toBeInTheDocument();
    expect(screen.getByText('Cannot enter AutoWonder yet')).toBeInTheDocument();
    expect(screen.getByText('The binding request has expired. Start the binding again')).toBeInTheDocument();
    expect(screen.queryByTestId('route-probe')).not.toBeInTheDocument();
    expect(useAuthStore.getState().accessToken).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Back to sign-in' }));
    await waitFor(() => expect(screen.getByTestId('route-probe')).toHaveTextContent('/login'));
  });

  it('explains a same-username identity conflict from the completion error code', async () => {
    renderPage('/sso/complete?error=36018');

    expect(await screen.findByTestId('sso-error')).toBeInTheDocument();
    expect(screen.getByText(/already bound to another enterprise identity/)).toBeInTheDocument();
    expect(screen.queryByTestId('route-probe')).not.toBeInTheDocument();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('keeps the existing session when the exchange rejects with 10401', async () => {
    useAuthStore.getState().setTokens('keep-token', 'keep-refresh');
    useAuthStore.getState().setUser({ id: 1, username: 'alice', nickname: 'Alice', email: 'alice@example.com' });
    server.use(
      http.post('/api/auth/sso/session', () => {
        return HttpResponse.json(apiFail('10401', 'Not signed in or session expired'), { status: 401 });
      }),
    );

    renderPage('/sso/complete?ticket=stale');

    expect(await screen.findByText('Not signed in or session expired')).toBeInTheDocument();
    expect(useAuthStore.getState().accessToken).toBe('keep-token');
    expect(useAuthStore.getState().refreshToken).toBe('keep-refresh');
  });

  it('binds with trimmed credentials when the enterprise identity is not linked yet', async () => {
    let bindBody: unknown = null;
    server.use(
      http.post('/api/auth/sso/bind', async ({ request }) => {
        bindBody = await request.json();
        return HttpResponse.json(apiOk(loginPayload('bound-access')));
      }),
    );

    renderPage('/sso/complete?bind=bt-2');

    expect(screen.getByTestId('sso-bind')).toBeInTheDocument();
    expect(screen.getByText(/never merged by email address/)).toBeInTheDocument();
    expect(screen.getByText('Signing in does not grant workspace membership.')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Username'), ' alice ');
    await user.type(screen.getByLabelText('Password'), 'pass123');
    await user.click(screen.getByRole('button', { name: 'Bind and sign in' }));

    await waitFor(() => expect(screen.getByTestId('route-probe')).toHaveTextContent('/workspaces'));
    expect(bindBody).toEqual({ ticket: 'bt-2', username: 'alice', password: 'pass123' });
    expect(useAuthStore.getState().accessToken).toBe('bound-access');
  });

  it('blocks the bind request until credentials are provided', async () => {
    let bindCalls = 0;
    server.use(
      http.post('/api/auth/sso/bind', () => {
        bindCalls += 1;
        return HttpResponse.json(apiOk(loginPayload('never')));
      }),
    );

    renderPage('/sso/complete?bind=bt-3');

    await userEvent.click(screen.getByRole('button', { name: 'Bind and sign in' }));

    expect(await screen.findByText('Enter your username')).toBeInTheDocument();
    expect(await screen.findByText('Enter your password')).toBeInTheDocument();
    expect(bindCalls).toBe(0);
    expect(screen.getByTestId('sso-bind')).toBeInTheDocument();
    expect(screen.queryByTestId('route-probe')).not.toBeInTheDocument();
  });

  it('shows the backend message when the credentials do not match an AW account', async () => {
    server.use(
      http.post('/api/auth/sso/bind', () => {
        return HttpResponse.json(apiFail('10401', 'Incorrect username or password.'), { status: 401 });
      }),
    );

    renderPage('/sso/complete?bind=bt-4');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Username'), 'alice');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Bind and sign in' }));

    expect(await screen.findByText('Incorrect username or password.')).toBeInTheDocument();
    expect(screen.getByTestId('sso-bind')).toBeInTheDocument();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('claims the verified identity for the signed-in account', async () => {
    useAuthStore.getState().setTokens('keep-token', 'keep-refresh');
    let claimBody: unknown = null;
    server.use(
      http.post('/api/users/me/federated-identities/claim', async ({ request }) => {
        claimBody = await request.json();
        return HttpResponse.json(apiOk({
          id: 21,
          providerId: 3,
          providerName: 'Enterprise ADFS',
          protocol: 'SAML2',
          issuer: 'https://adfs.corp.example/adfs',
          subject: 'subject-001',
          displayName: 'Alice',
          email: 'alice@corp.example',
          lastLoginAt: null,
          gmtCreate: '2026-10-16 10:00:00',
        }));
      }),
    );

    renderPage('/sso/complete?bind=bt-5');

    expect(screen.getByTestId('sso-claim')).toBeInTheDocument();
    expect(screen.getByText(/Bind this enterprise identity to the account you are using/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Bind to current account' }));

    await waitFor(() => expect(screen.getByTestId('sso-bound')).toBeInTheDocument());
    expect(claimBody).toEqual({ ticket: 'bt-5' });
    expect(screen.getByText('The enterprise identity is bound to the current account. Review it in personal settings.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Back to personal settings' }));
    await waitFor(() => expect(screen.getByTestId('route-probe')).toHaveTextContent('/profile/settings?tab=federated'));
  });

  it('reports a claim rejection while keeping the claimed ticket usable', async () => {
    useAuthStore.getState().setTokens('keep-token', 'keep-refresh');
    let claimCalls = 0;
    server.use(
      http.post('/api/users/me/federated-identities/claim', () => {
        claimCalls += 1;
        return HttpResponse.json(apiFail('36006', 'This enterprise identity is already bound to another account. Contact a platform administrator'), { status: 409 });
      }),
    );

    renderPage('/sso/complete?bind=bt-6');

    await userEvent.click(screen.getByRole('button', { name: 'Bind to current account' }));

    expect(await screen.findByText('This enterprise identity is already bound to another account. Contact a platform administrator')).toBeInTheDocument();
    expect(claimCalls).toBe(1);
    expect(screen.getByTestId('sso-claim')).toBeInTheDocument();
    expect(screen.queryByTestId('sso-bound')).not.toBeInTheDocument();
  });

  it('returns to the profile tab after a successful bound callback while signed in', async () => {
    useAuthStore.getState().setTokens('keep-token', 'keep-refresh');

    renderPage('/sso/complete?bound=1');

    expect(screen.getByTestId('sso-bound')).toBeInTheDocument();
    expect(screen.getByText('Binding succeeded. You can sign in with this enterprise identity from now on.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to personal settings' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Back to personal settings' }));
    await waitFor(() => expect(screen.getByTestId('route-probe')).toHaveTextContent('/profile/settings?tab=federated'));
  });

  it('returns to the login page after a bound callback without a session', async () => {
    renderPage('/sso/complete?bound=1');

    expect(screen.getByTestId('sso-bound')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to sign-in' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Back to sign-in' }));
    await waitFor(() => expect(screen.getByTestId('route-probe')).toHaveTextContent('/login'));
  });

  it.each([
    ['36001', 'This enterprise sign-in method is currently unavailable. Contact an administrator.'],
    ['36002', 'Enterprise identity verification failed. Start the sign-in again.'],
    ['36003', 'Enterprise identity verification failed. Start the sign-in again.'],
    ['36004', 'This sign-in request has expired or was already used. Start the sign-in again.'],
    ['36005', 'This sign-in request has expired or was already used. Start the sign-in again.'],
    ['36006', 'This enterprise identity is already bound to another AutoWonder account. Contact an administrator to merge them.'],
    ['36007', 'This account is disabled. Contact a workspace administrator.'],
    ['36009', 'This enterprise sign-in method is currently unavailable. Contact an administrator.'],
    ['36012', 'The sign-in credential has expired. Start the sign-in again.'],
    ['99999', 'Sign-in did not complete. Start the sign-in again.'],
  ])('maps callback error code %s to its message', (code, message) => {
    renderPage(`/sso/complete?error=${code}`);

    expect(screen.getByTestId('sso-error')).toBeInTheDocument();
    expect(screen.getByText('Cannot enter AutoWonder yet')).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it('falls back to the generic failure when the callback carries no parameters', () => {
    renderPage('/sso/complete');

    expect(screen.getByTestId('sso-error')).toBeInTheDocument();
    expect(screen.getByText('Sign-in did not complete. Start the sign-in again.')).toBeInTheDocument();
  });
});
