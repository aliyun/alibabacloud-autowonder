import { i18n } from '@/shared/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { HttpHandler } from 'msw';
import { server } from '@/test/mocks/server';
import { summaryPage } from '@/test/mocks/handlers';
import {
  WorkitemClarificationPanel,
  computeInputHeightMax,
  clarificationInputAutoSize,
  CLARIFICATION_INPUT_DEFAULT_ROWS,
} from './WorkitemClarificationPanel';
import {
  clearClarificationPrefill,
  readClarificationPrefill,
  writeClarificationPrefill,
} from './prefill';
import { CLARIFICATION_THEME } from './theme';
import { mockLatestClarificationConversation } from '@/test/mocks/clarificationLatest';
import type { ClarificationConversation } from './types';
import { readClarifyView, writeClarifyView } from '../clarifyView';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import type { Artifact } from '@/shared/types/workitem';

type RealtimeCallback = (event: { type: string; payload: unknown }) => void;
const realtime = vi.hoisted(() => ({ callback: null as RealtimeCallback | null }));

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: (_channel: unknown, opts: { onEvent: RealtimeCallback }) => {
    realtime.callback = opts.onEvent;
  },
}));

// follow the repo's existing pattern (shared/ui/CopyContentMenu.test.tsx): intercept the library function instead of stubbing
// navigator.clipboard
vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}));

/** Context reported by the panel: only carries fields that have "settled" (CR53035-001). */
type ReportedClarifyContext = {
  agentId?: number | null;
  conversationId?: number | null;
};

type PanelTestProps = {
  artifacts?: Artifact[];
  onAgentConfirmed?: () => void;
  fullscreen?: boolean;
  initialAgentId?: number | null;
  initialConversationId?: number | null;
  onContextChange?: (context: ReportedClarifyContext) => void;
  /** Server "most recent conversation" return value; defaults to null (the work item has no conversations). */
  latest?: Partial<ClarificationConversation> | null;
  /** Custom /latest handler (loading, failure and similar scenarios); takes priority over latest. */
  latestHandler?: HttpHandler;
};

function renderPanel({ latest, latestHandler, ...props }: PanelTestProps = {}) {
  // Must be registered after the test's own :conversationId detail handler: MSW runtime handlers
  // prefer the last registered one; otherwise latest would be matched by the detail handler as a conversation id.
  if (latestHandler) {
    server.use(latestHandler);
  } else {
    mockLatestClarificationConversation(latest ?? null);
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkitemClarificationPanel workitemId="100" {...props} />
    </QueryClientProvider>,
  );
}

function mockSquads() {
  server.use(
    http.get('/api/squads', () =>
      HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: {
          list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
          total: 1,
          pageNum: 1,
          pageSize: 100,
        },
      }),
    ),
    http.get('/api/squads/:squadId/members', () =>
      HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: null,
        data: [{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }],
      }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
    ),
    http.post('/api/workitems/:workitemId/clarification-conversations', async ({ request }) => {
      const body = await request.json() as { agentId?: number };
      return HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          id: 5, agentId: body.agentId ?? 42, agentName: 'Agent-X', channelConversationId: 'ch-5',
          status: 'ACTIVE', executorOnline: true, streamingSupported: true,
          cliSessionRef: null, processingStatus: null, processingTurnId: null,
          lastTurnAt: null, gmtCreate: '2026-01-01T00:00:00', turns: [],
        },
      });
    }),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
    ),
  );
}

function mockConversationWithTurns(agentId: number = 42) {
  server.use(
    http.get('/api/workitems/:workitemId/clarification-conversations', () =>
      HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{
          id: 1, agentId, agentName: 'Agent-X', channelConversationId: 'ch-1',
          status: 'ACTIVE', executorOnline: true, streamingSupported: true,
          cliSessionRef: null, processingStatus: null, processingTurnId: null,
          lastTurnAt: '2026-01-01T00:00:00', gmtCreate: '2026-01-01T00:00:00',
          turns: [
            { id: 1, direction: 'IN', content: 'Hello, I want to discuss the requirement', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:00' },
            { id: 2, direction: 'OUT', content: 'Sure, please share your thoughts', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
          ],
        }],
      }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
      HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: {
          id: 1, agentId, agentName: 'Agent-X', channelConversationId: 'ch-1',
          status: 'ACTIVE', executorOnline: true, streamingSupported: true,
          cliSessionRef: null, processingStatus: null, processingTurnId: null,
          lastTurnAt: '2026-01-01T00:00:00', gmtCreate: '2026-01-01T00:00:00',
          turns: [
            { id: 1, direction: 'IN', content: 'Hello, I want to discuss the requirement', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:00' },
            { id: 2, direction: 'OUT', content: 'Sure, please share your thoughts', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
          ],
        },
      }),
    ),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
      HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
    ),
  );
}

function makeConversation(
  id: number,
  message: string,
  options: { processing?: boolean; gmtCreate?: string; lastTurnAt?: string | null } = {},
) {
  const processing = options.processing ?? false;
  const gmtCreate = options.gmtCreate ?? '2026-01-01T00:00:00';
  return {
    id, agentId: 42, agentName: 'Agent-X', channelConversationId: `ch-${id}`,
    status: 'ACTIVE', executorOnline: true, streamingSupported: true,
    cancelSupported: true, cliSessionRef: null,
    processingStatus: processing ? 'PROCESSING' : null,
    processingTurnId: processing ? id * 10 : null,
    lastTurnAt: options.lastTurnAt ?? gmtCreate,
    gmtCreate,
    turns: [{
      id: id * 10,
      direction: 'IN',
      content: message,
      status: processing ? 'PROCESSING' : 'SUCCESS',
      error: null,
      gmtCreate,
    }],
  };
}

/** Processing conversation: one persisted user question + turn 3 with a streaming reply in progress.
 *  Shared by the two D4 streaming cases. */
const PROCESSING_CONVERSATION = {
  id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
  status: 'ACTIVE', executorOnline: true, streamingSupported: true,
  cliSessionRef: null, processingStatus: 'PROCESSING', processingTurnId: 3,
  lastTurnAt: '2026-01-01T00:00:02', gmtCreate: '2026-01-01T00:00:00',
  turns: [
    { id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING', error: null, gmtCreate: '2026-01-01T00:00:02' },
  ],
};

// jsdom has no PointerEvent constructor and fireEvent.pointer* loses coordinates; derive pointer events from MouseEvent
function firePointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  target: HTMLElement,
  coords: { clientX?: number; clientY?: number } = {},
) {
  fireEvent(target, new MouseEvent(type, { bubbles: true, cancelable: true, ...coords }));
}

function mockElementHeight(el: Element, height: number) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height,
    width: 0, height, toJSON: () => ({}),
  } as DOMRect);
}

async function renderActiveConversation(props: PanelTestProps = {}) {
  writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  mockSquads();
  mockConversationWithTurns(42);
  const view = renderPanel(props);
  // textarea = mirror (placeholder/value assertions); composer = editor root (height/layout assertions)
  const textarea = await screen.findByPlaceholderText('Enter a message...');
  const composer = await screen.findByTestId('clarification-composer-input');
  return { view, textarea, composer };
}


/** Write a whole block of text into the Markdown input via the editor API (replaces the old TextArea's fireEvent.change).
 *  setContent goes through the normal onUpdate chain, keeping React state, the mirror textarea and the sent content consistent. */
async function typeComposer(value: string) {
  const root = await screen.findByTestId('clarification-composer-input');
  const editor = (root as HTMLElement & { __composerEditor?: import('@tiptap/core').Editor }).__composerEditor;
  if (!editor) throw new Error('composer editor not mounted');
  await act(async () => {
    editor.commands.setContent(value, true);
  });
}

