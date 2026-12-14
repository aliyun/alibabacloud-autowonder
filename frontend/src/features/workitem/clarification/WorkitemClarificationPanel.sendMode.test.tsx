import { useState } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { i18n } from '@/shared/i18n';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within, act } from '@testing-library/react';
import { typeComposer, pressComposerKey, waitForComposerFocus } from './composerTestUtils';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { message } from 'antd';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { resetUserSettingStore, seedUserSetting } from '@/test/mocks/handlers';
import { WorkitemClarificationPanel } from './WorkitemClarificationPanel';
import { mockLatestClarificationConversation } from '@/test/mocks/clarificationLatest';
import { clearClarificationPrefill, writeClarificationPrefill } from './prefill';
import { CLARIFICATION_SEND_MODE_KEY, SEND_MODE_LABELS } from './sendMode';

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

function conversationPayload(id = 1, content = 'Historical question') {
  return {
    id,
    agentId: 42,
    agentName: 'Agent-X',
    channelConversationId: `ch-${id}`,
    status: 'ACTIVE',
    executorOnline: true,
    streamingSupported: true,
    cancelSupported: false,
    cliSessionRef: null,
    processingStatus: null as string | null,
    processingTurnId: null as number | null,
    lastTurnAt: '2026-01-01T00:00:01',
    gmtCreate: '2026-01-01T00:00:00',
    turns: [{
      id: id * 10,
      direction: 'IN',
      content,
      status: 'SUCCESS',
      error: null,
      gmtCreate: '2026-01-01T00:00:01',
    }],
  };
}

let submittedContents: string[] = [];

function mockBackend(conversations = [conversationPayload()]) {
  submittedContents = [];
  server.use(
    http.get('/api/squads', () => ok({
      list: [{ id: 9, name: 'Delivery squad', description: '', memberCount: 1, gmtCreate: '' }],
      total: 1, pageNum: 1, pageSize: 100,
    })),
    http.get('/api/squads/:squadId/members', () =>
      ok([{ agentId: 42, agentName: 'Agent-X', roleCode: 'AW_FS_DEV' }])),
    http.get('/api/workitems/:workitemId/clarification-conversations', () => ok(conversations)),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', ({ params }) =>
      ok(conversations.find((item) => item.id === Number(params.conversationId)) ?? null)),
    http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/events', () => ok([])),
    http.post('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns',
      async ({ request }) => {
        const body = await request.json() as { content?: string } | null;
        submittedContents.push(body?.content ?? '');
        return ok(null);
      }),
  );
  // Entering the panel first resolves the "latest conversation": by default there is no record, so existing cases go through the local prefill path.
  mockLatestClarificationConversation();
}

interface PanelProps {
  fullscreen?: boolean;
}

function renderPanel(props: PanelProps = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = (override: PanelProps = {}) => (
    <QueryClientProvider client={queryClient}>
      <WorkitemClarificationPanel workitemId="100" {...props} {...override} />
    </QueryClientProvider>
  );
  let updatePanelProps!: (override: PanelProps) => void;
  function PanelHarness() {
    const [override, setOverride] = useState<PanelProps>({});
    updatePanelProps = setOverride;
    return element(override);
  }
  const router = createMemoryRouter([{ path: '/', element: <PanelHarness /> }]);
  const view = render(<RouterProvider router={router} />);
  return {
    view,
    queryClient,
    // RightPanel fullscreen switching is a prop change on the same instance; reproduce it with rerender
    rerenderWith: (override: PanelProps) => act(() => updatePanelProps(override)),
  };
}

function sendModeEntry() {
  return screen.getByTestId('clarification-send-mode-select');
}

/** The entry itself must "indicate the current mode" (AC-03), so assert exact equality:
 *  'Enter to send' is a substring of 'Shift+Enter to send'; toContain would misread the default state as switched. */
function currentSendModeLabel() {
  return sendModeEntry().textContent?.trim() ?? '';
}

async function chooseSendMode(label: string) {
  fireEvent.mouseDown(within(sendModeEntry()).getByRole('combobox'));
  fireEvent.click(await screen.findByText(label));
}

async function openPanel(props: PanelProps = {}) {
  const panel = renderPanel(props);
  const textarea = await screen.findByPlaceholderText('Enter a message...');
  return { ...panel, textarea };
}

/** Focus happens inside requestAnimationFrame; wait a beat before asserting. */
async function settle() {
  await new Promise((resolve) => { setTimeout(resolve, 50); });
}

