import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { i18n } from '@/shared/i18n';
import { SsoOverviewPanel } from './SsoOverviewPanel';

function ok<T>(data: T) {
  return { success: true, code: '0', message: '', traceId: null, data };
}

// Fields outside the overview endpoint (endpoints, certificates, secret masks) must not be rendered even if mistakenly returned.
const overviewPayload = {
  idps: [
    { id: 1, name: 'Corporate AD FS', enabled: 1 },
    { id: 2, name: 'Backup IdP', enabled: 0 },
  ],
  connections: [
    {
      id: 11,
      idpId: 1,
      idpName: 'Corporate AD FS',
      name: 'Employee SSO',
      protocol: 'OIDC',
      enabled: 1,
      clientSecretConfigured: true,
      issuer: 'https://hidden.example.com',
      oidcAuthorizeUrl: 'https://hidden.example.com/authorize',
      clientSecretMasked: 'kc:v1:***',
    },
    {
      id: 12,
      idpId: 2,
      idpName: null,
      name: 'Legacy SAML',
      protocol: 'SAML2',
      enabled: 0,
      clientSecretConfigured: false,
      samlCert: 'HIDDEN-CERT',
    },
    {
      id: 13,
      idpId: 1,
      idpName: 'Corporate AD FS',
      name: 'Pending OIDC',
      protocol: 'OIDC',
      enabled: 0,
      clientSecretConfigured: false,
      oidcTokenUrl: 'https://hidden.example.com/token',
    },
  ],
};

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SsoOverviewPanel />
    </QueryClientProvider>,
  );
}

async function language(locale: string) {
  await act(async () => { await i18n.changeLanguage(locale); });
}

describe('SsoOverviewPanel', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN');
    server.use(
      http.get('/api/platform/federation/overview', () => HttpResponse.json(ok(overviewPayload))),
    );
  });

  afterEach(async () => {
    await i18n.changeLanguage('zh-CN');
  });

  it('renders only the whitelisted read-only overview without management controls', async () => {
    let adminRequests = 0;
    server.use(
      http.get('/api/platform/federation/idps', () => {
        adminRequests += 1;
        return HttpResponse.json(ok([]));
      }),
      http.get('/api/platform/federation/connections', () => {
        adminRequests += 1;
        return HttpResponse.json(ok([]));
      }),
    );

    renderPanel();

    expect(await screen.findByText('Employee SSO')).toBeInTheDocument();
    expect(screen.getAllByText('Corporate AD FS').length).toBeGreaterThan(0);
    expect(screen.getByText('Backup IdP')).toBeInTheDocument();
    expect(screen.getByText('Legacy SAML')).toBeInTheDocument();
    expect(screen.getByText('Pending OIDC')).toBeInTheDocument();
    expect(screen.getByText('SAML 2.0')).toBeInTheDocument();
    expect(screen.getAllByText('OIDC')).toHaveLength(2);
    expect(screen.getAllByText('Enabled')).toHaveLength(2);
    expect(screen.getAllByText('Disabled')).toHaveLength(3);
    // OIDC connections show whether a secret is configured; SAML does not use a client secret and shows a placeholder.
    expect(screen.getByText('Secret configured')).toBeInTheDocument();
    expect(screen.getByText('Secret not configured')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(2);
    expect(screen.getByText('SSO sign-in methods are maintained by platform administrators. You can view this overview only and cannot change the configuration.')).toBeInTheDocument();
    expect(within(screen.getByRole('alert')).queryByRole('img')).not.toBeInTheDocument();

    for (const hidden of [
      'https://hidden.example.com',
      'https://hidden.example.com/authorize',
      'https://hidden.example.com/token',
      'kc:v1:***',
      'HIDDEN-CERT',
    ]) {
      expect(screen.queryByText(hidden)).toBeNull();
    }
    expect(screen.queryByRole('button', { name: 'Add identity provider' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add login connection' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Configure' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Callback address' })).toBeNull();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    // The read-only overview only calls the whitelisted endpoint and never touches the admin-side APIs.
    expect(adminRequests).toBe(0);
  });

  it('translates the read-only overview in both languages', async () => {
    renderPanel();

    expect(await screen.findByText('Employee SSO')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Secret status' })).toBeInTheDocument();
    expect(screen.getByText('Secret configured')).toBeInTheDocument();

    await language('en-US');

    expect(screen.getByText(
      'SSO sign-in methods are maintained by platform administrators. You can view this overview only and cannot change the configuration.',
    )).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Secret status' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Connection name' })).toBeInTheDocument();
    expect(screen.getByText('Secret configured')).toBeInTheDocument();
    expect(screen.getByText('Secret not configured')).toBeInTheDocument();
    expect(screen.getAllByText('Enabled')).toHaveLength(2);
    expect(screen.getAllByText('Disabled')).toHaveLength(3);
    expect(screen.getByText('SAML 2.0')).toBeInTheDocument();

    await language('zh-CN');

    expect(screen.getByText('SSO sign-in methods are maintained by platform administrators. You can view this overview only and cannot change the configuration.')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Secret status' })).toBeInTheDocument();
  });

  it('recovers from a load failure through the retry action', async () => {
    let attempts = 0;
    server.use(
      http.get('/api/platform/federation/overview', () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json({ success: false, code: '10500', message: 'overview unavailable', traceId: null, data: null })
          : HttpResponse.json(ok({ idps: [], connections: [] }));
      }),
    );

    renderPanel();

    expect(await screen.findByText('overview unavailable')).toBeInTheDocument();
    expect(screen.getByText('Failed to load enterprise SSO configuration')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));

    expect(await screen.findByText('No identity providers configured')).toBeInTheDocument();
    expect(screen.getByText('No login connections configured')).toBeInTheDocument();
    expect(attempts).toBe(2);
  });
});