describe('paged question history ownership', () => {
  it.each([false, true])('renders one answered card across paged history and process events (delivery snapshot: %s)', async deliveries => {
    localStorage.clear();
    mockSquads(); mockConversationWithTurns();
    const card = { historyId: 11, turnId: 1, requestId: 'partial', mode: 'form', message: 'Persisted partial question',
      requestedSchema: JSON.stringify({ type: 'object', properties: { choice: { type: 'string', title: 'Choice' } } }),
      status: 'ANSWERED', answerId: 'answer-partial', answerJson: JSON.stringify({ choice: 'Partial answer' }),
      deliveryStatus: 'WRITTEN', dispatchAttempt: 1, gmtCreate: '2026-01-01T00:00:00', contentHasMore: false };
    const conversation = { ...makeConversation(1, 'Question turn'), turns: [
      { id: 1, direction: 'IN', content: 'Question turn', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:00' },
      { id: 2, direction: 'OUT', content: 'Final reply', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
    ], questionHistory: [], questionHistoryPaged: true, answerDeliveries: deliveries ? [card] : [] };
    const event = (eventId: number, eventType: string, data: object) => ({ eventId, eventSeq: eventId,
      eventType, dispatchAttempt: 1, state: 'READY', detailAvailable: false, totalSegments: 1,
      payload: JSON.stringify({ data }), summary: null, contentLength: 1 });
    server.use(
      http.get('/api/workitems/100/clarification-conversations/1', () => HttpResponse.json({ success: true, code: '0', data: conversation })),
      http.get('/api/workitems/100/clarification-conversations/1/turns/1/questions/page', () => HttpResponse.json({
        success: true, code: '0', data: { items: [card], hasMore: false, nextAfterId: 11 } })),
      http.get('/api/workitems/100/clarification-conversations/1/turns/1/event-summaries', () => HttpResponse.json({
        success: true, code: '0', data: summaryPage([
          event(1, 'acp_elicitation', { requestId: 'partial', message: card.message, requestedSchema: JSON.parse(card.requestedSchema) }),
          event(2, 'acp_elicitation_resolved', { requestId: 'partial', action: 'accept', content: { choice: 'Partial answer' } }),
        ]) })),
    );
    renderPanel({ initialAgentId: 42, initialConversationId: 1 });
    await screen.findByTestId('question-history-1-partial');
    await waitFor(() => expect(screen.getAllByText(card.message)).toHaveLength(1));
    expect(screen.getAllByText('Partial answer')).toHaveLength(1);
  });
});

describe('WorkitemClarificationPanel', () => {
  beforeEach(() => {
    window.localStorage.clear();
    realtime.callback = null;
  });

  // The picker page is "squad dropdown + member card buttons"; there is no second-level agent dropdown anymore.
  async function pickSquadAgent(agentName = 'Agent-X') {
    const squadSelect = await screen.findByRole('combobox');
    await waitFor(() => expect(squadSelect).not.toBeDisabled());
    fireEvent.mouseDown(squadSelect);
    fireEvent.click(await screen.findByText('Delivery squad'));
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(agentName) }));
  }

  // Work item 56281: clarification candidates come only from "squad → members". Previously, when delivery progress existed, the panel listed
  // agents from delivery history instead; execution history surfaced by comment @ mentions would constrain the candidates, and clarification agents that never joined a delivery simply disappeared.
  it('reaches a clarification worker that never appeared in any delivery history', async () => {
    mockSquads();
    const conversation = { ...makeConversation(8, 'Historical clarification record'), agentId: 42, agentName: 'Agent-X' };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation }),
      ),
    );

    renderPanel();
    // The first frame is the "resolving most recent conversation" loading state: only when the work item has no conversations does it land on the picker page.
    expect(await screen.findByText('Select a squad and agent')).toBeInTheDocument();

    await pickSquadAgent();

    expect(await screen.findByText('Historical clarification record')).toBeInTheDocument();
  });

  it('always offers the squad-member picker for a fresh panel', async () => {
    mockSquads();
    renderPanel();
    expect(await screen.findByText('Select a squad and agent')).toBeInTheDocument();
    // Antd Select renders its placeholder inside a span, not an input attribute;
    // wait for the squad input to become enabled (squads loaded).
    const squadSelect = await screen.findByRole('combobox');
    await waitFor(() => expect(squadSelect).not.toBeDisabled());
  });

  it('persists the selection to localStorage for delivery prefill', async () => {
    mockSquads();
    renderPanel();
    await pickSquadAgent();
    await waitFor(() => {
      const prefill = readClarificationPrefill('100');
      expect(prefill).not.toBeNull();
      expect(prefill!.squadId).toBe(9);
      expect(prefill!.agentId).toBe(42);
    });
  });

  it('prefills from localStorage when re-opened', () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    renderPanel();
    // The prefilled selection short-circuits the agent-selection screen.
    expect(screen.queryByText('Select a squad and agent')).not.toBeInTheDocument();
  });

  it('shows the selected conversation agent name instead of the generic placeholder', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [{ id: 7 }] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({
          success: true,
          code: '0',
          message: '',
          traceId: null,
          data: {
            id: 7,
            agentId: 42,
            agentName: 'Selected developer',
            channelConversationId: 'clarification-7',
            status: 'ACTIVE',
            executorOnline: true,
            streamingSupported: true,
            cliSessionRef: null,
            processingStatus: null,
            processingTurnId: null,
            lastTurnAt: null,
            gmtCreate: '',
            turns: [],
          },
        }),
      ),
    );

    renderPanel();

    expect(await screen.findByText('Selected developer')).toBeInTheDocument();
    expect(screen.queryByText('Agent')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByPlaceholderText('Enter a message...')).toHaveValue('Please read work item #100 using the platform MCP and clarify the requirements with me.'));
  });

  it('prefills the bootstrap prompt for an automatically created first session', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const created = {
      ...makeConversation(5, 'unused'),
      turns: [],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
      ),
    );

    renderPanel();

    expect(await screen.findByDisplayValue(
      'Please read work item #100 using the platform MCP and clarify the requirements with me.',
    )).toBeInTheDocument();
  });

  it('clears the prefilled bootstrap prompt from the composer after sending it', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const created = {
      ...makeConversation(5, 'unused'),
      turns: [],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null }),
      ),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await waitFor(() => expect(textarea).toHaveValue('Please read work item #100 using the platform MCP and clarify the requirements with me.'));

    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    await waitFor(() => expect(textarea).toHaveValue(''));
  });

  it('restores the prompt when reopening an unsent fullscreen conversation without refilling a cleared input', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const empty = { ...makeConversation(7, 'unused'), turns: [] };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, data: [empty] })),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, data: empty })),
    );
    const prompt = 'Please read work item #100 using the platform MCP and clarify the requirements with me.';
    const first = renderPanel({ fullscreen: true, initialConversationId: 7 });
    const input = await screen.findByDisplayValue(prompt);
    await typeComposer('');
    fireEvent.blur(input);
    expect(input).toHaveValue('');
    first.unmount();
    renderPanel({ fullscreen: true, initialConversationId: 7 });
    expect(await screen.findByDisplayValue(prompt)).toBeInTheDocument();
  });

  it('clears prefill for unrelated workitems', () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    clearClarificationPrefill('100');
    expect(readClarificationPrefill('100')).toBeNull();
  });

  it('labels AI messages with the agent name and leaves user messages unlabeled', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('Hello, I want to discuss the requirement')).toBeInTheDocument();
    });

    // The AI side carries the agent name; the user side no longer has a "You" label (Codex style)
    expect(screen.getAllByText('Agent-X').length).toBeGreaterThan(0);
    expect(screen.queryByText('You')).not.toBeInTheDocument();
    expect(screen.getByText('Sure, please share your thoughts')).toBeInTheDocument();
  });

  it('opens a reported artifact from a historical clarification reply', async () => {
    const path = 'docs-100/participation-demo.html';
    const localPath = `/Users/caihe/autowonder_workspaces/conversations/conv_1/${path}`;
    const conversation = {
      ...makeConversation(1, 'Please generate an interactive demo'),
      turns: [
        { id: 10, direction: 'IN', content: 'Please generate an interactive demo', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:00' },
        { id: 11, direction: 'OUT', content: `Demo generated: \`${path}\`, full path: ${localPath}`, status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
      ],
    };
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversation] })),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation })),
      http.get('/api/artifacts/71/download', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 'https://oss.example/demo.html' })),
    );
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Demo</html>', { status: 200 })));
    const createObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const revokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:demo'), configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    renderPanel({ artifacts: [{
      id: 71, workitemId: 100, dispatchId: 8, name: path,
      type: 'DELIVERABLE', size: 128, gmtCreate: '2026-01-01T00:00:02',
    }] });

    const links = await screen.findAllByTestId('artifact-inline-link');
    expect(links).toHaveLength(2);
    fireEvent.click(links[0]);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByTestId('clarification-artifact-browser')).toBeInTheDocument();
    expect(document.querySelector('.aw-clarify-artifact-browser')).not.toBeNull();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'false');
    expect(document.querySelector('.ant-modal')).toBeNull();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/artifacts/71/preview', expect.any(Object)));
    fireEvent.click(screen.getByRole('button', { name: 'Maximize preview' }));
    expect(document.querySelector('.aw-clarify-artifact-browser.is-maximized')).not.toBeNull();
    expect(screen.queryByTestId('resize-handle-horizontal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore preview' }));
    expect(document.querySelector('.aw-clarify-artifact-browser.is-maximized')).toBeNull();
    const resizeHandle = screen.getByTestId('resize-handle-horizontal');
    vi.spyOn(screen.getByTestId('clarification-artifact-browser'), 'getBoundingClientRect')
      .mockReturnValue({ width: 560 } as DOMRect);
    resizeHandle.setPointerCapture = vi.fn();
    firePointer('pointerdown', resizeHandle, { clientX: 500 });
    firePointer('pointermove', resizeHandle, { clientX: 460 });
    expect(screen.getByTestId('clarification-artifact-browser')).toHaveStyle({ width: '600px' });
    firePointer('pointerup', resizeHandle, { clientX: 460 });
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:demo'));
    vi.unstubAllGlobals();
    if (createObjectURL) Object.defineProperty(URL, 'createObjectURL', createObjectURL);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', revokeObjectURL);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
  });

  it('refreshes artifact and requirement document lists when polling settles a reply', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [PROCESSING_CONVERSATION] })),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: PROCESSING_CONVERSATION })),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    render(
      <QueryClientProvider client={client}>
        <WorkitemClarificationPanel workitemId="100" initialConversationId={1} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Please provide a plan')).toBeInTheDocument();

    act(() => {
      client.setQueryData(['workitem', '100', 'clarification-conversation', 1], {
        ...PROCESSING_CONVERSATION,
        processingStatus: 'COMPLETED',
        processingTurnId: null,
      });
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workitem', '100', 'artifacts'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workitem', '100', 'requirement-documents'] });
    });
  });

  it('distinguishes user and AI messages: bubble for user, flat for AI', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('Hello, I want to discuss the requirement')).toBeInTheDocument();
    });

    // The user side is still a bubble with a background color
    const userMsg = screen.getByText('Hello, I want to discuss the requirement').closest('[data-testid="clarification-user-bubble"]');
    expect(userMsg).not.toBeNull();
    expect(userMsg).toHaveStyle({ borderRadius: '8px' });
    const client = new QueryClient();
    client.setQueryData(['workitem', '100', 'clarification-conversation', 1], makeConversation(1, 'User bubble theme check'));
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    const html = renderToStaticMarkup(<QueryClientProvider client={client}>
      <WorkitemClarificationPanel workitemId="100" initialConversationId={1} />
    </QueryClientProvider>);
    const bubbleMarkup = html.match(/<div[^>]*data-testid="clarification-user-bubble"[^>]*>/)?.[0];
    expect(bubbleMarkup).toContain('background-color:var(--aw-gray-bg)');
    client.clear();

    // AI side is flat: first confirm the AI text really rendered (otherwise the toBeNull below would pass vacuously),
    // then prove no ancestor bubble with a background-color can be found walking up from the text
    const aiText = screen.getByText('Sure, please share your thoughts');
    expect(aiText).toBeInTheDocument();
    const aiBlock = screen.getByTestId('clarification-agent-block');
    expect(aiBlock).toContainElement(aiText);
    expect(aiText.closest('[data-testid="clarification-user-bubble"]')).toBeNull();

    // Same protection as the streaming state (clarification-streaming-bubble already has it): excluding ancestor backgrounds is not enough;
    // adding background/border inline on this layer must also fail, otherwise the flat design could be quietly changed back to a bubble
    expect(aiBlock.style.backgroundColor).toBe('');
    expect(aiBlock.style.border).toBe('');
  });

  it('renders user messages via MarkdownView without pre-wrap on either side', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    renderPanel();

    await waitFor(() => {
      expect(screen.getByText('Hello, I want to discuss the requirement')).toBeInTheDocument();
    });

    // The input is already a Markdown editor, so user messages also render through markdown;
    // the bubble must not carry pre-wrap: newlines between block elements would render as literal blank lines.
    const userBubble = screen.getByText('Hello, I want to discuss the requirement').closest('[data-testid="clarification-user-bubble"]');
    expect(userBubble).not.toBeNull();
    expect(userBubble).not.toHaveStyle({ whiteSpace: 'pre-wrap' });
    expect(userBubble!.querySelector('.aw-clarify-md')).not.toBeNull();

    // the agent markdown flat container must not carry pre-wrap either
    const aiBlock = screen.getByTestId('clarification-agent-block');
    expect(aiBlock).not.toHaveStyle({ whiteSpace: 'pre-wrap' });
  });

  it('scopes the completed AI reply markdown with the aw-clarify-md class', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    renderPanel();

    // The light styles for code blocks/tables/quotes all hang under the .aw-clarify-md scope (clarification.css).
    // This class was previously only asserted in ConversationEventView's cases; if the main path (TurnBubble)
    // drops it, all markdown styles silently break while tests stay green.
    const aiBlock = await screen.findByTestId('clarification-agent-block');
    const markdown = aiBlock.querySelector('.aw-clarify-md');
    expect(markdown).not.toBeNull();
    expect(markdown).toContainElement(screen.getByText('Sure, please share your thoughts'));
  });

  it('renders the streaming reply with the same flat style as completed replies', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const processingConversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: 'PROCESSING', processingTurnId: 3,
      lastTurnAt: '2026-01-01T00:00:02', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING', error: null, gmtCreate: '2026-01-01T00:00:02' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [processingConversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: processingConversation }),
      ),
    );

    renderPanel();
    await screen.findByText('Please provide a plan');
    await waitFor(() => expect(realtime.callback).not.toBeNull());

    act(() => {
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 3, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'Streaming reply in progress' } },
      });
    });

    // During the reply and in the completed state use the same agentBlockStyle(), keeping rendering consistent before and after
    const bubble = await screen.findByTestId('clarification-streaming-bubble');
    await waitFor(() => expect(bubble.textContent).toContain('Streaming reply in progress'));
    expect(bubble).toHaveStyle({
      fontSize: '13px',
      lineHeight: '22px',
    });
    expect(bubble.style.backgroundColor).toBe('');
    expect(bubble.style.border).toBe('');
    expect(bubble.textContent).toContain('Streaming reply in progress');
  });

  it('does not render a cross-turn concatenated ghost bubble after the reply is persisted (workitem 50720)', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();

    // Mutable conversation state: second round processing; the event stream accumulates events from both the first and second rounds
    let conversationState: {
      id: number; agentId: number; agentName: string; channelConversationId: string;
      status: string; executorOnline: boolean; streamingSupported: boolean;
      cliSessionRef: string | null; processingStatus: string | null; processingTurnId: number | null;
      lastTurnAt: string; gmtCreate: string;
      turns: Array<{ id: number; direction: string; content: string; status: string; error: string | null; gmtCreate: string }>;
    } = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: 'PROCESSING', processingTurnId: 3,
      lastTurnAt: '2026-01-01T00:00:02', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 1, direction: 'INBOUND', content: 'Hello there', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:00' },
        { id: 2, direction: 'OUTBOUND', content: 'First-round reply', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
        { id: 3, direction: 'INBOUND', content: 'Second-round question', status: 'PROCESSING', error: null, gmtCreate: '2026-01-01T00:00:02' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversationState] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversationState }),
      ),
    );
    mockLatestClarificationConversation();

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={queryClient}>
        <WorkitemClarificationPanel workitemId="100" />
      </QueryClientProvider>,
    );
    await screen.findByText('Second-round question');
    await waitFor(() => expect(realtime.callback).not.toBeNull());

    // Events keep accumulating within the conversation: includes the first round's late event and the second round's streaming reply
    act(() => {
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 1, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'First-round reply' } },
      });
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 1, eventSeq: 2, eventType: 'status', payload: { type: 'status', status: 'completed' } },
      });
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 3, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'Second-round reply' } },
      });
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 3, eventSeq: 2, eventType: 'status', payload: { type: 'status', status: 'completed' } },
      });
    });

    // Reply persisted: the conversation query flips to no processing turn (the old implementation would render
    // a third bubble concatenating "first-round reply + second-round reply" at this point)
    conversationState = {
      ...conversationState,
      processingStatus: null,
      processingTurnId: null,
      turns: [
        ...conversationState.turns.map((t) => (t.id === 3 ? { ...t, status: 'COMPLETED' } : t)),
        { id: 4, direction: 'OUTBOUND', content: 'Second-round reply', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:03' },
      ],
    };
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ['workitem', '100', 'clarification-conversation', 1],
      });
    });

    await waitFor(() => {
      expect(screen.getByText('Second-round reply')).toBeInTheDocument();
    });
    // No cross-turn concatenated third bubble may appear
    expect(view.container.textContent).not.toContain('First-round replySecond-round reply');
    // The streaming bubble is gone with persistence; the persisted reply renders only once
    expect(screen.queryByTestId('clarification-streaming-bubble')).toBeNull();
    expect(screen.getAllByText('Second-round reply')).toHaveLength(1);
  });

  it('auto-follow scrolls instantly and programmatic scroll events do not break bottom following', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    renderPanel();

    // jsdom has no Element.prototype.scrollTo; mock it per element (same approach as the R4 cases)
    const scrollEl = await screen.findByTestId('clarification-message-scroll');
    const scrollToMock = vi.fn();
    (scrollEl as unknown as { scrollTo: unknown }).scrollTo = scrollToMock;
    Object.defineProperty(scrollEl, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, value: 300 });

    // Follow scrolling uses instant scrolling to avoid smooth-animation intermediate states being misjudged as "not at bottom"
    await waitFor(() => expect(scrollToMock).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'auto' }),
    ));

    // A bottom scroll event received after programmatic scrolling to the bottom does not turn follow off
    Object.defineProperty(scrollEl, 'scrollTop', { configurable: true, value: 700 });
    fireEvent.scroll(scrollEl);
    expect(screen.queryByLabelText('Back to bottom')).toBeNull();

    // A real user scroll up away from the bottom still pauses follow (the back-to-bottom button appears),
    // and no new auto-scroll is triggered while follow is paused
    scrollToMock.mockClear();
    Object.defineProperty(scrollEl, 'scrollTop', { configurable: true, value: 100 });
    fireEvent.scroll(scrollEl);
    expect(await screen.findByLabelText('Back to bottom')).toBeInTheDocument();
    expect(scrollToMock).not.toHaveBeenCalled();

    // Even with new streaming content while follow is paused, no more auto-scrolling
    await waitFor(() => expect(realtime.callback).not.toBeNull());
    act(() => {
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 2, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'New content after follow paused' } },
      });
    });
    await waitFor(() => expect(scrollToMock).not.toHaveBeenCalled());
  });

  it('turns completed streamed text into an AI bubble without waiting for the next user reply', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const processingConversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: 'PROCESSING', processingTurnId: 3,
      lastTurnAt: '2026-01-01T00:00:02', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'PROCESSING', error: null, gmtCreate: '2026-01-01T00:00:02' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [processingConversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: processingConversation }),
      ),
    );

    const view = renderPanel();
    await screen.findByText('Please provide a plan');
    await waitFor(() => expect(realtime.callback).not.toBeNull());

    act(() => {
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 3, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'Final plan' } },
      });
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: { conversationId: 1, turnId: 3, eventSeq: 2, eventType: 'status', payload: { type: 'status', status: 'completed' } },
      });
    });

    expect(await screen.findByText('Final plan')).toBeInTheDocument();
    expect(view.container.querySelector('.ant-spin')).toBeNull();
  });

  it('does not keep spinning after the AI reply is already persisted', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const processingConversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: 'PROCESSING', processingTurnId: 3,
      lastTurnAt: '2026-01-01T00:00:03', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 3, direction: 'INBOUND', content: 'Please provide a plan', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:02' },
        { id: 4, direction: 'OUTBOUND', content: 'Please choose A, B, or C', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:03' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [processingConversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: processingConversation }),
      ),
    );

    const view = renderPanel();

    expect(await screen.findByText('Please choose A, B, or C')).toBeInTheDocument();
    expect(view.container.querySelector('.ant-spin')).toBeNull();
  });

  it('sends message on Shift+Enter in the default send mode', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    let submitCalled = false;
    server.use(
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', () => {
        submitCalled = true;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );
    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await screen.findByText('Hello, I want to discuss the requirement');
    await typeComposer('Hello');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    await waitFor(() => expect(submitCalled).toBe(true));
  });

  it('restores the message and reports an error when sending fails', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    server.use(
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', () =>
        HttpResponse.json(
          { success: false, code: 'SEND_FAILED', message: 'Send failed', traceId: null, data: null },
          { status: 500 },
        ),
      ),
    );
    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await typeComposer('Please keep this message');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });

    await waitFor(() => expect(textarea).toHaveValue('Please keep this message'));
    expect(await screen.findByText('Could not send the message. Please try again.')).toBeInTheDocument();
  });

  it('renders backend IN and INBOUND turns as user messages', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const conversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: false,
      cliSessionRef: null, processingStatus: null, processingTurnId: null,
      lastTurnAt: '2026-01-01T00:00:01', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 7, direction: 'IN', content: 'My requirement', status: 'PROCESSING', error: null, gmtCreate: '2026-01-01T00:00:01' },
        { id: 8, direction: 'INBOUND', content: 'Historical requirement', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:02' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation }),
      ),
    );

    renderPanel();

    expect(await screen.findByText('My requirement')).toBeInTheDocument();
    expect(screen.getByText('Historical requirement')).toBeInTheDocument();
    // The "You" label was removed per plan A; the user side is now evidenced by "right alignment (.aw-cl-turn.user) + user bubble background"
    const userRowOf = (text: string) => {
      const bubble = screen.getByText(text).closest('[data-testid="clarification-user-bubble"]');
      expect(bubble).toHaveStyle({ borderRadius: '8px' });
      const row = bubble!.closest('.aw-cl-turn.user');
      expect(row).not.toBeNull();
      return row as HTMLElement;
    };
    expect(userRowOf('My requirement')).toBeInTheDocument();
    expect(userRowOf('Historical requirement')).toBeInTheDocument();
    // Neither message should go through the AI flat branch
    expect(screen.queryByTestId('clarification-agent-block')).toBeNull();
  });

  it('renders persisted AI replies as markdown', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const conversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: null, processingTurnId: null,
      lastTurnAt: '2026-01-01T00:00:03', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 3, direction: 'IN', content: 'Please provide a plan', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:02' },
        { id: 4, direction: 'OUT', content: '**Requirement goal**: clarification complete', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:03' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation }),
      ),
    );

    renderPanel();

    expect((await screen.findByText('Requirement goal')).tagName).toBe('STRONG');
  });

  it('renders persisted user messages as markdown too', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const richMarkdown = '**My goal**: [Document](https://example.com)\n\n- [x] Key point one\n\n| Item | Status |\n| --- | --- |\n| Clarification | Done |';
    const conversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: null, processingTurnId: null,
      lastTurnAt: '2026-01-01T00:00:02', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 3, direction: 'IN', content: richMarkdown, status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:02' },
        { id: 4, direction: 'OUT', content: richMarkdown, status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:03' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation }),
      ),
    );

    renderPanel();

    const userBubble = await screen.findByTestId('clarification-user-bubble');
    const agentBlock = screen.getByTestId('clarification-agent-block');
    for (const message of [userBubble, agentBlock]) {
      expect(message.querySelector('strong')).toHaveTextContent('My goal');
      expect(message.querySelector('a')).toHaveAttribute('href', 'https://example.com');
      expect(message.querySelector('input[type="checkbox"]')).toBeChecked();
      expect(message.querySelector('table')).toHaveTextContent('Clarification');
    }
  });

  it('does not send on plain Enter in the default send mode and preserves input content', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    let submitCalled = false;
    server.use(
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', () => {
        submitCalled = true;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );
    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await typeComposer('First line');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter' });
    await new Promise((r) => setTimeout(r, 100));
    expect(submitCalled).toBe(false);
    expect(textarea).toHaveValue('First line');
  });

  it('does not send when Enter is pressed during IME composition', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    mockConversationWithTurns(42);
    let submitCalled = false;
    server.use(
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', () => {
        submitCalled = true;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );
    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await typeComposer('Candidate');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true, isComposing: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(submitCalled).toBe(false);
    expect(textarea).toHaveValue('Candidate');
  });

  it('renders a placeholder and error for AI turns persisted with empty content', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const conversation = {
      id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: null, processingTurnId: null,
      lastTurnAt: '2026-01-01T00:00:03', gmtCreate: '2026-01-01T00:00:00',
      turns: [
        { id: 3, direction: 'IN', content: 'Answer to question 9', status: 'COMPLETED', error: null, gmtCreate: '2026-01-01T00:00:02' },
        { id: 4, direction: 'OUT', content: '', status: 'FAILED', error: 'provider error', gmtCreate: '2026-01-01T00:00:03' },
      ],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [conversation] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation }),
      ),
    );

    renderPanel();

    expect(await screen.findByText('Answer to question 9')).toBeInTheDocument();
    expect(screen.getByText('(No content returned)')).toBeInTheDocument();
    expect(screen.getByText('provider error')).toBeInTheDocument();
  });

  it('auto creates a conversation when switching to an agent without history', async () => {
    let createCalls = 0;
    const created = {
      id: 9, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-9',
      status: 'ACTIVE', executorOnline: true, streamingSupported: true,
      cliSessionRef: null, processingStatus: null, processingTurnId: null,
      lastTurnAt: null, gmtCreate: '2026-01-01T00:00:00', turns: [],
    };
    mockSquads();
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', async ({ request }) => {
        createCalls += 1;
        const body = await request.json() as { agentId?: number };
        expect(body.agentId).toBe(42);
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created });
      }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
      ),
    );

    renderPanel();

    await pickSquadAgent();

    await waitFor(() => expect(createCalls).toBe(1));
    expect(await screen.findByPlaceholderText('Enter a message...')).toBeInTheDocument();
    expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
  });

  it('does not auto-retry a failed conversation creation; manual retry via New conversation still works', async () => {
    let createCalls = 0;
    mockSquads();
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', () => {
        createCalls += 1;
        return HttpResponse.json(
          { success: false, code: 'CREATE_FAILED', message: 'Create failed', traceId: null, data: null },
          { status: 500 },
        );
      }),
    );

    renderPanel();

    await pickSquadAgent();

    await waitFor(() => expect(createCalls).toBe(1));
    expect(await screen.findByText('Could not create a conversation automatically. Click “New conversation” to try again.')).toBeInTheDocument();

    // Give effects time to re-run; a regression would fire more POSTs here.
    await new Promise((r) => setTimeout(r, 200));
    expect(createCalls).toBe(1);
    expect(screen.getByText('No conversations yet')).toBeInTheDocument();

    fireEvent.click(screen.getByText('New conversation'));
    await waitFor(() => expect(createCalls).toBe(2));
  });

  it('lists current-agent sessions and loads messages from the selected historical session', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Latest session message', {
      gmtCreate: '2026-01-02T00:00:00', lastTurnAt: '2026-01-02T01:02:03',
    });
    const historical = makeConversation(101, 'Historical session message', {
      gmtCreate: '2026-01-01T00:00:00', lastTurnAt: '2026-01-01T01:02:03',
    });
    let listedAgentId: string | null = null;
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', ({ request }) => {
        listedAgentId = new URL(request.url).searchParams.get('agentId');
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [latest, historical] });
      }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = [latest, historical].find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();

    expect(await screen.findByText('Latest session message')).toBeInTheDocument();
    await waitFor(() => expect(listedAgentId).toBe('42'));
    expect(screen.getByPlaceholderText('Enter a message...')).toHaveValue('');

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    expect(await screen.findByText(/Conversation #101/)).toBeInTheDocument();
    expect(screen.getAllByText(/Conversation #202/)).not.toHaveLength(0);
    expect(screen.getByText(`Last active ${new Date('2026-01-01T01:02:03').toLocaleString('zh-CN')}`)).toBeInTheDocument();
    expect(screen.getByText(`Created ${new Date('2026-01-01T00:00:00').toLocaleString('zh-CN')}`)).toBeInTheDocument();
    expect(screen.getAllByText(`Last active ${new Date('2026-01-02T01:02:03').toLocaleString('zh-CN')}`)).not.toHaveLength(0);
    expect(screen.getAllByText(`Created ${new Date('2026-01-02T00:00:00').toLocaleString('zh-CN')}`)).not.toHaveLength(0);

    fireEvent.click(screen.getByText(/Conversation #101/));

    expect(await screen.findByText('Historical session message')).toBeInTheDocument();
    expect(screen.queryByText('Latest session message')).toBeNull();
  });

  it('does not inject a bootstrap prompt when an existing session detail fails to load', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Latest session message');
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [latest] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
        HttpResponse.json(
          { success: false, code: 'BOOM', message: 'Load failed', traceId: null, data: null },
          { status: 500 },
        ),
      ),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');

    // History unknown (defect 1): explicit error instead of blank, input restricted, and no bootstrap prompt stuffed in
    expect(await screen.findByTestId('clarification-history-error')).toBeInTheDocument();
    expect(textarea).toHaveValue('');
    expect(textarea).toBeDisabled();
  });

  it('does not render old realtime thinking after selecting a historical conversation', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Latest session message', { processing: true });
    const historical = makeConversation(101, 'Historical session message');
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [latest, historical] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = Number(params.conversationId) === historical.id ? historical : latest;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();
    await screen.findByText('Latest session message');
    await waitFor(() => expect(realtime.callback).not.toBeNull());
    act(() => {
      realtime.callback!({
        type: 'CONVERSATION_TURN_EVENT',
        payload: {
          conversationId: latest.id,
          turnId: latest.processingTurnId,
          eventSeq: 1,
          eventType: 'thinking',
          payload: { type: 'thinking', content: 'Old session streaming thought' },
        },
      });
    });
    expect(await screen.findByText('Old session streaming thought')).toBeInTheDocument();

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #101/));

    expect(await screen.findByText('Historical session message')).toBeInTheDocument();
    expect(screen.queryByText('Old session streaming thought')).toBeNull();
  });

  it('clears a draft before switching to another squad member', async () => {
    const agentAConversation = {
      ...makeConversation(201, 'Agent A session message'),
      agentId: 42,
      agentName: 'Agent-X',
    };
    const agentBConversation = {
      ...makeConversation(202, 'Agent B session message'),
      agentId: 77,
      agentName: 'Agent-Y',
    };
    server.use(
      http.get('/api/squads', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [
              { id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' },
              { id: 11, name: 'Clarification squad', description: '', memberCount: 1, gmtCreate: '' },
            ],
            total: 2, pageNum: 1, pageSize: 100,
          },
        }),
      ),
      http.get('/api/squads/:squadId/members', ({ params }) =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: Number(params.squadId) === 9
            ? [{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }]
            : [{ agentId: 77, agentName: 'Agent-Y', roleCode: 'AW_CR' }],
        }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations', ({ request }) => {
        const agentId = new URL(request.url).searchParams.get('agentId');
        const conversations = agentId === '42' ? [agentAConversation] : [agentBConversation];
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversations });
      }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = Number(params.conversationId) === 201 ? agentAConversation : agentBConversation;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });

    renderPanel();

    await screen.findByPlaceholderText('Enter a message...');
    await screen.findByText('Agent A session message');
    await typeComposer('Draft belonging only to agent A');

    const switchButton = screen.getByRole('button', { name: 'Switch agent' });
    expect(switchButton.querySelector('[data-glyph="transfer"]')).toBeInTheDocument();
    fireEvent.click(switchButton);

    const squadSelect = await screen.findByRole('combobox');
    await waitFor(() => expect(squadSelect).not.toBeDisabled());
    fireEvent.mouseDown(squadSelect);
    fireEvent.click(await screen.findByText('Clarification squad'));
    fireEvent.click(await screen.findByRole('button', { name: /Agent-Y/ }));

    expect(await screen.findByText('Agent B session message')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter a message...')).toHaveValue('');
  });

  it('clears a draft before creating a new conversation', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const existing = makeConversation(202, 'Current session message');
    const created = { ...makeConversation(303, 'New session message'), turns: [] };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [existing, created] }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = Number(params.conversationId) === created.id ? created : existing;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await screen.findByText('Current session message');
    await typeComposer('Draft that must not carry into the new session');

    fireEvent.click(screen.getByRole('button', { name: /New conversation/ }));

    await waitFor(() => expect(screen.getByTestId('clarification-conversation-select')).toHaveTextContent('Conversation #303'));
    await waitFor(() => expect(textarea).toHaveValue('Please read work item #100 using the platform MCP and clarify the requirements with me.'));
  });

  it('submits to the historical conversation after switching back to it', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Latest session message', { gmtCreate: '2026-01-02T00:00:00' });
    const historical = makeConversation(101, 'Historical session message');
    let submittedUrl = '';
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [latest, historical] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = [latest, historical].find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', ({ request }) => {
        submittedUrl = request.url;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );

    renderPanel();
    await screen.findByText('Latest session message');

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #101/));
    expect(await screen.findByText('Historical session message')).toBeInTheDocument();

    const textarea = screen.getByPlaceholderText('Enter a message...');
    await typeComposer('Continue the historical session');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });

    await waitFor(() => expect(submittedUrl).toContain('/clarification-conversations/101/turns'));
  });

  it('keeps existing sessions selectable after creating a new conversation', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const historical = makeConversation(101, 'Historical session message');
    const created = makeConversation(303, 'New session message', { gmtCreate: '2026-01-03T00:00:00' });
    const conversations = [historical];
    let createCalls = 0;
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversations }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', () => {
        createCalls += 1;
        conversations.unshift(created);
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created });
      }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = conversations.find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();
    await screen.findByText('Historical session message');

    fireEvent.click(screen.getByRole('button', { name: /New conversation/ }));

    await waitFor(() => expect(createCalls).toBe(1));
    await waitFor(() => expect(screen.getByTestId('clarification-conversation-select')).toHaveTextContent('Conversation #303'));

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    expect((await screen.findAllByText(/Conversation #303/)).length).toBeGreaterThan(1);
    expect(screen.getAllByText(/Conversation #101/)).not.toHaveLength(0);
    fireEvent.click(screen.getByText(/Conversation #101/));

    expect(await screen.findByText('Historical session message')).toBeInTheDocument();
  });

  it('disables historical-session selection until a new conversation request completes', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Current session message');
    const historical = makeConversation(101, 'Historical session message');
    const created = makeConversation(303, 'New session message');
    const conversations = [latest, historical];
    let resolveCreate: (() => void) | undefined;
    const createGate = new Promise<void>((resolve) => {
      resolveCreate = resolve;
    });
    let createStarted = false;
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversations }),
      ),
      http.post('/api/workitems/:workitemId/clarification-conversations', async () => {
        createStarted = true;
        await createGate;
        conversations.unshift(created);
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created });
      }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = conversations.find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();
    await screen.findByText('Current session message');
    fireEvent.click(screen.getByRole('button', { name: /New conversation/ }));
    await waitFor(() => expect(createStarted).toBe(true));

    const selector = screen.getByTestId('clarification-conversation-select');
    expect(within(selector).getByRole('combobox')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Switch agent' })).toBeDisabled();
    expect(screen.getByPlaceholderText('Enter a message...')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();

    resolveCreate!();
    await waitFor(() => expect(selector).toHaveTextContent('Conversation #303'));
  });

  it('clears the draft on session change and keeps a processing session composer disabled', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const processing = makeConversation(202, 'Processing session message', {
      processing: true, gmtCreate: '2026-01-02T00:00:00',
    });
    const historical = makeConversation(101, 'Continuable historical session message');
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [processing, historical] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = [processing, historical].find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    expect(await screen.findByText('Processing session message')).toBeInTheDocument();
    expect(textarea).toBeDisabled();

    let selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #101/));
    expect(await screen.findByText('Continuable historical session message')).toBeInTheDocument();
    await waitFor(() => expect(textarea).not.toBeDisabled());
    await typeComposer('Draft that must not carry into the processing session');

    selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #202/));

    await waitFor(() => {
      expect(textarea).toBeDisabled();
      expect(textarea).toHaveValue('');
    });
  });

  it('prefills the prompt after selecting an empty historical session', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Current session message');
    const historical = {
      ...makeConversation(101, 'Message that should not be shown'),
      agentName: 'Empty-history session agent',
      turns: [],
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [latest, historical] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = [latest, historical].find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await screen.findByText('Current session message');

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #101/));

    await screen.findByText('Empty-history session agent');
    await waitFor(() => expect(textarea).toHaveValue('Please read work item #100 using the platform MCP and clarify the requirements with me.'));
  });

  it('does not restore a failed send draft into a different selected session', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const latest = makeConversation(202, 'Current session message');
    const historical = makeConversation(101, 'Historical session message');
    let resolveFailedSubmit: (() => void) | undefined;
    const failedSubmit = new Promise<void>((resolve) => {
      resolveFailedSubmit = resolve;
    });
    let submitStarted = false;
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [latest, historical] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
        const conversation = [latest, historical].find((item) => item.id === Number(params.conversationId));
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversation });
      }),
      http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns', async () => {
        submitStarted = true;
        await failedSubmit;
        return HttpResponse.json(
          { success: false, code: 'SEND_FAILED', message: 'Send failed', traceId: null, data: null },
          { status: 500 },
        );
      }),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await screen.findByText('Current session message');
    await typeComposer('Draft belonging only to the current session');
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    await waitFor(() => expect(submitStarted).toBe(true));

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #101/));
    await screen.findByText('Historical session message');

    resolveFailedSubmit!();
    await screen.findByText('Could not send the message. Please try again.');
    expect(textarea).toHaveValue('');
  });

  it('keeps the composer disabled until a processing session detail has loaded', async () => {
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    const processing = makeConversation(202, 'Processing session message', { processing: true });
    let resolveDetail: (() => void) | undefined;
    const detailGate = new Promise<void>((resolve) => {
      resolveDetail = resolve;
    });
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [processing] }),
      ),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', async () => {
        await detailGate;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: processing });
      }),
    );

    renderPanel();
    const textarea = await screen.findByPlaceholderText('Enter a message...');
    await waitFor(() => expect(resolveDetail).toBeTypeOf('function'));
    expect(textarea).toBeDisabled();

    resolveDetail!();
    expect(await screen.findByText('Processing session message')).toBeInTheDocument();
  });

  describe('input height resize', () => {
    beforeEach(() => {
      if (!Element.prototype.setPointerCapture) {
        Element.prototype.setPointerCapture = vi.fn();
      }
      document.body.style.userSelect = '';
    });

    it('computes the height upper limit as panel height × 60% with a 32px floor', () => {
      expect(computeInputHeightMax(400)).toBe(240);
      expect(computeInputHeightMax(280)).toBe(168);
      // floor(40 × 0.6) = 24 → floored by the 32px minimum
      expect(computeInputHeightMax(40)).toBe(32);
      // When the panel height is unknown, compute with the 280px fallback
      expect(computeInputHeightMax(0)).toBe(168);
      expect(computeInputHeightMax(Number.NaN)).toBe(168);
    });

    it('defaults the auto-mode input to 6 rows and disables autoSize in manual mode', () => {
      expect(CLARIFICATION_INPUT_DEFAULT_ROWS).toBe(6);
      expect(clarificationInputAutoSize(null)).toEqual({ minRows: 6, maxRows: 6 });
      // In manual fixed-height mode autoSize is disabled and the inline height takes over
      expect(clarificationInputAutoSize(120)).toBe(false);
      expect(clarificationInputAutoSize(32)).toBe(false);
    });

    it('renders the default 6-row auto mode without a fixed height and exposes a vertical resize handle', async () => {
      const { composer } = await renderActiveConversation();
      // Auto mode: no manual fixed height applied (height bounded by minHeight/maxHeight,
      // overflowY scrolling retained)
      expect(composer.style.height).toBe('');
      const handle = screen.getByTestId('resize-handle-vertical');
      expect(handle).toHaveStyle({ cursor: 'row-resize' });
      expect(handle).toBeEmptyDOMElement();
      expect((handle.parentElement as HTMLElement).style.borderTop).toBe('');
    });

    it('switches to a fixed height on drag and clamps to [32px, panel height × 60%]', async () => {
      const { view, composer } = await renderActiveConversation();
      const panel = view.container.firstChild as HTMLElement;
      const wrapper = composer.parentElement as HTMLElement;
      mockElementHeight(panel, 400);
      mockElementHeight(wrapper, 60);

      const handle = screen.getByTestId('resize-handle-vertical');
      firePointer('pointerdown', handle, { clientX: 0, clientY: 200 });
      // Drag up 100px → 60 + 100 = 160, entering manual fixed-height mode
      firePointer('pointermove', handle, { clientX: 0, clientY: 100 });
      expect(composer).toHaveStyle({ height: '160px', overflowY: 'auto' });

      // Keep dragging up past the cap: 60 + 200 = 260 → clamped to 400 × 0.6 = 240
      firePointer('pointermove', handle, { clientX: 0, clientY: 0 });
      expect(composer).toHaveStyle({ height: '240px' });

      // Drag down past the floor → clamped to 32
      firePointer('pointermove', handle, { clientX: 0, clientY: 400 });
      expect(composer).toHaveStyle({ height: '32px' });

      firePointer('pointerup', handle, { clientX: 0, clientY: 400 });
      // After the drag ends, movement no longer changes the height
      firePointer('pointermove', handle, { clientX: 0, clientY: 100 });
      expect(composer).toHaveStyle({ height: '32px' });
    });

    it('restores auto sizing mode when the handle is double clicked', async () => {
      const { view, composer } = await renderActiveConversation();
      mockElementHeight(view.container.firstChild as HTMLElement, 400);
      mockElementHeight(composer.parentElement as HTMLElement, 60);

      const handle = screen.getByTestId('resize-handle-vertical');
      firePointer('pointerdown', handle, { clientX: 0, clientY: 200 });
      firePointer('pointermove', handle, { clientX: 0, clientY: 100 });
      expect(composer).toHaveStyle({ height: '160px' });
      firePointer('pointerup', handle, { clientX: 0, clientY: 100 });

      fireEvent.doubleClick(handle);
      // Double-click returns to auto mode: the manual fixed height is removed (overflowY:auto retained;
      // auto mode still relies on maxHeight to bound scrolling)
      expect(composer.style.height).not.toBe('160px');
    });

    it('re-clamps a stored manual height after the panel shrinks', async () => {
      const { view, composer } = await renderActiveConversation();
      const panel = view.container.firstChild as HTMLElement;
      mockElementHeight(panel, 400);
      mockElementHeight(composer.parentElement as HTMLElement, 60);

      const handle = screen.getByTestId('resize-handle-vertical');
      firePointer('pointerdown', handle, { clientX: 0, clientY: 200 });
      firePointer('pointermove', handle, { clientX: 0, clientY: 0 });
      expect(composer).toHaveStyle({ height: '240px' });
      firePointer('pointerup', handle, { clientX: 0, clientY: 0 });

      // After the panel is shrunk by dragging (50386), the stored manual height converges to the new cap
      mockElementHeight(panel, 200);
      await typeComposer('Trigger a re-render');
      expect(composer).toHaveStyle({ height: '120px' });
    });

    it('keeps the composer bordered via the controlBorder token in both height modes', async () => {
      // The token is now consumed by the .aw-markdown-composer class (markdownComposer.css:
      // border: 1px solid var(--aw-border)). jsdom's CSSOM drops var(),
      // so assert the class is attached and both height branches carry the style on the editor root.
      const { view, composer } = await renderActiveConversation();
      expect(CLARIFICATION_THEME.controlBorder).toBe('var(--aw-border)');
      expect(composer).toHaveClass('aw-markdown-composer');

      const panel = view.container.firstChild as HTMLElement;
      mockElementHeight(panel, 400);
      mockElementHeight(composer.parentElement as HTMLElement, 60);
      const handle = screen.getByTestId('resize-handle-vertical');
      firePointer('pointerdown', handle, { clientX: 0, clientY: 200 });
      firePointer('pointermove', handle, { clientX: 0, clientY: 100 });
      // After entering the manual fixed-height branch the style still lands on the same node
      expect(composer).toHaveClass('aw-markdown-composer');
      expect(composer).toHaveStyle({ height: '160px' });
    });
  });

  describe('fullscreen reading column', () => {
    /** Input row = the composer container (the node where fullscreenColumnStyle merges into that flex column). */
    function composerColumn(): HTMLElement {
      return screen.getByTestId('clarification-composer');
    }

    /** Work item 53035: in fullscreen the body/picker/input row share one centered column (1080 cap),
     *  with left/right margins from the outer container's padding. All three nodes must be pinned. */
    function expectFullscreenColumn(column: HTMLElement) {
      expect(column.style.width).toBe('100%');
      expect(column).toHaveStyle({ minWidth: 0, overflowWrap: 'break-word' });
      expect(column.style.maxWidth).toBe('1080px');
      expect(column.style.marginLeft).toBe('auto');
      expect(column.style.marginRight).toBe('auto');
    }

    it('fills the viewport with the body column inside the scroll container when fullscreen', async () => {
      await renderActiveConversation({ fullscreen: true });

      const scroll = screen.getByTestId('clarification-message-scroll');
      const column = screen.getByTestId('clarification-content-column');
      // The scrolling element must still be the scrollRef layer: the full-width column lives inside it
      expect(scroll).toContainElement(column);
      expect(column).toContainElement(await screen.findByText('Hello, I want to discuss the requirement'));
      expectFullscreenColumn(column);

      const inputRow = composerColumn();
      expectFullscreenColumn(inputRow);
      // Filling is only an overlay; the flex row's own layout must not be overridden
      expect(inputRow.style.display).toBe('flex');
      const handle = screen.getByTestId('resize-handle-vertical');
      expect(handle).toBeEmptyDOMElement();
      expect((handle.parentElement as HTMLElement).style.borderTop).toBe('');
    });

    it('leaves the docked panel unconstrained so the narrow column keeps full width', async () => {
      await renderActiveConversation();

      const column = screen.getByTestId('clarification-content-column');
      expect(column).toContainElement(await screen.findByText('Hello, I want to discuss the requirement'));
      expect(column.style.maxWidth).toBe('');
      expect(column.style.margin).toBe('');
      expect(column.style.width).toBe('');
      expect(column.style.minWidth).toBe('');

      const inputRow = composerColumn();
      expect(inputRow.style.maxWidth).toBe('');
      expect(inputRow.style.display).toBe('flex');
    });

    it('switches the panel header to the fullscreen class styling', async () => {
      await renderActiveConversation({ fullscreen: true });

      const header = screen.getByTestId('clarification-panel-header');
      const panel = header.closest('.aw-clarification-panel') as HTMLElement;
      expect(header).toHaveClass('aw-cl-head');
      expect(panel).toHaveClass('is-fullscreen');
    });

    it('keeps the compact header styling when docked', async () => {
      await renderActiveConversation();

      const header = screen.getByTestId('clarification-panel-header');
      const panel = header.closest('.aw-clarification-panel') as HTMLElement;
      expect(header).toHaveClass('aw-cl-head');
      expect(panel).not.toHaveClass('is-fullscreen');
    });

    it('fills the viewport with the agent selection screen when fullscreen', async () => {
      // The picker page is genuinely reachable in fullscreen: clicking "Switch agent" while fullscreen returns to this screen,
      // and it is also passed through before/after URL restore settles (identity unsettled). If the early return bypassed the full-width column,
      // it would become the only fullscreen surface whose width differs from the conversation screen.
      mockSquads();
      renderPanel({ fullscreen: true });

      const column = await screen.findByTestId('clarification-selection-column');
      expect(column).toContainElement(await screen.findByText('Select a squad and agent'));
      expectFullscreenColumn(column);

      // Wait for the squad load to settle to avoid act warnings
      const squadSelect = await screen.findByRole('combobox');
      await waitFor(() => expect(squadSelect).not.toBeDisabled());
    });

    it('leaves the docked agent selection screen unconstrained', async () => {
      mockSquads();
      renderPanel();

      const column = await screen.findByTestId('clarification-selection-column');
      expect(column).toContainElement(await screen.findByText('Select a squad and agent'));
      expect(column.style.maxWidth).toBe('');
      expect(column.style.margin).toBe('');
      expect(column.style.width).toBe('');
      expect(column.style.minWidth).toBe('');

      const squadSelect = await screen.findByRole('combobox');
      await waitFor(() => expect(squadSelect).not.toBeDisabled());
    });
  });

  describe('URL restore context (work items 53035 / 56281)', () => {
    function mockConversationList(conversations: Array<ReturnType<typeof makeConversation>>) {
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: conversations }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
          const found = conversations.find((item) => item.id === Number(params.conversationId));
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: found ?? null });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );
    }

    /** The outer layer writes the panel-reported context back to the URL and feeds it back as props, so props must be changeable mid-test.
     *  After work item 56281, restore no longer depends on the agent list in delivery progress, leaving only this props path. */
    function renderRestorable(props: PanelTestProps = {}) {
      // Cases without URL context also resolve the "most recent conversation": no record by default.
      mockLatestClarificationConversation();
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const element = (nextProps: PanelTestProps) => (
        <QueryClientProvider client={queryClient}>
          <WorkitemClarificationPanel workitemId="100" {...nextProps} />
        </QueryClientProvider>
      );
      const view = render(element(props));
      let latestProps = props;
      return {
        ...view,
        rerenderProps: (nextProps: PanelTestProps) => {
          latestProps = nextProps;
          view.rerender(element(latestProps));
        },
      };
    }

    it('lands on the conversation recorded in the URL instead of the most recent one', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      const latest = makeConversation(202, 'Latest session message');
      const historical = makeConversation(101, 'Historical session message');
      mockConversationList([latest, historical]);

      renderPanel({ initialConversationId: 101 });

      // Auto-selection picks the first list item 202; when the URL records 101 it must land on 101
      expect(await screen.findByText('Historical session message')).toBeInTheDocument();
      expect(screen.queryByText('Latest session message')).toBeNull();
    });

    it('drops a stale conversation id from the URL and falls back to auto-select', async () => {
      // The conversation in a bookmark/old link may be deleted; without validation it would wedge on an empty conversation whose content can never be fetched
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationList([makeConversation(202, 'Latest session message')]);

      renderPanel({ initialConversationId: 999 });

      expect(await screen.findByText('Latest session message')).toBeInTheDocument();
    });

    it('does not clear a freshly created conversation when the URL echoes it back', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      const onContextChange = vi.fn();
      const view = renderRestorable({ onContextChange });

      // No historical conversations → auto-create conversation 5 and report it upward to write back to the URL
      await waitFor(() =>
        expect(onContextChange).toHaveBeenLastCalledWith({ agentId: 42, conversationId: 5 }),
      );

      // The outer layer feeds 5 back as initialConversationId while the conversation list query still holds that empty data.
      // If validation followed the live prop, this freshly created conversation would be judged "nonexistent" and cleared.
      view.rerenderProps({ onContextChange, initialConversationId: 5 });

      await waitFor(() =>
        expect(onContextChange).toHaveBeenLastCalledWith({ agentId: 42, conversationId: 5 }),
      );
      expect(screen.queryByText('No conversations yet')).toBeNull();
    });

    // The core of work item 56281: the agent in the URL is validated only via "squad members", needing no delivery progress input.
    // Before the fix the restore source was the delivery list, and clarification agents that never joined a delivery were bounced back to the picker page after refresh.
    it('restores an agent recorded in the URL purely from squad membership', async () => {
      mockSquads();
      mockConversationList([
        { ...makeConversation(101, 'Historical session message'), agentId: 42, agentName: 'Agent-X' },
      ]);
      const onContextChange = vi.fn();
      const view = renderRestorable({ initialAgentId: 42, initialConversationId: 101, onContextChange });

      await waitFor(() =>
        expect(onContextChange).toHaveBeenLastCalledWith({ agentId: 42, conversationId: 101 }),
      );
      expect(await screen.findByText('Historical session message')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Switch agent' })).toBeInTheDocument();
      expect(screen.queryByText('Select a squad and agent')).toBeNull();

      // The echo goes through the real encoder/decoder: the restore source must not wipe itself in the "report → write back to URL" loop (CR53035-001)
      const echoedSearch = onContextChange.mock.calls.reduce(
        (search, call) => writeClarifyView(search, call[0] as ReportedClarifyContext),
        new URLSearchParams('panel=clarify&fullscreen=1&agent=42&conversation=101'),
      );
      const echoed = readClarifyView(echoedSearch);
      expect(echoed.agentId).toBe(42);
      expect(echoed.conversationId).toBe(101);

      view.rerenderProps({
        initialAgentId: echoed.agentId,
        initialConversationId: echoed.conversationId,
        onContextChange,
      });
      expect(await screen.findByText('Historical session message')).toBeInTheDocument();
    });

    it('holds auto-creation until the URL agent identity settles', async () => {
      // Prefilled agent 42 has no conversations at all, while the URL records agent 2 (also in squad 9).
      // Auto-creating unconditionally before the identity settles would pin the prefilled agent's conversation onto the restore target (defect 2).
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      let releaseSquads: (() => void) | null = null;
      const squadsGate = new Promise<void>((resolve) => { releaseSquads = resolve; });
      const createdAgentIds: number[] = [];
      server.use(
        http.get('/api/squads', async () => {
          await squadsGate;
          return HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: {
              list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 2, gmtCreate: '' }],
              total: 1, pageNum: 1, pageSize: 100,
            },
          });
        }),
        http.get('/api/squads/:squadId/members', () =>
          HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: [
              { agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' },
              { agentId: 2, agentName: 'Agent-B', roleCode: 'AW_CR' },
            ],
          }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
        http.post('/api/workitems/:workitemId/clarification-conversations', async ({ request }) => {
          const body = await request.json() as { agentId?: number };
          createdAgentIds.push(body.agentId ?? 0);
          return HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: { ...makeConversation(5, 'unused'), agentId: body.agentId ?? 0, turns: [] },
          });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );

      renderRestorable({ initialAgentId: 2 });

      // Restoring: the prefilled 42 is immediately usable, but no conversation may be auto-created for it yet — the conversation area stays empty and no new conversation is created
      expect(await screen.findByText('No conversations yet')).toBeInTheDocument();
      expect(createdAgentIds).toEqual([]);

      await waitFor(() => expect(releaseSquads).not.toBeNull());
      releaseSquads!();

      // After settling, restore target 2 has no history → create a conversation for 2; the prefilled 42 was never created for
      await waitFor(() => expect(createdAgentIds).toEqual([2]));
      expect(createdAgentIds).not.toContain(42);
    });

    it('ignores a URL agent that no longer belongs to any squad', async () => {
      // After an agent is removed from every squad, the old id in the URL must not pin the panel in an unselectable state
      mockSquads();
      const requestedAgentIds: string[] = [];
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', ({ request }) => {
          requestedAgentIds.push(new URL(request.url).searchParams.get('agentId') ?? '');
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] });
        }),
      );

      renderRestorable({ initialAgentId: 7 });

      expect(await screen.findByText('Select a squad and agent')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Switch agent' })).toBeNull();
      expect(requestedAgentIds).not.toContain('7');
    });

    it('restores a historical conversation whose agent left every squad without fabricating local memory', async () => {
      // A historical agent no longer in any squad: the conversation restores as usual (squadId 0 is only a placeholder),
      // but "in no squad" must not be fabricated into a local selection memory, or the next open would use it to pick an agent
      mockSquads();
      mockConversationList([
        { ...makeConversation(101, 'Historical session message'), agentId: 77, agentName: 'Agent-Z' },
      ]);
      const onContextChange = vi.fn();
      renderRestorable({ initialConversationId: 101, onContextChange });

      expect(await screen.findByText('Historical session message')).toBeInTheDocument();
      await waitFor(() =>
        expect(onContextChange).toHaveBeenLastCalledWith({ agentId: 77, conversationId: 101 }),
      );
      expect(screen.getByText('Agent-Z')).toBeInTheDocument();
      expect(readClarificationPrefill('100')).toBeNull();
    });

    it('reports the restored context upward so the page can keep the URL in sync', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationList([makeConversation(202, 'Latest session message'), makeConversation(101, 'Historical session message')]);
      const onContextChange = vi.fn();

      renderPanel({ initialConversationId: 101, onContextChange });

      await waitFor(() => expect(onContextChange).toHaveBeenCalledWith({ agentId: 42, conversationId: 101 }));
    });

    it('does not report an empty context on the first frame', async () => {
      // If the first report carried null/null, the outer layer would wipe the restore source it just read from the URL
      mockSquads();
      const onContextChange = vi.fn();
      renderPanel({ onContextChange });

      const squadSelect = await screen.findByRole('combobox');
      await waitFor(() => expect(squadSelect).not.toBeDisabled());
      expect(onContextChange).not.toHaveBeenCalled();
    });

    it('reports the newly selected conversation when the user switches sessions', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationList([makeConversation(202, 'Latest session message'), makeConversation(101, 'Historical session message')]);
      const onContextChange = vi.fn();

      renderPanel({ onContextChange });
      await screen.findByText('Latest session message');

      const selector = screen.getByTestId('clarification-conversation-select');
      fireEvent.mouseDown(within(selector).getByRole('combobox'));
      fireEvent.click(await screen.findByText(/Conversation #101/));

      await waitFor(() =>
        expect(onContextChange).toHaveBeenLastCalledWith({ agentId: 42, conversationId: 101 }),
      );
    });

    /** Defect 2 A/B race: localStorage prefills A=42, the URL records B=2/conversation 101. Within the restore window
     *  A's conversation list (without 101) lands first; the old code validating the restored 101 against it would judge "nonexistent" →
     *  clear it → auto-select A's 202, and after refresh B's conversation could never be reached. Validation must wait for B's identity and its own
     *  list to be ready. Here "holding the detail response" pins the window open, avoiding dependence on real timing. */
    it('validates the restored conversation only after the restored agent identity settles', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      const aConversation = makeConversation(202, 'Prefilled agent session');
      const bConversation = {
        ...makeConversation(101, 'Restore target historical session'), agentId: 2, agentName: 'Agent-B',
      };
      let releaseDetail: (() => void) | null = null;
      const detailGate = new Promise<void>((resolve) => { releaseDetail = resolve; });
      let prefillListCalls = 0;
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', ({ request }) => {
          const agentId = new URL(request.url).searchParams.get('agentId');
          if (agentId !== '2') prefillListCalls += 1;
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null,
            data: agentId === '2' ? [bConversation] : [aConversation] });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', async ({ params }) => {
          const found = [aConversation, bConversation]
            .find((item) => item.id === Number(params.conversationId));
          if (found?.id === 101) await detailGate;
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: found ?? null });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );
      const onContextChange = vi.fn();
      renderRestorable({
        initialAgentId: 2, initialConversationId: 101, onContextChange,
      });

      // Sending is restricted within the window: before the identity settles, messages must not go into a conversation whose ownership is unvalidated
      const textarea = await screen.findByPlaceholderText('Restoring the conversation. Please wait…');
      expect(textarea).toBeDisabled();

      // Prefilled agent 42's conversation list (without 101) lands first; the restoring 101 must not be judged nonexistent
      await waitFor(() => expect(prefillListCalls).toBeGreaterThan(0));
      expect(screen.getByPlaceholderText('Restoring the conversation. Please wait…')).toBeDisabled();

      await waitFor(() => expect(releaseDetail).not.toBeNull());
      releaseDetail!();

      // Finally lands on the URL-recorded B/101: the prefilled agent's 202 must never appear
      await waitFor(() =>
        expect(screen.getByPlaceholderText('Enter a message...')).not.toBeDisabled());
      expect(await screen.findByText('Restore target historical session')).toBeInTheDocument();
      expect(screen.queryByText('Prefilled agent session')).toBeNull();
      await waitFor(() => expect(onContextChange).toHaveBeenLastCalledWith({
        agentId: 2, conversationId: 101,
      }));
    });

    /** Defect 2 priority: manual user selection > URL restore. Within the restore window the user has already picked
     *  an agent via the squad selector; a late URL restore must not drag the panel to another agent.
     *  The URL restore's membership query is held back while the selector renders from cached data first; the two do not interfere. */
    it('lets a manual agent selection win over the URL restore arriving late', async () => {
      const squad9 = { id: 9, name: 'Delivery squad', description: '', memberCount: 2, gmtCreate: '' };
      const members = [
        { agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' },
        { agentId: 2, agentName: 'Agent-B', roleCode: 'AW_CR' },
      ];
      let releaseSquads: (() => void) | null = null;
      const squadsGate = new Promise<void>((resolve) => { releaseSquads = resolve; });
      const requestedAgentIds: string[] = [];
      const createdAgentIds: number[] = [];
      server.use(
        http.get('/api/squads', async () => {
          await squadsGate;
          return HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: { list: [squad9], total: 1, pageNum: 1, pageSize: 100 },
          });
        }),
        http.get('/api/squads/:squadId/members', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: members }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations', ({ request }) => {
          requestedAgentIds.push(new URL(request.url).searchParams.get('agentId') ?? '');
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] });
        }),
        http.post('/api/workitems/:workitemId/clarification-conversations', async ({ request }) => {
          const body = await request.json() as { agentId?: number };
          createdAgentIds.push(body.agentId ?? 0);
          return HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: { ...makeConversation(5, 'Manually selected session'), agentId: body.agentId ?? 0 },
          });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: { ...makeConversation(5, 'Manually selected session'), agentId: 42 },
          }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );

      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      queryClient.setQueryData(
        ['squads', 'clarification'],
        { list: [squad9], total: 1, pageNum: 1, pageSize: 100 },
      );
      queryClient.setQueryData(['squad-members', 'clarification', 9], members);
      render(
        <QueryClientProvider client={queryClient}>
          <WorkitemClarificationPanel workitemId="100" initialAgentId={2} />
        </QueryClientProvider>,
      );

      // Within the restore window: the user picked member 42 of squad 9 themselves
      await pickSquadAgent();

      await waitFor(() => expect(createdAgentIds).toEqual([42]));

      // The late restore membership query lands (agent 2 is also in squad 9): it must not take away the user's selection
      await waitFor(() => expect(releaseSquads).not.toBeNull());
      releaseSquads!();

      await waitFor(() => expect(screen.queryByText('Select a squad and agent')).toBeNull());
      expect(createdAgentIds).toEqual([42]);
      expect(requestedAgentIds).not.toContain('2');
      expect(await screen.findByText('Manually selected session')).toBeInTheDocument();
    });
  });


  describe('History loading states and error feedback (work item 55411 defect 1)', () => {
    it('renders an explicit error and blocks sending instead of a blank history when the detail request fails', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      let detailCalls = 0;
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null,
            data: [makeConversation(202, 'Message that must not appear')] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => {
          detailCalls += 1;
          return HttpResponse.json(
            { success: false, code: 'BOOM', message: 'Load failed', traceId: null, data: null },
            { status: 500 },
          );
        }),
      );

      renderPanel();
      const textarea = await screen.findByPlaceholderText('Enter a message...');

      expect(await screen.findByTestId('clarification-history-error')).toBeInTheDocument();
      // The failure must not render as a "no history" blank, nor as a genuinely empty conversation
      expect(screen.queryByText('No message history yet')).not.toBeInTheDocument();
      expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
      expect(textarea).toBeDisabled();
      // Bounded retry: initial request + 2 automatic retries, then hand over to the explicit error state
      expect(detailCalls).toBe(3);

      // The explicit retry entry is still usable (it will fail again). antd inserts a space into two-character buttons, so query the button within the container.
      fireEvent.click(within(screen.getByTestId('clarification-history-error')).getByRole('button'));
      await waitFor(() => expect(detailCalls).toBeGreaterThan(3));
      // A manual retry goes through loading before returning to the error state; wait for it to come back
      expect(await screen.findByTestId('clarification-history-error')).toBeInTheDocument();
    });

    it('recovers the history via retry without creating a new conversation to mask the failure', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      const recovered = makeConversation(202, 'History message after recovery');
      let createCalls = 0;
      let detailCalls = 0;
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [recovered] }),
        ),
        http.post('/api/workitems/:workitemId/clarification-conversations', () => {
          createCalls += 1;
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: recovered });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => {
          detailCalls += 1;
          if (detailCalls <= 3) {
            return HttpResponse.json(
              { success: false, code: 'BOOM', message: 'Load failed', traceId: null, data: null },
              { status: 500 },
            );
          }
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: recovered });
        }),
      );

      renderPanel();

      expect(await screen.findByTestId('clarification-history-error')).toBeInTheDocument();
      fireEvent.click(within(screen.getByTestId('clarification-history-error')).getByRole('button'));

      // After the service recovers, retry fetches the original conversation history; masking the failure by auto-creating a conversation is not allowed
      expect(await screen.findByText('History message after recovery')).toBeInTheDocument();
      expect(screen.queryByTestId('clarification-history-error')).toBeNull();
      expect(createCalls).toBe(0);
      await waitFor(() =>
        expect(screen.getByPlaceholderText('Enter a message...')).not.toBeDisabled(),
      );
    });

    it('keeps previously loaded history and shows a degraded notice when a later refresh fails', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      const first = makeConversation(202, 'First-loaded message');
      const other = makeConversation(303, 'Other session message');
      let detail202Calls = 0;
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [first, other] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) => {
          if (Number(params.conversationId) === 202) {
            detail202Calls += 1;
            if (detail202Calls === 1) {
              return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: first });
            }
            return HttpResponse.json(
              { success: false, code: 'BOOM', message: 'Refresh failed', traceId: null, data: null },
              { status: 500 },
            );
          }
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: other });
        }),
      );

      renderPanel();
      expect(await screen.findByText('First-loaded message')).toBeInTheDocument();

      // Switch away and back: switching back triggers a failed background refresh; existing content must be kept with a degraded notice
      const selector = screen.getByTestId('clarification-conversation-select');
      fireEvent.mouseDown(within(selector).getByRole('combobox'));
      fireEvent.click(await screen.findByText(/Conversation #303/));
      expect(await screen.findByText('Other session message')).toBeInTheDocument();

      fireEvent.mouseDown(within(selector).getByRole('combobox'));
      fireEvent.click(await screen.findByText(/Conversation #202/));

      expect(await screen.findByTestId('clarification-history-stale-notice')).toBeInTheDocument();
      expect(screen.getByText('First-loaded message')).toBeInTheDocument();
      // With content present it is a degraded notice rather than a full-page error, and the conversation can continue
      expect(screen.queryByTestId('clarification-history-error')).toBeNull();
      expect(screen.getByPlaceholderText('Enter a message...')).not.toBeDisabled();
    });

    it('shows a list-level error with retry instead of an empty-session dead end when the list request fails', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      const recovered = makeConversation(202, 'Message after list recovery');
      let listCalls = 0;
      let createCalls = 0;
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () => {
          listCalls += 1;
          if (listCalls <= 3) {
            return HttpResponse.json(
              { success: false, code: 'BOOM', message: 'List load failed', traceId: null, data: null },
              { status: 500 },
            );
          }
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [recovered] });
        }),
        http.post('/api/workitems/:workitemId/clarification-conversations', () => {
          createCalls += 1;
          return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: recovered });
        }),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: recovered }),
        ),
      );

      renderPanel();

      expect(await screen.findByTestId('clarification-list-error')).toBeInTheDocument();
      // A list failure is not "No conversations yet", and must not be masked by auto-creating a new conversation
      expect(screen.queryByText('No conversations yet')).not.toBeInTheDocument();
      expect(createCalls).toBe(0);

      fireEvent.click(within(screen.getByTestId('clarification-list-error')).getByRole('button'));
      expect(await screen.findByText('Message after list recovery')).toBeInTheDocument();
      expect(createCalls).toBe(0);
    });

    it('fails fast on a 404 conversation without auto-retrying and keeps the failure explicit', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      let detailCalls = 0;
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null,
            data: [makeConversation(202, 'Session in the list')] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => {
          detailCalls += 1;
          return HttpResponse.json(
            { success: false, code: '10404', message: 'Conversation not found', traceId: null, data: null },
            { status: 404 },
          );
        }),
      );

      renderPanel();

      expect(await screen.findByTestId('clarification-history-error')).toBeInTheDocument();
      // Retrying a 404 is pointless: fail immediately after one request and present the real reason
      expect(detailCalls).toBe(1);
      expect(screen.getByPlaceholderText('Enter a message...')).toBeDisabled();
    });
  });

  describe('onAgentConfirmed', () => {
    it('fires when a squad agent is picked from the dropdowns', async () => {
      mockSquads();
      const onAgentConfirmed = vi.fn();
      renderPanel({ onAgentConfirmed });

      const squadSelect = await screen.findByRole('combobox');
      await waitFor(() => expect(squadSelect).not.toBeDisabled());
      expect(onAgentConfirmed).not.toHaveBeenCalled();

      await pickSquadAgent();

      await waitFor(() => expect(onAgentConfirmed).toHaveBeenCalledTimes(1));
    });

    it('fires once on mount when localStorage prefill already resolves an agent', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationWithTurns(42);
      const onAgentConfirmed = vi.fn();
      renderPanel({ onAgentConfirmed });

      await waitFor(() => expect(onAgentConfirmed).toHaveBeenCalledTimes(1));
    });

    // D4: the real consumer (RightPanel) passes an inline arrow `() => setClarifyFullscreen(true)`,
    // a new function identity on every parent render, and it sits in the effect's dependency array; the panel itself also keeps
    // re-rendering from conversation polling / streaming events / typing in the input. Without the agentConfirmedRef guard,
    // after the user presses Esc to exit fullscreen, the next streaming event would drag them back into fullscreen.
    it('does not re-fire when the parent passes a new callback identity on every render', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationWithTurns(42);
      mockLatestClarificationConversation();
      const onAgentConfirmed = vi.fn();
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      // Each call produces a new arrow-function identity; the stable spy is only used for counting
      const tree = () => (
        <QueryClientProvider client={queryClient}>
          <WorkitemClarificationPanel
            workitemId="100"
            onAgentConfirmed={() => onAgentConfirmed()}
          />
        </QueryClientProvider>
      );
      const { rerender } = render(tree());

      await waitFor(() => expect(onAgentConfirmed).toHaveBeenCalledTimes(1));

      // Simulate the parent's consecutive re-renders after the agent is confirmed
      rerender(tree());
      rerender(tree());
      rerender(tree());
      await screen.findByText('Sure, please share your thoughts');
      rerender(tree());

      expect(onAgentConfirmed).toHaveBeenCalledTimes(1);
    });

    // The guard must reset when the derived value returns to null: "Switch agent" clears the selection back to null;
    // without the reset branch, re-picking an agent after switching would never re-enter fullscreen.
    it('fires again after "Switch agent" resets the selection and a new agent is picked', async () => {
      mockSquads();
      const created = {
        id: 5, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-5',
        status: 'ACTIVE', executorOnline: true, streamingSupported: true,
        cliSessionRef: null, processingStatus: null, processingTurnId: null,
        lastTurnAt: null, gmtCreate: '2026-01-01T00:00:00', turns: [],
      };
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
        // After selection the panel auto-creates a conversation; this case lives longer than its neighbors, and not covering
        // the conversation-related requests would make msw throw unhandled requests
        http.post('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: created }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );
      const onAgentConfirmed = vi.fn();
      renderPanel({ onAgentConfirmed });

      const pickAgent = () => pickSquadAgent();

      await pickAgent();
      await waitFor(() => expect(onAgentConfirmed).toHaveBeenCalledTimes(1));

      // Back to the picker page: the derived value is cleared to null, the picker list remounts, and elements must be re-queried
      fireEvent.click(screen.getByRole('button', { name: 'Switch agent' }));
      expect(await screen.findByText('Select a squad and agent')).toBeInTheDocument();
      expect(onAgentConfirmed).toHaveBeenCalledTimes(1);

      await pickAgent();

      await waitFor(() => expect(onAgentConfirmed).toHaveBeenCalledTimes(2));
    });
  });

  describe('per-message copy', () => {
    beforeEach(() => {
      vi.mocked(copyTextToClipboard).mockClear();
    });

    it('copies the AI reply as raw untrimmed markdown, not the rendered text', async () => {
      // D2 "always take the raw text": leading/trailing whitespace and blank lines are deliberate; any sneaky .trim() in the implementation must fail
      const md = '\n\n  The conclusion is as follows:\n\n```ts\nconst a = 1;\n```\n\n  \n';
      // Guard the fixture itself: if someone ever flattens the whitespace, this test would degrade into a false green
      expect(md).not.toBe(md.trim());
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [{ id: 1 }] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: {
              id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
              status: 'ACTIVE', executorOnline: true, streamingSupported: true,
              cliSessionRef: null, processingStatus: null, processingTurnId: null,
              lastTurnAt: '2026-01-01T00:00:00', gmtCreate: '2026-01-01T00:00:00',
              turns: [
                { id: 1, direction: 'IN', content: 'First line\nSecond line', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:00' },
                { id: 2, direction: 'OUT', content: md, status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
              ],
            },
          }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );
      renderPanel();

      await screen.findByText('The conclusion is as follows:');
      const buttons = screen.getAllByTestId('copy-message-button');
      // One button per message: user first, AI second
      expect(buttons).toHaveLength(2);

      fireEvent.click(buttons[1]);
      await waitFor(() => expect(vi.mocked(copyTextToClipboard)).toHaveBeenCalledWith(md));
    });

    it('copies the user message verbatim including typed newlines', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationWithTurns(42);
      renderPanel();

      await screen.findByText('Hello, I want to discuss the requirement');
      const buttons = screen.getAllByTestId('copy-message-button');
      fireEvent.click(buttons[0]);

      await waitFor(() =>
        expect(vi.mocked(copyTextToClipboard)).toHaveBeenCalledWith('Hello, I want to discuss the requirement'));
    });

    it('marks each message and its action slot so CSS can reveal on hover', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationWithTurns(42);
      const view = renderPanel();

      await screen.findByText('Hello, I want to discuss the requirement');
      // jsdom does not load external CSS, so only verify the hook class names are attached; real show/hide is checked in the browser
      expect(view.container.querySelectorAll('.aw-clarify-msg').length).toBeGreaterThanOrEqual(2);
      expect(view.container.querySelectorAll('.aw-clarify-msg-actions').length).toBeGreaterThanOrEqual(2);
    });

    it('keeps the AI copy button on the agent-name row, never inside the content block', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationWithTurns(42);
      renderPanel();

      await screen.findByText('Sure, please share your thoughts');
      const aiBlock = screen.getByTestId('clarification-agent-block');
      const aiBubble = aiBlock.closest('.aw-clarify-msg') as HTMLElement;
      const aiCopy = within(aiBubble).getByTestId('copy-message-button');

      // Positive: the button and the agent name belong to the same row. Sitting in this row of 11px text is
      // the whole reason clarification.css squeezes the button to 18×18.
      expect(aiCopy.closest('div')).toHaveTextContent('Agent-X');
      // Negative: moving it into the content block removes the "do not stretch the name row" constraint, voiding the 18px rationale,
      // so this relocation must fail.
      expect(within(aiBlock).queryByTestId('copy-message-button')).toBeNull();
    });

    it('names the two sides distinctly so screen readers can tell the buttons apart', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      mockConversationWithTurns(42);
      renderPanel();

      await screen.findByText('Sure, please share your thoughts');
      const aiBubble = screen.getByTestId('clarification-agent-block')
        .closest('.aw-clarify-msg') as HTMLElement;
      const userBubble = screen.getByText('Hello, I want to discuss the requirement')
        .closest('.aw-clarify-msg') as HTMLElement;

      // If every message's button were named "Copy", screen-reader users navigating by button name could not tell which is which
      expect(within(aiBubble).getByTestId('copy-message-button'))
        .toHaveAccessibleName('Copy reply');
      expect(within(userBubble).getByTestId('copy-message-button'))
        .toHaveAccessibleName('Copy my message');
    });

    it('omits the copy button for an AI turn that returned no content', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [{ id: 1 }] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({
            success: true, code: '0', message: '', traceId: null,
            data: {
              id: 1, agentId: 42, agentName: 'Agent-X', channelConversationId: 'ch-1',
              status: 'ACTIVE', executorOnline: true, streamingSupported: true,
              cliSessionRef: null, processingStatus: null, processingTurnId: null,
              lastTurnAt: '2026-01-01T00:00:00', gmtCreate: '2026-01-01T00:00:00',
              turns: [
                { id: 2, direction: 'OUT', content: '', status: 'SUCCESS', error: null, gmtCreate: '2026-01-01T00:00:01' },
              ],
            },
          }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [] }),
        ),
      );
      renderPanel();

      await screen.findByText('(No content returned)');
      expect(screen.queryByTestId('copy-message-button')).toBeNull();
    });

    // Pin both sides of D4 separately: the in-progress streaming region does not go through TurnBubble and naturally has no button;
    // the ghost bubble after the stream terminates goes through TurnBubble with finalized content, so the button must exist.
    it('shows no copy button inside the in-progress streaming region', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [PROCESSING_CONVERSATION] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: PROCESSING_CONVERSATION }),
        ),
      );

      renderPanel();
      await screen.findByText('Please provide a plan');
      await waitFor(() => expect(realtime.callback).not.toBeNull());

      // Send only text, no terminal state: the stream is still in progress
      act(() => {
        realtime.callback!({
          type: 'CONVERSATION_TURN_EVENT',
          payload: { conversationId: 1, turnId: 3, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'First paragraph of the plan' } },
        });
      });

      // First prove the streaming region really renders the growing content; otherwise the "no button" below is vacuous
      await screen.findByText('First paragraph of the plan');
      const bubble = screen.getByTestId('clarification-streaming-bubble');
      expect(bubble.textContent).toContain('First paragraph of the plan');
      expect(within(bubble).queryByTestId('copy-message-button')).toBeNull();
      // Globally only the persisted user question's button remains
      expect(screen.getAllByTestId('copy-message-button')).toHaveLength(1);
    });

    it('copies the streamed text from the terminated ghost bubble before it is persisted', async () => {
      writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
      mockSquads();
      server.use(
        http.get('/api/workitems/:workitemId/clarification-conversations', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: [PROCESSING_CONVERSATION] }),
        ),
        http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () =>
          HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: PROCESSING_CONVERSATION }),
        ),
      );

      renderPanel();
      await screen.findByText('Please provide a plan');
      await waitFor(() => expect(realtime.callback).not.toBeNull());

      act(() => {
        realtime.callback!({
          type: 'CONVERSATION_TURN_EVENT',
          payload: { conversationId: 1, turnId: 3, eventSeq: 1, eventType: 'text', payload: { type: 'text', content: 'Final plan' } },
        });
        // Terminal event: the streaming region collapses and the ghost bubble (synthetic turn id=-1) takes over
        realtime.callback!({
          type: 'CONVERSATION_TURN_EVENT',
          payload: { conversationId: 1, turnId: 3, eventSeq: 2, eventType: 'status', payload: { type: 'status', status: 'completed' } },
        });
      });

      expect(screen.queryByTestId('clarification-streaming-bubble')).toBeNull();
      const ghost = (await screen.findByText('Final plan')).closest('.aw-clarify-msg');
      expect(ghost).not.toBeNull();

      fireEvent.click(within(ghost as HTMLElement).getByTestId('copy-message-button'));
      await waitFor(() =>
        expect(vi.mocked(copyTextToClipboard)).toHaveBeenCalledWith('Final plan'));
    });
  });
});