describe('Clarification panel auto-focus (FR-001~FR-004)', () => {
  beforeEach(() => {
    resetUserSettingStore();
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
  });

  it('AC-01: the input auto-focuses after entering the non-fullscreen panel, without another user click', async () => {
    mockBackend();
    await openPanel();

    await waitForComposerFocus({ focused: true });
  });

  it('AC-02: entering fullscreen mode also auto-focuses', async () => {
    mockBackend();
    await openPanel({ fullscreen: true });

    await waitForComposerFocus({ focused: true });
  });

  it('AC-02: switching from non-fullscreen to fullscreen refocuses (RightPanel reuses the same instance, no remount)', async () => {
    mockBackend();
    const { rerenderWith, textarea } = await openPanel();
    await waitForComposerFocus({ focused: true });
    const editor = document.querySelector('.ProseMirror');
    await typeComposer('Fullscreen switch keeps the **draft**');

    await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });
    await waitForComposerFocus({ focused: false });

    rerenderWith({ fullscreen: true });
    expect(document.querySelector('.ProseMirror')).toBe(editor);
    expect(textarea).toHaveValue('Fullscreen switch keeps the **draft**');
    expect(screen.getByTestId('clarification-composer-mirror')).toBe(textarea);
    await waitForComposerFocus({ focused: true });
  });

  it('FR-003: switching conversations does not steal focus back to the input', async () => {
    mockBackend([conversationPayload(202, 'Latest conversation message'), conversationPayload(101, 'Historical conversation message')]);
    await openPanel();
    await waitForComposerFocus({ focused: true });
    expect(await screen.findByText('Latest conversation message')).toBeInTheDocument();

    // The user has moved focus elsewhere (e.g. to click the copy button on a message)
    await act(async () => { (document.activeElement as HTMLElement | null)?.blur(); });

    const selector = screen.getByTestId('clarification-conversation-select');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    fireEvent.click(await screen.findByText(/Conversation #101/));
    expect(await screen.findByText('Historical conversation message')).toBeInTheDocument();

    await settle();
    expect(screen.getByPlaceholderText('Enter a message...')).not.toHaveFocus();
  });

  it('FR-004: no focus while the input row is still disabled; hand the cursor over only once it is truly usable', async () => {
    mockBackend();
    let payload = {
      ...conversationPayload(1, 'Reply in progress'),
      processingStatus: 'PROCESSING' as string | null,
      processingTurnId: 11 as number | null,
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () => ok([payload])),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => ok(payload)),
    );

    const { textarea, queryClient } = await openPanel();
    expect(textarea).toBeDisabled();
    await settle();
    expect(document.activeElement).not.toBe(document.querySelector('.ProseMirror'));

    payload = { ...payload, processingStatus: null, processingTurnId: null };
    queryClient.invalidateQueries();

    await waitFor(() => expect(textarea).not.toBeDisabled());
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.ProseMirror')));
  });
});

