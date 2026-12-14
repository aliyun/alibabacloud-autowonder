import { describe, it, expect, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { ChannelIntegrationPage } from './ChannelIntegrationPage';

const platformAdmin = { id: 1, username: 'admin', nickname: 'Platform administrator', email: 'admin@example.com', isAdmin: true };
const regularUser = { id: 2, username: 'alice', nickname: 'Alice', email: 'alice@example.com', isAdmin: false };

afterEach(() => {
  useAuthStore.setState({ user: null });
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><ChannelIntegrationPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

const emptyResult = { success: true, code: '0', message: '', traceId: null, data: [] };

function mockSelection(provider: string) {
  server.use(http.get('/api/platform/im-channels/selection', () => HttpResponse.json({
    ...emptyResult,
    data: { provider, generation: 3, activatedAt: '2026-10-20T10:00:00Z' },
  })));
}

function mockChannelList(channels: unknown[]) {
  const provider = (channels[0] as { provider?: string } | undefined)?.provider ?? 'DINGTALK';
  server.use(
    http.get('/api/platform/im-channels', () => HttpResponse.json({ ...emptyResult, data: channels })),
    http.get('/api/integrations/dingtalk/bindings', () => HttpResponse.json(emptyResult)),
    http.get('/api/integrations/feishu/bindings', () => HttpResponse.json(emptyResult)),
    http.get('/api/agents', () => HttpResponse.json(emptyResult)),
    http.get('/api/integrations/channels/group-config', () => HttpResponse.json({
      ...emptyResult,
      data: {
        provider, configured: true, ready: true, desiredEnabled: true,
        appKey: 'platform-app', robotCode: 'platform-robot', selectionGeneration: 3,
        status: 'ACTIVE', drainingCount: 0, failedCount: 0, unknownCount: 0,
      },
    })),
  );
}

function mockGroupConfig(overrides: Record<string, unknown>) {
  server.use(http.get('/api/integrations/channels/group-config', () => HttpResponse.json({
    ...emptyResult,
    data: {
      provider: 'DINGTALK', configured: true, ready: true, desiredEnabled: true,
      appKey: 'platform-app', robotCode: 'platform-robot', selectionGeneration: 3,
      status: 'ACTIVE', drainingCount: 0, failedCount: 0, unknownCount: 0,
      ...overrides,
    },
  })));
}

describe('ChannelIntegrationPage', () => {
  it.each(['DINGTALK', 'FEISHU'])('only exposes the platform-selected %s channel', async (provider) => {
    mockChannelList([{ provider, selected: true, enabled: true }]);
    mockSelection(provider);
    renderPage();
    const label = provider === 'FEISHU' ? 'Feishu' : 'DingTalk';
    const other = provider === 'FEISHU' ? 'DingTalk' : 'Feishu';
    expect(await screen.findByText(`${label} bot bindings`)).toBeInTheDocument();
    expect(screen.queryByText(`${other} bot bindings`)).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: provider === 'FEISHU' ? /New Feishu binding/ : /New binding/ }),
    ).toBeInTheDocument();
  });

  it('prefers the persisted selection over a stale channel list', async () => {
    // The channel list still carries a selected flag for DingTalk, but the persisted
    // platform selection says Feishu; the page must follow the selection.
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('FEISHU');
    renderPage();

    expect(await screen.findByText('Feishu bot bindings')).toBeInTheDocument();
    expect(screen.queryByText('DingTalk bot bindings')).not.toBeInTheDocument();
  });

  it('falls back to the channel list while the selection request is unavailable', async () => {
    mockChannelList([{ provider: 'FEISHU', selected: true, enabled: true }]);
    server.use(http.get('/api/platform/im-channels/selection', () => HttpResponse.error()));
    renderPage();

    expect(await screen.findByText('Feishu bot bindings')).toBeInTheDocument();
  });

  it('defaults to the dingtalk channel when no provider is selected', async () => {
    mockChannelList([]);
    mockSelection('DINGTALK');
    renderPage();
    expect(await screen.findByText('DingTalk bot bindings')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /New binding/ })).toBeInTheDocument();
  });

  it('shows the placeholder empty state for an unregistered channel', async () => {
    mockChannelList([{ provider: 'SLACK', selected: true, enabled: false }]);
    mockSelection('SLACK');
    renderPage();
    expect(await screen.findByText('This channel is not available yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New binding' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New Feishu binding' })).not.toBeInTheDocument();
  });

  it('shows that receiving is paused after the platform switched channels', async () => {
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'PAUSED', drainingCount: 2 });
    renderPage();

    expect(await screen.findByText('Receiving paused')).toBeInTheDocument();
    expect(screen.getByText('2 pending')).toBeInTheDocument();
    expect(screen.getByText('Platform channel access')).toBeInTheDocument();
    expect(await screen.findByText('DingTalk bot bindings')).toBeInTheDocument();
  });

  it('shows draining, failed and unknown delivery counts for the shared bot', async () => {
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'DRAINING', drainingCount: 4, failedCount: 2, unknownCount: 1 });
    renderPage();

    expect(await screen.findByText('Draining')).toBeInTheDocument();
    expect(screen.getByText('4 pending')).toBeInTheDocument();
    expect(screen.getByText('2 failed')).toBeInTheDocument();
    expect(screen.getByText('1 unknown')).toBeInTheDocument();
  });

  it('warns when the shared bot configuration is not ready', async () => {
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'ERROR', ready: false });
    renderPage();

    expect(await screen.findByText('Group bot misconfigured')).toBeInTheDocument();
  });

  it('blocks new bindings and points to platform configuration when the bot is not ready', async () => {
    useAuthStore.getState().setUser(platformAdmin);
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'DISABLED', ready: false, desiredEnabled: false });
    renderPage();

    expect(await screen.findByText('Group bot disabled')).toBeInTheDocument();
    expect(screen.getByText('The platform has not enabled the shared group bot for this channel, so @mentions in groups are not received.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /New binding/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Open platform configuration' })).toBeInTheDocument();
  });

  it('points members without platform configuration rights to their administrator', async () => {
    useAuthStore.getState().setUser(regularUser);
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'DISABLED', ready: false, desiredEnabled: false });
    renderPage();

    expect(await screen.findByText('Group bot disabled')).toBeInTheDocument();
    expect(screen.getByText(/Contact a platform administrator to enable the shared group bot and fill in complete credentials in platform configuration./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open platform configuration' })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /New binding/ })).toBeDisabled();
  });

  it('shows an unknown platform access state instead of green when the status is unrecognized', async () => {
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'QUARANTINED' });
    renderPage();

    expect(await screen.findByText('Unknown')).toBeInTheDocument();
    expect(screen.queryByText('Running')).not.toBeInTheDocument();
  });

  it('shows a load-failure state for platform access instead of a healthy tag', async () => {
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    server.use(http.get('/api/integrations/channels/group-config', () => HttpResponse.error()));
    renderPage();

    expect(await screen.findByText('Failed to load')).toBeInTheDocument();
  });

  it('shows the platform access explanation on keyboard focus', async () => {
    mockChannelList([{ provider: 'DINGTALK', selected: true, enabled: true }]);
    mockSelection('DINGTALK');
    mockGroupConfig({ status: 'ACTIVE' });
    renderPage();

    const tag = await screen.findByText('Running');
    expect(tag).toHaveAttribute('tabindex', '0');
    fireEvent.focus(tag);
    expect(await screen.findByText('This is the state the platform configuration permits. It does not mean every group is confirmed, nor that every message is processed or delivered successfully.')).toBeInTheDocument();
  });

  it('surfaces channel list loading failures', async () => {
    server.use(http.get('/api/platform/im-channels', () => HttpResponse.error()));
    mockSelection('DINGTALK');
    mockGroupConfig({});
    renderPage();
    expect(await screen.findByText('Failed to load collaboration channels. Refresh and try again.')).toBeInTheDocument();
  });
});