describe('owned conversation fallback display', () => {
  it('switches cached source notices without requests, remount, draft loss or raw copy changes', async () => {
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    window.localStorage.clear();
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
    mockSquads();
    let requests = 0;
    const detail = '<b>original</b> **raw** [link](https://example.com)';
    const entry = (code: string, args = {}) => ({ code, args });
    const turn = (id: number, code: string, raw: string, args = {}) => ({
      id, direction: 'OUT', content: raw, status: 'SUCCESS', error: null, gmtCreate: '',
      display: { content: entry(code, args) },
    });
    const data = { ...makeConversation(1, 'raw input'), turns: [
      turn(1, 'CANCELED', 'Response terminated'),
      turn(2, 'REPLY_FAILED', 'Reply failed: ' + detail, { detail }),
      turn(3, 'EMPTY_OUTPUT', '(The agent returned no content)'),
      turn(4, 'DISPATCH_REPLY_FAILED', 'Reply failed: conversation dispatch failed: ' + detail, { detail }),
      { id: 5, direction: 'IN', content: '**authored**', status: 'FAILED', error: 'raw dispatch diagnostic', gmtCreate: '',
        display: { error: entry('DISPATCH_FAILED', { detail }) } },
      { id: 6, direction: 'IN', content: 'raw attempts', status: 'FAILED', error: 'raw attempts diagnostic', gmtCreate: '',
        display: { error: entry('DELIVERY_ATTEMPTS_EXHAUSTED', { attempts: 3 }) } },
      { id: 7, direction: 'IN', content: 'raw compatibility', status: 'FAILED', error: 'raw compatibility diagnostic', gmtCreate: '',
        display: { error: entry('EXECUTOR_COMPATIBILITY_FAILED', { detail }) } },
      { id: 8, direction: 'OUT', content: 'Response terminated', status: 'CANCELED', error: '<i>raw error</i>', gmtCreate: '' },
      turn(9, 'UNKNOWN', '**legacy unknown**'),
      turn(10, 'REPLY_FAILED', '**missing args**'),
    ] };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () => { requests++; return HttpResponse.json({ success: true, data: [data] }); }),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => { requests++; return HttpResponse.json({ success: true, data }); }),
    );
    const view = renderPanel();
    await screen.findByText('authored');
    const editor = screen.getByTestId('clarification-composer-input');
    await typeComposer('Draft preserved across language switch');
    const count = requests;
    const blocks = screen.getAllByTestId('clarification-agent-block');
    fireEvent.click(screen.getAllByTestId('copy-message-button')[0]);
    await waitFor(() => expect(vi.mocked(copyTextToClipboard)).toHaveBeenCalledWith('Response terminated'));
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(blocks[0]).toHaveTextContent('Response stopped.');
    expect(blocks[1]).toHaveTextContent('Reply failed: ' + detail);
    expect(blocks[2]).toHaveTextContent('(The Agent returned no content.)');
    expect(blocks[3]).toHaveTextContent('Reply failed because conversation dispatch failed: ' + detail);
    expect(view.container).toHaveTextContent('Conversation dispatch failed: ' + detail);
    expect(view.container).toHaveTextContent('Conversation runtime did not acknowledge after 3 delivery attempts.');
    expect(view.container).toHaveTextContent('Conversation executor compatibility failed: ' + detail);
    expect(blocks[1].querySelector('b, strong, a')).toBeNull();
    expect(blocks[4]).toHaveTextContent('Response terminated');
    expect(blocks[5].querySelector('strong')).toHaveTextContent('legacy unknown');
    expect(blocks[6].querySelector('strong')).toHaveTextContent('missing args');
    expect(screen.getByTestId('clarification-composer-input')).toBe(editor);
    expect(screen.getByPlaceholderText('Enter a message...')).toHaveValue('Draft preserved across language switch');
    expect(requests).toBe(count);
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(blocks[0]).toHaveTextContent('Response stopped.');
    expect(requests).toBe(count);
  });
});