describe('Clarification panel send mode (FR-005~FR-010 / AC-03~AC-07)', () => {
  beforeEach(() => {
    resetUserSettingStore();
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
  });

  it('AC-03+FR-006: the entry beside the input indicates the current mode; the default is Shift+Enter to send', async () => {
    mockBackend();
    await openPanel();

    expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']);
  });

  it('AC-04: in the default mode Enter only inserts a newline; Shift+Enter sends without injecting a newline', async () => {
    mockBackend();
    const { textarea } = await openPanel();

    await typeComposer('First line');
    pressComposerKey({ key: 'Enter' });
    await settle();
    expect(submittedContents).toEqual([]);
    expect(textarea).toHaveValue('First line');

    pressComposerKey({ key: 'Enter', shiftKey: true });
    await waitFor(() => expect(submittedContents).toEqual(['First line']));
    // Sending clears the input, proving Shift+Enter was not injected into the content as a newline
    expect(textarea).toHaveValue('');
  });

  it('AC-05: after switching to Enter to send, Enter sends and Shift+Enter inserts a newline', async () => {
    mockBackend();
    const { textarea } = await openPanel();

    await chooseSendMode(SEND_MODE_LABELS.enter);
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter));

    await typeComposer('Via Enter');
    pressComposerKey({ key: 'Enter', shiftKey: true });
    await settle();
    expect(submittedContents).toEqual([]);
    expect(textarea).toHaveValue('Via Enter');

    pressComposerKey({ key: 'Enter' });
    await waitFor(() => expect(submittedContents).toEqual(['Via Enter']));
  });

  it('FR-007: in Enter-to-send mode, Enter during IME composition still does not send', async () => {
    seedUserSetting(CLARIFICATION_SEND_MODE_KEY, '"enter"');
    mockBackend();
    const { textarea } = await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter));

    await typeComposer('Candidate word');
    const pm = () => document.querySelector('.ProseMirror') as HTMLElement;
    fireEvent.compositionStart(pm());
    // jsdom's KeyboardEvent has no isComposing; add it manually after construction (equivalent to Enter during IME composition)
    const composingEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(composingEnter, 'isComposing', { value: true });
    pm().dispatchEvent(composingEnter);
    await settle();
    expect(submittedContents).toEqual([]);
    expect(textarea).toHaveValue('Candidate word');

    fireEvent.compositionEnd(pm());
    pressComposerKey({ key: 'Enter' });
    await waitFor(() => expect(submittedContents).toEqual(['Candidate word']));
  });

  it('AC-06/AC-07: switching writes the user-level preference; the preference survives a panel remount', async () => {
    mockBackend();
    const first = await openPanel();
    await chooseSendMode(SEND_MODE_LABELS.enter);
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter));

    // Simulate a page refresh / device switch: a brand-new QueryClient can only restore from the server-stored preference
    first.view.unmount();
    await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter));

    await typeComposer('After refresh');
    pressComposerKey({ key: 'Enter' });
    await waitFor(() => expect(submittedContents).toEqual(['After refresh']));
    // This case mounts the full panel twice (simulating refresh / device switch), so its request and render volume is double
    // the other cases in this file; the 5s default timeout is not enough when the whole suite runs in parallel. Relax only this case, not the global testTimeout.
  }, 20000);

  it('silently falls back to the default send mode when reading the preference fails; the panel stays usable', async () => {
    mockBackend();
    server.use(
      http.get('/api/users/me/settings/:key', () => HttpResponse.json(
        { success: false, code: '10000', message: 'boom', traceId: null, data: null },
      )),
    );

    await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']));

    await typeComposer('Fallback');
    pressComposerKey({ key: 'Enter', shiftKey: true });
    await waitFor(() => expect(submittedContents).toEqual(['Fallback']));
  });

  it('rolls the mode back when writing the preference fails, keeping the UI label consistent with actual key behavior', async () => {
    mockBackend();
    server.use(
      http.put('/api/users/me/settings/:key', () => HttpResponse.json(
        { success: false, code: '10000', message: 'boom', traceId: null, data: null },
        { status: 500 },
      )),
    );

    const { textarea } = await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']));

    await chooseSendMode(SEND_MODE_LABELS.enter);
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']));

    // After the rollback a bare Enter still only inserts a newline — no "labeled Enter to send but cannot send"
    await typeComposer('Not saved');
    pressComposerKey({ key: 'Enter' });
    await settle();
    expect(submittedContents).toEqual([]);
    expect(textarea).toHaveValue('Not saved');
  });

  it('AC-03: while a reply is in progress and only the "Stop response" button remains, the send-mode entry is still there', async () => {
    mockBackend();
    const processing = {
      ...conversationPayload(1, 'Reply in progress'),
      processingStatus: 'PROCESSING' as string | null,
      processingTurnId: 11 as number | null,
      cancelSupported: true,
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () => ok([processing])),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => ok(processing)),
    );

    await openPanel();

    expect(await screen.findByText('Stop response')).toBeInTheDocument();
    expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']);
  });
});

