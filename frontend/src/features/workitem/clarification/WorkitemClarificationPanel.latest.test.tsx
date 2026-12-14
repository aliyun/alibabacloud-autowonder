import { i18n } from '@/shared/i18n';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WorkitemClarificationPanel } from './WorkitemClarificationPanel';
import {
  clearClarificationPrefill,
  readClarificationPrefill,
  writeClarificationPrefill,
} from './prefill';
import {
  LATEST_CLARIFICATION_PATH,
  failLatestClarificationConversation,
  latestConversationResponse,
} from '@/test/mocks/clarificationLatest';
import type { ClarificationConversation } from './types';

type RealtimeCallback = (event: { type: string; payload: unknown }) => void;
const realtime = vi.hoisted(() => ({ callback: null as RealtimeCallback | null }));

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: (_channel: unknown, opts: { onEvent: RealtimeCallback }) => {
    realtime.callback = opts.onEvent;
  },
}));

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

function conversation(
  id: number,
  agentId: number,
  content: string,
): ClarificationConversation {
  return {
    id,
    agentId,
    agentName: 'Agent-X',
    channelConversationId: `ch-${id}`,
    status: 'ACTIVE',
    executorOnline: true,
    streamingSupported: true,
    cancelSupported: true,
    cliSessionRef: null,
    processingStatus: null,
    processingTurnId: null,
    lastTurnAt: '2026-01-01T00:00:00',
    gmtCreate: '2026-01-01T00:00:00',
    turns: [{
      id: id * 10,
      direction: 'IN',
      content,
      status: 'SUCCESS',
      error: null,
      gmtCreate: '2026-01-01T00:00:00',
    }],
  };
}

interface MockOptions {
  /** Squad members; an empty array means the agent belongs to no squad. */
  members?: Array<{ agentId: number; agentName: string }>;
  /** Conversation list under the given agent. */
  conversations?: ClarificationConversation[];
}

function mockSquadsAndConversations(options: MockOptions = {}) {
  const members = options.members ?? [{ agentId: 42, agentName: 'Agent-X' }];
  const list = options.conversations ?? [];
  server.use(
    http.get('/api/squads', () => ok({
      list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: members.length, gmtCreate: '' }],
      total: 1,
      pageNum: 1,
      pageSize: 100,
    })),
    http.get('/api/squads/:squadId/members', () =>
      ok(members.map((member) => ({ ...member, roleCode: 'AW_FS_DEV' }))),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations', () => ok(list)),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
      const found = list.find((item) => String(item.id) === String(params.conversationId));
      return ok(found ?? null);
    }),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
      ok([]),
    ),
  );
}

/**
 * /latest must be registered last: the `:conversationId` detail handler also matches `latest`,
 * and MSW runtime handlers give priority to later registrations.
 */
function mockLatest(data: Partial<ClarificationConversation> | null) {
  server.use(http.get(LATEST_CLARIFICATION_PATH, () => latestConversationResponse(data)));
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkitemClarificationPanel workitemId="100" />
    </QueryClientProvider>,
  );
}