describe('Persisted consistency of rapid send-mode switching (Work item 55511)', () => {
  beforeEach(() => {
    resetUserSettingStore();
    // The previous group's message.error toasts hang on document.body and linger across cases;
    // RTL cannot clean up antd's global holder — without destroy, later text assertions would match multiple nodes.
    message.destroy();
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
    message.destroy();
  });

  function failureBody() {
    return HttpResponse.json(
      { success: false, code: '10000', message: 'boom', traceId: null, data: null },
      { status: 500 },
    );
  }

  it('an old save failure does not override the new choice: if already switched away when it fails, drop it silently; the final choice matches what is persisted', async () => {
    mockBackend();
    let releaseFirstPut: (() => void) | null = null;
    const firstPutHeld = new Promise<void>((resolve) => { releaseFirstPut = resolve; });
    let putCalls = 0;
    server.use(
      http.put('/api/users/me/settings/:key', async ({ request }) => {
        putCalls += 1;
        if (putCalls === 1) {
          await firstPutHeld;
          return failureBody();
        }
        const body = await request.json() as { valueJson?: string | null } | null;
        seedUserSetting(CLARIFICATION_SEND_MODE_KEY, body?.valueJson ?? null);
        return ok({ key: CLARIFICATION_SEND_MODE_KEY, valueJson: body?.valueJson ?? null });
      }),
    );

    const first = await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']));

    // The first switch's PUT is held in flight while the second switch already happens
    await chooseSendMode(SEND_MODE_LABELS.enter);
    await chooseSendMode(SEND_MODE_LABELS['shift-enter']);
    await settle();
    // Saves are serialized: the second PUT must queue behind the first, never race ahead concurrently
    expect(putCalls).toBe(1);

    releaseFirstPut!();
    await waitFor(() => expect(putCalls).toBe(2));

    // The old failure neither rolls back the new choice nor pops a "save failed" toast
    expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']);
    expect(screen.queryByText('Could not save the send mode. Please try again.')).not.toBeInTheDocument();

    // Final persisted value = final UI choice: remount (simulating refresh/device switch) restores from the server
    first.view.unmount();
    await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS['shift-enter']));
  });

  it('rolls back to the last persisted value when every rapid switch fails to save, with only one notice', async () => {
    mockBackend();
    seedUserSetting(CLARIFICATION_SEND_MODE_KEY, '"enter"');
    let releaseFirstPut: (() => void) | null = null;
    const firstPutHeld = new Promise<void>((resolve) => { releaseFirstPut = resolve; });
    let putCalls = 0;
    server.use(
      http.put('/api/users/me/settings/:key', async () => {
        putCalls += 1;
        if (putCalls === 1) {
          await firstPutHeld;
        }
        return failureBody();
      }),
    );

    await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter));

    await chooseSendMode(SEND_MODE_LABELS['shift-enter']);
    await chooseSendMode(SEND_MODE_LABELS.enter);
    await settle();
    expect(putCalls).toBe(1);

    releaseFirstPut!();
    // The second PUT also fails: the UI returns to the last persisted value (enter); the first failure was superseded by the new choice and stays silent
    await waitFor(() => expect(putCalls).toBe(2));
    await waitFor(() => expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter));
    expect(await screen.findAllByText('Could not save the send mode. Please try again.')).toHaveLength(1);
  });

  it('the user switched before the preference settled: the local choice is not overwritten by the stale server value', async () => {
    mockBackend();
    let releaseGet: (() => void) | null = null;
    const heldGet = new Promise<void>((resolve) => { releaseGet = resolve; });
    server.use(
      http.get('/api/users/me/settings/:key', async () => {
        await heldGet;
        return ok({ key: CLARIFICATION_SEND_MODE_KEY, valueJson: '"shift-enter"' });
      }),
    );

    await openPanel();
    await chooseSendMode(SEND_MODE_LABELS.enter);

    releaseGet!();
    await settle();
    expect(currentSendModeLabel()).toBe(SEND_MODE_LABELS.enter);
  });
});

describe('Send area bottom action row layout', () => {
  beforeEach(() => {
    resetUserSettingStore();
    message.destroy();
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  });

  afterEach(() => {
    clearClarificationPrefill('100');
    vi.restoreAllMocks();
    message.destroy();
  });

  function assertBottomActionsLayout() {
    const composer = screen.getByTestId('clarification-composer');
    const actions = within(composer).getByTestId('clarification-input-actions');
    expect(composer.style.flexDirection).toBe('column');
    expect(actions).toHaveStyle({
      width: '100%',
      flexDirection: 'row',
      justifyContent: 'space-between',
    });

    const textarea = within(composer).getByPlaceholderText('Enter a message...');
    const select = within(actions).getByTestId('clarification-send-mode-select');
    const sendButton = within(actions).getByRole('button', { name: 'Send message' });
    expect(textarea.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(select.compareDocumentPosition(sendButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }

  it('places the send mode and send button on the left and right of the same row below the input', async () => {
    mockBackend();
    await openPanel();

    assertBottomActionsLayout();
  });

  it('fullscreen and non-fullscreen modes keep the same bottom action row layout', async () => {
    mockBackend();
    const { rerenderWith } = await openPanel({ fullscreen: true });
    const editor = document.querySelector('.ProseMirror');
    assertBottomActionsLayout();

    rerenderWith({ fullscreen: false });
    expect(document.querySelector('.ProseMirror')).toBe(editor);
    assertBottomActionsLayout();
  });

  it('keeps the left send mode when Stop response replaces the right send button', async () => {
    mockBackend();
    const processing = {
      ...conversationPayload(1, 'Reply in progress'),
      processingStatus: 'PROCESSING' as string | null,
      processingTurnId: 11 as number | null,
      cancelSupported: true,
    };
    server.use(
      http.get('/api/workitems/:workitemId/clarification-conversations', () => ok([processing])),
      http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId', () => ok(processing)),
    );

    await openPanel();
    const actions = screen.getByTestId('clarification-input-actions');

    const stopButton = await within(actions).findByRole('button', { name: /Stop response/ });
    expect(actions.lastElementChild).toBe(stopButton);
    expect(within(actions).queryByRole('button', { name: 'Send message' })).not.toBeInTheDocument();
    expect(within(actions).getByTestId('clarification-send-mode-select')).toBeInTheDocument();
  });
});


describe('Clarification routed live locale changes', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN');
    resetUserSettingStore();
    message.destroy();
    writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  });
  afterEach(async () => {
    clearClarificationPrefill('100');
    message.destroy();
    await i18n.changeLanguage('zh-CN');
  });

  it('updates cached route and persisted send-mode labels while preserving conversation, editor and draft submission', async () => {
    seedUserSetting(CLARIFICATION_SEND_MODE_KEY, '"enter"');
    mockBackend();
    const { textarea } = await openPanel();
    await waitFor(() => expect(currentSendModeLabel()).toBe('Enter to send'));
    const editor = document.querySelector('.ProseMirror');
    await typeComposer('My **draft**');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(currentSendModeLabel()).toBe('Enter to send');
    expect(screen.getByRole('button', { name: 'Switch agent' })).toBeInTheDocument();
    expect(screen.getByTestId('clarification-conversation-select')).toHaveTextContent('Conversation #1');
    expect(screen.getByText('Historical question')).toBeInTheDocument();
    expect(screen.getByText('Agent-X')).toBeInTheDocument();
    expect(textarea).toHaveValue('My **draft**');
    expect(document.querySelector('.ProseMirror')).toBe(editor);
    await typeComposer('');
    expect(editor?.querySelector('[data-placeholder="Enter a message..."]')).not.toBeNull();
    await typeComposer('My **draft**');
    pressComposerKey({ key: 'Enter' });
    await waitFor(() => expect(submittedContents).toEqual(['My **draft**']));
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(currentSendModeLabel()).toBe('Enter to send');
  });

  it('resolves a queued save failure notice in the locale at completion without losing the draft', async () => {
    mockBackend();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    server.use(http.put('/api/users/me/settings/:key', async () => {
      await held;
      return HttpResponse.json({ success: false, code: '10000', message: 'boom', data: null }, { status: 500 });
    }));
    const { textarea } = await openPanel();
    await typeComposer('Keep the draft');
    await chooseSendMode('Enter to send');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    release();
    expect(await screen.findByText('Could not save the send mode. Please try again.')).toBeInTheDocument();
    expect(currentSendModeLabel()).toBe('Shift+Enter to send');
    expect(textarea).toHaveValue('Keep the draft');
  });
});


it('renders malformed conversation dates harmlessly while preserving the conversation and message', async () => {
  writeClarificationPrefill('100', { squadId: 9, agentId: 42 });
  mockBackend([{ ...conversationPayload(), gmtCreate: '', lastTurnAt: 'malformed timestamp' }]);
  try {
    await openPanel();
    expect(await screen.findByText('Historical question')).toBeInTheDocument();
    // 05d: the selected state shows only "Conversation #id · Last active X"; "Created Y" appears only in the dropdown menu item's subline
    const selector = screen.getByTestId('clarification-conversation-select');
    expect(selector).toHaveTextContent('Conversation #1');
    expect(selector).toHaveTextContent('Last active —');
    fireEvent.mouseDown(within(selector).getByRole('combobox'));
    const option = await screen.findByRole('option', { name: /Conversation #1/ });
    const menuItem = document.querySelector('.ant-select-item-option .aw-cl-menu-item');
    expect(menuItem).not.toBeNull();
    expect(menuItem).toHaveTextContent('Last active —');
    expect(menuItem).toHaveTextContent('Created —');
    expect(option).toBeInTheDocument();
    expect(screen.getByText('Historical question')).toBeInTheDocument();
  } finally {
    clearClarificationPrefill('100');
  }
});