describe('WorkitemClarificationPanel opens the latest conversation by default (Work item 57463)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    realtime.callback = null;
  });

  it('AC-1/AC-8: opens the latest conversation without ever showing the selection screen', async () => {
    const latest = conversation(7, 42, 'Latest conversation content');
    mockSquadsAndConversations({ conversations: [latest] });
    let releaseLatest!: () => void;
    const gate = new Promise<void>((resolve) => { releaseLatest = resolve; });
    server.use(http.get(LATEST_CLARIFICATION_PATH, async () => {
      await gate;
      return latestConversationResponse(latest);
    }));

    renderPanel();
    // Silently wait for the latest conversation; do not render the picker page or the normal loading hint.
    expect(screen.getByTestId('clarification-latest-loading')).toBeInTheDocument();
    expect(screen.getByTestId('clarification-latest-loading')).toBeEmptyDOMElement();
    expect(screen.queryByText('Select a squad and agent')).toBeNull();

    releaseLatest();

    expect(await screen.findByText('Latest conversation content')).toBeInTheDocument();
    expect(screen.queryByText('Select a squad and agent')).toBeNull();
    expect(screen.queryByTestId('clarification-latest-loading')).toBeNull();
  });

  it('AC-4: opens the conversation even when its agent no longer belongs to any squad', async () => {
    const latest = conversation(7, 99, 'Historical conversation of a departed agent');
    let createCalls = 0;
    mockSquadsAndConversations({ members: [], conversations: [latest] });
    server.use(http.post('/api/workitems/:workitemId/clarification-conversations', () => {
      createCalls += 1;
      return ok(null);
    }));
    mockLatest(latest);

    renderPanel();

    expect(await screen.findByText('Historical conversation of a departed agent')).toBeInTheDocument();
    // Once the conversation is back there must be no auto-create; a missing squad membership only gets a placeholder, never a fabricated prefill.
    expect(createCalls).toBe(0);
    expect(readClarificationPrefill('100')).toBeNull();
    expect(screen.getByRole('button', { name: 'Switch agent' })).toBeInTheDocument();
  });

  it('AC-5: falls back to the local prefill and auto-creates when the workitem has no conversation', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    const created = conversation(5, 42, 'Auto-created conversation');
    let createCalls = 0;
    mockSquadsAndConversations({ conversations: [] });
    server.use(
      http.post('/api/workitems/:workitemId/clarification-conversations', () => {
        createCalls += 1;
        return ok(created);
      }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        ok(created),
      ),
    );
    mockLatest(null);

    renderPanel();

    expect(await screen.findByText('Auto-created conversation')).toBeInTheDocument();
    expect(createCalls).toBe(1);
  });

  it('AC-7: degrades silently to the selection screen when the latest query fails', async () => {
    mockSquadsAndConversations();
    failLatestClarificationConversation(500);

    renderPanel();

    expect(await screen.findByText('Select a squad and agent')).toBeInTheDocument();
    expect(screen.queryByTestId('clarification-latest-loading')).toBeNull();
    // Silent degradation: do not expose the query failure as an error message.
    expect(screen.queryByText('latest failed')).toBeNull();
  });

  it('AC-10: a late result never overrides the user switching agents during resolution', async () => {
    const latest = conversation(7, 99, 'Late-arriving historical conversation');
    mockSquadsAndConversations({ conversations: [latest] });
    let releaseLatest!: () => void;
    const gate = new Promise<void>((resolve) => { releaseLatest = resolve; });
    server.use(http.get(LATEST_CLARIFICATION_PATH, async () => {
      await gate;
      return latestConversationResponse(latest);
    }));

    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Switch agent' }));
    expect(await screen.findByText('Select a squad and agent')).toBeInTheDocument();

    releaseLatest();

    // The late result lands after "the user has taken over": it must be ignored.
    await waitFor(() => expect(screen.queryByTestId('clarification-latest-loading')).toBeNull());
    expect(screen.queryByText('Late-arriving historical conversation')).toBeNull();
    expect(screen.getByText('Select a squad and agent')).toBeInTheDocument();
  });

  it('AC-3: falls back to the first list item when the resolved conversation is gone', async () => {
    // The server resolved 7, but the list only has 8 left (refetched after a concurrent delete): do not pin the user to an empty conversation.
    mockSquadsAndConversations({ conversations: [conversation(8, 42, 'First list item conversation')] });
    mockLatest(conversation(7, 42, 'Vanished conversation'));

    renderPanel();

    expect(await screen.findByText('First list item conversation')).toBeInTheDocument();
    expect(screen.queryByText('Vanished conversation')).toBeNull();
  });

  it('AC-13: writes the resolved squad back to the prefill for delivery', async () => {
    const latest = conversation(7, 42, 'Latest conversation content');
    mockSquadsAndConversations({ conversations: [latest] });
    mockLatest(latest);

    renderPanel();

    expect(await screen.findByText('Latest conversation content')).toBeInTheDocument();
    await waitFor(() => {
      expect(readClarificationPrefill('100')).toMatchObject({ squadId: 9, agentId: 42 });
    });
  });

  /** CR N-1: refetches after /latest (window focus, cache invalidation) must not pull the user off the conversation picked from the dropdown back to the latest. */
  it('N-1: a later latest refetch never pulls the user back off a picked conversation', async () => {
    const latest = conversation(7, 42, 'Latest conversation content');
    const picked = conversation(8, 42, 'Conversation picked from the dropdown');
    mockSquadsAndConversations({ conversations: [latest, picked] });

    let payload: ClarificationConversation | null = latest;
    server.use(http.get(LATEST_CLARIFICATION_PATH, () => latestConversationResponse(payload)));

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WorkitemClarificationPanel workitemId="100" />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Latest conversation content')).toBeInTheDocument();

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #8/));
    expect(await screen.findByText('Conversation picked from the dropdown')).toBeInTheDocument();

    // Server record changes + background refetch: settling happens only once; the conversation the user picked must not be overridden.
    payload = conversation(9, 42, 'Latest conversation from a background refetch');
    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: ['workitem', '100', 'clarification-latest-conversation'],
      });
    });

    await waitFor(() => expect(screen.getByText('Conversation picked from the dropdown')).toBeInTheDocument());
    expect(screen.queryByText('Latest conversation from a background refetch')).toBeNull();
    expect(screen.getByTestId('clarification-conversation-select')).toHaveTextContent('Conversation #8');
  });

  it('AC-8: silently opens the latest conversation in both locales', async () => {
    mockSquadsAndConversations();
    let releaseLatest!: () => void;
    const gate = new Promise<void>((resolve) => { releaseLatest = resolve; });
    server.use(http.get(LATEST_CLARIFICATION_PATH, async () => {
      await gate;
      return latestConversationResponse(null);
    }));

    const previous = i18n.language;
    try {
      await i18n.changeLanguage('zh-CN');
      const zh = renderPanel();
      expect(screen.getByTestId('clarification-latest-loading')).toBeEmptyDOMElement();
      zh.unmount();

      await i18n.changeLanguage('en-US');
      renderPanel();
      expect(screen.getByTestId('clarification-latest-loading')).toBeEmptyDOMElement();
    } finally {
      releaseLatest();
      await i18n.changeLanguage(previous);
      clearClarificationPrefill('100');
    }
  });
});
