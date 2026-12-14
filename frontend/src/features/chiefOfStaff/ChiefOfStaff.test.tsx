import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, cleanup, within, fireEvent, act } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { summaryPage } from '@/test/mocks/handlers';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import { ChiefOfStaff, wideResizeExit } from './ChiefOfStaff';
import * as api from './api';
import { buildExecutorLaunchCommand, type ExecutorLaunchCommandVO } from '@/features/executor/api';
import {
  closeChiefPanel,
  openChiefPanel,
  prepareGuideSend,
  publishGuideRuntime,
  resetWorkspaceGuideBridge,
  subscribeGuideEvents,
} from '@/features/workspaceGuide/bridge';
vi.mock('./api');
vi.mock('@/features/executor/api');
vi.mock('@/shared/realtime/useRealtime', () => ({ useRealtime: vi.fn() }));
vi.mock('copy-to-clipboard', () => ({ default: () => true }));
const ready: api.SetupStatus = { agentId: 10, executorId: 20, agentConfigured: true, skillsConfigured: true, executorConfigured: true, launchConfigured: true, ready: true, missingSkills: [] };
const conversation: api.Conversation = { id: 100, agentId: 10, agentName: 'Chief of Staff', channelConversationId: 'private', title: 'My conversation', archivedAt: null, status: 'ACTIVE', executorOnline: true, streamingSupported: true, cancelSupported: true, cliSessionRef: null, processingStatus: null, processingTurnId: null, lastTurnAt: null, gmtCreate: '', turns: [] };
let clients: QueryClient[] = [];
class TestResizeObserver {
  static instances: TestResizeObserver[] = [];
  constructor(readonly callback: ResizeObserverCallback) { TestResizeObserver.instances.push(this); }
  observe() {}
  unobserve() {}
  disconnect() {}
}
function stubMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: (query: string) => ({
    matches, media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }) });
}
function wideButton(name: 'Wide view' | 'Exit wide view') { return screen.getByRole('button', { name }); }
class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}
function NextPage() { const navigate = useNavigate(); return <button onClick={() => navigate('/workitems/129')}>Next workitem</button>; }
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); clients.push(client);
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/workitems/128']}><NextPage /><ChiefOfStaff /></MemoryRouter></QueryClientProvider>);
}
function pointerEvent(type: string, pointerId: number, clientX: number, clientY: number, button = 0) {
  return new TestPointerEvent(type, { bubbles: true, cancelable: true, pointerId, clientX, clientY, button });
}
function drag(element: Element, dx: number, dy: number, options: { pointerId?: number; button?: number; cancel?: boolean } = {}) {
  const pointerId = options.pointerId ?? 1;
  const button = options.button ?? 0;
  fireEvent(element, pointerEvent('pointerdown', pointerId, 100, 100, button));
  fireEvent(element, pointerEvent('pointermove', pointerId, 100 + dx, 100 + dy, button));
  fireEvent(element, pointerEvent(options.cancel ? 'pointercancel' : 'pointerup', pointerId, 100 + dx, 100 + dy, button));
}
function chief() { return document.querySelector('.aw-chief') as HTMLElement; }
function storedPrefs() { return JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}') as { x?: number; y?: number; docked?: boolean }; }
beforeEach(() => {
  localStorage.clear(); vi.resetAllMocks(); useAuthStore.getState().clear();
  resetWorkspaceGuideBridge();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  TestResizeObserver.instances = [];
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: TestResizeObserver });
  stubMatchMedia(false);
  useAuthStore.getState().setUser({ id: 7, username: 'owner', nickname: 'Owner', email: '' });
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Project', description: '' }, 'ADMIN');
  vi.mocked(api.setupStatus).mockResolvedValue(ready);
  vi.mocked(api.createConversation).mockResolvedValue(conversation);
  vi.mocked(api.getConversation).mockResolvedValue(conversation);
  vi.mocked(api.listConversations).mockResolvedValue([]);
  vi.mocked(api.getPlans).mockResolvedValue([]);
  vi.mocked(api.getTurnEventPage).mockResolvedValue({ rows: [], nextAfterId: 0, hasMore: false });
  vi.mocked(api.sendMessage).mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); clients.forEach(client => client.clear()); clients = []; vi.useRealTimers(); });
describe('Chief of Staff', () => {
  it('keeps the independent active turn subscribed outside the message window', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, processingStatus: 'PROCESSING', processingTurnId: 1,
      turns: [{ id: 51, direction: 'IN', content: 'Later queued message', status: 'QUEUED', error: null, gmtCreate: '' }] });
    const subscribed = vi.fn();
    server.use(http.get('/api/platform/conversations/100/turns/:turnId/event-summaries', ({ params }) => {
      subscribed(String(params.turnId)); return HttpResponse.json({ success: true, code: '0', data: summaryPage([]) });
    }));
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await waitFor(() => expect(subscribed).toHaveBeenCalledWith('1'));
  });
  it.each([
    ['zh-CN', 'Initialize workspace', 'Open Chief of Staff'],
    ['en-US', 'Initialize workspace', 'Open Chief of Staff'],
  ])('sends the shared initialization prompt once in %s', async (locale, title, openLabel) => {
    await i18n.changeLanguage(locale);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: openLabel }));
    const shortcut = await screen.findByRole('button', { name: title });
    act(() => { fireEvent.click(shortcut); fireEvent.click(shortcut); });
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith(100, i18n.t('prompt.initial', { ns: 'workspaceGuide' }), expect.any(String), '/workitems/128');
    await i18n.changeLanguage('zh-CN');
  });

  it('sends the optimization scenario once on rapid clicks without composing a message', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    const shortcut = await screen.findByRole('button', { name: 'Optimize squad efficiency and cost' });
    act(() => { fireEvent.click(shortcut); fireEvent.click(shortcut); });
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith(100, expect.stringContaining('last 3 days'), expect.any(String), '/workitems/128');
  });

  it('preserves an existing draft instead of sending a scenario over it', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'my draft');
    const shortcut = await screen.findByRole('button', { name: 'Optimize squad efficiency and cost' });
    expect(shortcut).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Initialize workspace' })).toBeDisabled();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('my draft');
  });

  it('retains a failed scenario as a draft and retries with the same message id', async () => {
    vi.mocked(api.sendMessage).mockRejectedValueOnce(new Error('send failed'));
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await user.click(await screen.findByRole('button', { name: 'Optimize squad efficiency and cost' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const first = vi.mocked(api.sendMessage).mock.calls[0];
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(first[1]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.sendMessage).mock.calls[1]).toEqual(first);
    expect(api.createConversation).toHaveBeenCalledTimes(1);
  });

  it('does not send the scenario for a read-only workspace member', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Project', description: '' }, 'READ_ONLY');
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(await screen.findByRole('button', { name: 'Optimize squad efficiency and cost' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Initialize workspace' })).toBeDisabled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  async function mountInitialization(status = 'COMPLETED', turnStatus?: string) {
    const actual = await vi.importActual<typeof api>('./api');
    vi.mocked(api.initializationContinuation).mockImplementation(actual.initializationContinuation);
    const completed: api.ActionPlan = { id: 'workspace-plan', turnId: 200, actionsJson: '[]', payloadHash: 'hash', status: 'COMPLETED', resultJson: JSON.stringify([{ tool: 'autowonder.initialize_workspace', result: { runId: 42, status: 'SUCCEEDED' } }]), expiresAt: '2099-01-01' };
    const content = actual.initializationContinuation(completed)!;
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
    vi.mocked(api.getPlans).mockResolvedValue([{ ...completed, status }]);
    vi.mocked(api.resolvePlan).mockImplementation(async () => {
      vi.mocked(api.getPlans).mockResolvedValue([completed]);
      return completed;
    });
    if (turnStatus) vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns: [{ id: 201, direction: 'IN', content, status: turnStatus, error: null, gmtCreate: '' }] });
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    return { user, content };
  }
  it('automatically sends one workspace continuation after confirmation', async () => {
    const { user, content } = await mountInitialization('PENDING');
    await user.click(await screen.findByRole('button', { name: 'Confirm execution' }));
    await waitFor(() => expect(api.continueInitialization).toHaveBeenCalledWith(100, 'workspace-plan', content));
    expect(api.continueInitialization).toHaveBeenCalledTimes(1);
    expect(api.resolvePlan).toHaveBeenCalledWith(100, 'workspace-plan', 'hash', true);
    expect(api.resolvePlan).toHaveBeenCalledTimes(1);
  });
  it('offers manual continuation for a completed historical initialization', async () => {
    const { user, content } = await mountInitialization();
    await user.click(await screen.findByRole('button', { name: 'Continue initialization follow-up' }));
    await waitFor(() => expect(api.continueInitialization).toHaveBeenCalledWith(100, 'workspace-plan', content, undefined));
    expect(api.continueInitialization).toHaveBeenCalledTimes(1);
    expect(api.resolvePlan).not.toHaveBeenCalled();
  });
  it('does not resend a completed initialization continuation', async () => {
    await mountInitialization('COMPLETED', 'SUCCESS');
    await screen.findByText('Completed');
    expect(screen.queryByRole('button', { name: 'Continue initialization follow-up' })).not.toBeInTheDocument();
    expect(api.continueInitialization).not.toHaveBeenCalled();
  });
  it('retries a failed continuation with its failed turn identity', async () => {
    const { user, content } = await mountInitialization('COMPLETED', 'FAILED');
    await user.click(await screen.findByRole('button', { name: 'Continue initialization follow-up' }));
    await waitFor(() => expect(api.continueInitialization).toHaveBeenCalledWith(100, 'workspace-plan', content, 201));
    expect(api.continueInitialization).toHaveBeenCalledTimes(1);
    expect(api.resolvePlan).not.toHaveBeenCalled();
  });
  it('changes the active overlay layer without replacing the assistant or losing its draft and preferences', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100, x: 70, y: 80 }));
    const user = userEvent.setup(); mount();
    const root = chief();
    expect(root).not.toHaveClass('aw-chief-open');
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(root).toHaveClass('aw-chief-open');
    await user.type(await screen.findByRole('textbox', { name: 'Message' }), 'Retained draft');
    const prefs = localStorage.getItem('chief-of-staff:7:1');
    await user.click(screen.getByRole('button', { name: 'Collapse conversation' }));
    expect(chief()).toBe(root);
    expect(root).not.toHaveClass('aw-chief-open');
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(chief()).toBe(root);
    expect(await screen.findByRole('textbox', { name: 'Message' })).toHaveValue('Retained draft');
    expect(localStorage.getItem('chief-of-staff:7:1')).toBe(prefs);
    expect(api.createConversation).not.toHaveBeenCalled();
  });

  it('sends with Enter while Shift+Enter keeps a newline', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    const input = await screen.findByRole('textbox', { name: 'Message' });
    await screen.findByText('How can I help?');
    await user.type(input, 'First{Shift>}{Enter}{/Shift}Second');
    expect(api.sendMessage).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, isComposing: true });
    expect(api.sendMessage).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(100, 'First\nSecond', expect.any(String), '/workitems/128'));
  });
  it('sends a message with a generated id when randomUUID is unavailable', async () => {
    const realCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: realCrypto.getRandomValues.bind(realCrypto) },
    });
    try {
      const user = userEvent.setup(); mount();
      await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
      const input = await screen.findByRole('textbox', { name: 'Message' });
      await screen.findByText('How can I help?');
      await user.type(input, 'HTTP context');
      await user.keyboard('{Enter}');
      await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(
        100,
        'HTTP context',
        expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
        '/workitems/128',
      ));
    } finally {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: realCrypto });
    }
  });
  it('follows streaming updates unless the user scrolls up, without duplicate spinners', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100, x: 24, y: 24, width: 440, height: 620 }));
    const active = { ...conversation, processingStatus: 'PROCESSING', processingTurnId: 200, turns: [{ id: 200, direction: 'IN', content: 'Question', status: 'PROCESSING', gmtCreate: '' }] } as api.Conversation;
    vi.mocked(api.getConversation).mockResolvedValue(active);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('Question');
    const body = screen.getByRole('dialog').querySelector('.aw-chief-body') as HTMLElement;
    Object.defineProperty(body, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 200 });
    const query = clients[0].getQueryCache().findAll().find(q => q.state.data === active)!;
    clients[0].setQueryData(query.queryKey, { ...active, title: 'Updated' });
    await waitFor(() => expect(body.scrollTop).toBe(1000));
    body.scrollTop = 100; fireEvent.scroll(body);
    clients[0].setQueryData(query.queryKey, { ...active, title: 'More updates' });
    await screen.findByText('More updates');
    expect(body.scrollTop).toBe(100);
    expect(body.querySelectorAll('.ant-spin')).toHaveLength(0);
    expect(screen.getByRole('textbox', { name: 'Message' })).not.toBeDisabled();
  });
  it.each(['puck', 'header'])('reopens cached chat at the latest message via %s after reading older messages', async entry => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('aw-chief-body') ? 1600 : 0;
    });
    const viewport = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('aw-chief-body') ? 400 : 0;
    });
    try {
      localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
      vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns: [
        { id: 200, direction: 'OUT', content: 'Latest reply', status: 'COMPLETED', gmtCreate: '' },
      ] } as api.Conversation);
      const user = userEvent.setup(); mount();
      await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
      await screen.findByText('Latest reply');
      const body = screen.getByRole('dialog').querySelector('.aw-chief-body') as HTMLElement;
      await waitFor(() => expect(body.scrollTop).toBe(1600));
      body.scrollTop = 100;
      fireEvent.scroll(body);
      await user.click(screen.getByRole('button', { name: 'Collapse conversation' }));
      // Reopening shows the cache first; positioning must not depend on the next network request completing.
      vi.mocked(api.getConversation).mockReturnValue(new Promise(() => {}));
      if (entry === 'header') act(() => openChiefPanel({ expanded: false }));
      else await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
      const reopened = screen.getByRole('dialog').querySelector('.aw-chief-body') as HTMLElement;
      expect(reopened).not.toBe(body);
      expect(screen.getByText('Latest reply')).toBeInTheDocument();
      await waitFor(() => expect(reopened.scrollTop).toBe(1600));
    } finally {
      height.mockRestore();
      viewport.mockRestore();
    }
  });
  it.each(['zh-CN', 'en-US'])('hides the speaker label on user messages while keeping it on assistant messages (%s)', async locale => {
    await i18n.changeLanguage(locale);
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns: [
      { id: 200, direction: 'IN', content: 'User question', status: 'COMPLETED', error: null, gmtCreate: '' },
      { id: 201, direction: 'OUT', content: 'Assistant answer', status: 'COMPLETED', gmtCreate: '' },
    ] } as api.Conversation);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: i18n.t('chiefOfStaff:open') }));
    await screen.findByText('User question');
    const sections = Array.from(document.querySelectorAll('.aw-chief-message')) as HTMLElement[];
    expect(sections).toHaveLength(2);
    const [userSection, assistantSection] = sections;
    expect(within(userSection).queryByText('You')).not.toBeInTheDocument();
    expect(userSection.querySelector('.aw-chief-message-heading .aw-chief-secondary')).toBeNull();
    expect(within(assistantSection).getByText('Chief of Staff')).toBeInTheDocument();
    const copyName = i18n.t('chiefOfStaff:copyMessage');
    const userCopies = within(userSection).getAllByRole('button', { name: copyName });
    expect(userCopies).toHaveLength(2);
    const heading = userSection.querySelector('.aw-chief-message-heading') as HTMLElement;
    expect(heading.contains(userCopies[0])).toBe(true);
    expect(heading.compareDocumentPosition(within(userSection).getByText('User question')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(assistantSection).getAllByRole('button', { name: copyName })).toHaveLength(2);
    await i18n.changeLanguage('zh-CN');
  });
  it.each(['zh-CN', 'en-US'])('offers copy before a rich Markdown template and preserves its full content (%s)', async locale => {
    await i18n.changeLanguage(locale);
    const template = 'Copy the template below and replace the examples with your actual project information.\n\n#### 1. Code repositories\n\n- `console`: `git@example.test:team/console.git`; default branch `main`.\n\n#### 2. Build and test\n\nBuild: `npm run build`\n\n#### 3. Database scripts\n\nNot applicable.\n\n#### 4. Database configuration\n\nRead from environment variables.\n\n#### 5. Deployment\n\nDeployment target branch: `dev`.';
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100, x: 24, y: 24, width: 440, height: 620 }));
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns: [{ id: 200, direction: 'OUT', content: template, status: 'COMPLETED', gmtCreate: '' }] } as api.Conversation);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: i18n.t('chiefOfStaff:open') }));
    const copyButtons = await screen.findAllByRole('button', { name: i18n.t('chiefOfStaff:copyMessage') });
    const firstSection = await screen.findByRole('heading', { name: '1. Code repositories' });
    expect(copyButtons).toHaveLength(2);
    expect(copyButtons[0].compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const lastSection = screen.getByRole('heading', { name: '5. Deployment' });
    expect(lastSection.compareDocumentPosition(copyButtons[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // jsdom FileReader cannot read the Node Blob used by HTTP fixtures.
    // Assert the browser clipboard boundary instead of user-event's readback shim.
    // eslint-disable-next-line no-restricted-properties -- Verify the fallback-capable clipboard helper.
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    for (const copyButton of copyButtons) {
      writeText.mockClear();
      await user.click(copyButton);
      expect(writeText).toHaveBeenCalledWith(template);
    }
    expect(screen.queryByRole('button', { name: 'Reply to this message' })).not.toBeInTheDocument();
    await i18n.changeLanguage('zh-CN');
  });
  it('uses the paged copy button when a turn content is truncated', async () => {
    server.use(http.get('/api/platform/conversations/100/turns/200/content', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { content: 'Long answer', segmentIndex: 0, nextCursor: null, hasMore: false },
    })));
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns: [
      { id: 200, direction: 'OUT', content: 'Long answer', contentHasMore: true, status: 'COMPLETED', error: null, gmtCreate: '' },
    ] } as api.Conversation);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('Long answer');
    const copies = screen.getAllByRole('button', { name: i18n.t('chiefOfStaff:copyMessage') });
    expect(copies).toHaveLength(2);
    for (const copy of copies) expect(copy).toHaveAttribute('data-testid', 'copy-message-button');
  });
  it('uploads a screenshot and sends its server image reference even without text', async () => {
    const image = { id: 'image-1', name: 'screenshot.png', url: 'https://example.test/image.png', contentType: 'image/png', size: 8 };
    vi.mocked(api.uploadImage).mockResolvedValue(image);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    fireEvent.paste(screen.getByRole('textbox', { name: 'Message' }), { clipboardData: { items: [], files: [new File(['png'], 'screenshot.png', { type: 'image/png' })] } });
    expect(await screen.findByAltText('screenshot.png')).toBeInTheDocument();
    expect(api.uploadImage).toHaveBeenCalledWith(100, expect.any(File));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(100, 'Please inspect and analyze the attached images.', expect.any(String), '/workitems/128', ['image-1']));
  });
  function draftImages() { return Array.from(document.querySelectorAll('.aw-chief-image-draft')); }
  it('uploads consecutive screenshots that share the same file name', async () => {
    vi.mocked(api.uploadImage)
      .mockResolvedValueOnce({ id: 'image-1', name: 'image.png', url: 'https://example.test/1.png', contentType: 'image/png', size: 8 })
      .mockResolvedValueOnce({ id: 'image-2', name: 'image.png', url: 'https://example.test/2.png', contentType: 'image/png', size: 9 });
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    const input = await screen.findByRole('textbox', { name: 'Message' });
    fireEvent.paste(input, { clipboardData: { items: [], files: [new File(['first'], 'image.png', { type: 'image/png' })] } });
    await waitFor(() => expect(draftImages()).toHaveLength(1));
    await act(async () => {});
    fireEvent.paste(input, { clipboardData: { items: [], files: [new File(['second'], 'image.png', { type: 'image/png' })] } });
    await waitFor(() => expect(draftImages()).toHaveLength(2));
    expect(api.uploadImage).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(100, 'Please inspect and analyze the attached images.', expect.any(String), '/workitems/128', ['image-1', 'image-2']));
  });
  it('uploads every same-named file in a single paste and removes one independently', async () => {
    let sequence = 0;
    vi.mocked(api.uploadImage).mockImplementation(async (_id, file) => ({ id: `image-${++sequence}`, name: file.name, url: `https://example.test/${sequence}.png`, contentType: file.type, size: file.size }));
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    const input = await screen.findByRole('textbox', { name: 'Message' });
    fireEvent.paste(input, { clipboardData: { items: [], files: [new File(['first'], 'image.png', { type: 'image/png' }), new File(['second'], 'image.png', { type: 'image/png' })] } });
    await waitFor(() => expect(draftImages()).toHaveLength(2));
    expect(api.uploadImage).toHaveBeenCalledTimes(2);
    await user.click(screen.getAllByRole('button', { name: 'Remove image image.png' })[0]);
    expect(draftImages()).toHaveLength(1);
  });
  it('uploads several same-named files chosen together from the picker', async () => {
    let sequence = 0;
    vi.mocked(api.uploadImage).mockImplementation(async (_id, file) => ({ id: `image-${++sequence}`, name: file.name, url: `https://example.test/${sequence}.png`, contentType: file.type, size: file.size }));
    const view = mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    const picker = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [new File(['first'], 'image.png', { type: 'image/png' }), new File(['second'], 'image.png', { type: 'image/png' })] } });
    await waitFor(() => expect(draftImages()).toHaveLength(2));
    expect(api.uploadImage).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/already exists/)).not.toBeInTheDocument();
  });
  it('rejects the eleventh image with image-specific copy', async () => {
    let sequence = 0;
    vi.mocked(api.uploadImage).mockImplementation(async (_id, file) => ({ id: `image-${++sequence}`, name: file.name, url: `https://example.test/${sequence}.png`, contentType: file.type, size: file.size }));
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    const input = await screen.findByRole('textbox', { name: 'Message' });
    const ten = Array.from({ length: 10 }, () => new File(['png'], 'image.png', { type: 'image/png' }));
    fireEvent.paste(input, { clipboardData: { items: [], files: ten } });
    await waitFor(() => expect(draftImages()).toHaveLength(10));
    await act(async () => {});
    fireEvent.paste(input, { clipboardData: { items: [], files: [new File(['png'], 'image.png', { type: 'image/png' })] } });
    expect(await screen.findByText('Add up to 10 images.')).toBeInTheDocument();
    expect(api.uploadImage).toHaveBeenCalledTimes(10);
  });
  it('rejects a non-image file picked for upload with image-specific copy', async () => {
    const view = mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    const picker = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [new File(['gif'], 'anim.gif', { type: 'image/gif' })] } });
    expect(await screen.findByText('PNG, JPEG, and WebP images are supported.')).toBeInTheDocument();
    expect(api.uploadImage).not.toHaveBeenCalled();
  });
  it('ignores a picker change without any file', async () => {
    const view = mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    const picker = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, { target: { files: [] } });
    fireEvent.change(picker, { target: {} });
    expect(api.uploadImage).not.toHaveBeenCalled();
    expect(draftImages()).toHaveLength(0);
  });
  it('keeps setup errors visible and offers the draft configuration entry', async () => {
    vi.mocked(api.setupStatus).mockResolvedValue({ ...ready, ready: false, skillsConfigured: false });
    vi.mocked(api.completeSetup).mockRejectedValue(new Error('Draft requires review'));
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await user.click(await screen.findByRole('button', { name: 'Complete setup' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Draft requires review');
    expect(screen.getByRole('button', { name: 'Review agent configuration and draft' })).toBeInTheDocument();
  });
  it('can always reopen a collapsed assistant and saves messages with the current route', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Inspect this workitem');
    await user.click(screen.getByRole('button', { name: 'Next workitem' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(100, 'Inspect this workitem', expect.any(String), '/workitems/129'));
    await user.click(screen.getByRole('button', { name: 'Collapse conversation' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
  it('renders a compact icon-only launcher without the title text', () => {
    mount();
    const launcher = screen.getByRole('button', { name: 'Open Chief of Staff' });
    expect(launcher).toHaveClass('aw-chief-puck');
    expect(launcher.textContent).toBe('');
    expect(launcher.querySelector('.aw-chief-icon')).not.toBeNull();
    expect(launcher.querySelector('.anticon')).toBeNull();
    expect(screen.queryByText('Chief of Staff')).not.toBeInTheDocument();
  });
  it('tucks the launcher against the edge and expands it again on demand', async () => {
    const user = userEvent.setup(); mount();
    const row = document.querySelector('.aw-chief-launch') as HTMLElement;
    expect(row).not.toHaveClass('aw-chief-tucked');
    expect(document.querySelector('.aw-chief-grip')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Collapse to edge' }));
    expect(row).toHaveClass('aw-chief-tucked');
    expect(document.querySelector('.aw-chief')).toHaveStyle({ right: '0px' });
    expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-expanded', 'false');
    expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ docked: true, x: 0 });
    await user.click(screen.getByRole('button', { name: 'Expand' }));
    expect(row).not.toHaveClass('aw-chief-tucked');
    expect(screen.getByRole('button', { name: 'Collapse to edge' })).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('.aw-chief-grip')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ docked: false });
  });
  it('releases the dock button focus when tucking and keeps it when expanding', async () => {
    const user = userEvent.setup(); mount();
    const dock = screen.getByRole('button', { name: 'Collapse to edge' });
    dock.focus();
    expect(document.activeElement).toBe(dock);
    await user.click(dock);
    expect(document.activeElement).not.toBe(dock);
    const undock = screen.getByRole('button', { name: 'Expand' });
    undock.focus();
    expect(document.activeElement).toBe(undock);
    await user.click(undock);
    expect(document.activeElement).toBe(undock);
  });
  it('restores the tucked launcher without a grip and keeps it visible while the conversation is open', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100, x: 0, y: 24, width: 440, height: 620, docked: true }));
    const user = userEvent.setup(); mount();
    const row = document.querySelector('.aw-chief-launch') as HTMLElement;
    expect(row).toHaveClass('aw-chief-tucked');
    expect(document.querySelector('.aw-chief-grip')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(row).not.toHaveClass('aw-chief-tucked');
  });
  it('allows disabling page context and starting a separate conversation', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    await user.click(screen.getByRole('switch', { name: 'Current page context' }));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Hello');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(100, 'Hello', expect.any(String), null));
    await user.click(screen.getByRole('button', { name: 'New conversation' }));
    expect(screen.queryByText('My conversation')).not.toBeInTheDocument();
  });
  it('shows historical tool input, output and status, with private confirmation controls', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns: [{ id: 200, direction: 'IN', content: 'Inspect', status: 'SUCCESS', error: null, gmtCreate: '' }] });
    server.use(http.get('/api/platform/conversations/100/turns/200/event-summaries', () => HttpResponse.json({
      success: true, code: '0', data: summaryPage([{
        eventId: 1, eventType: 'tool_result', dispatchAttempt: 1, eventSeq: 1,
        occurredAt: '2026-01-01T00:00:00Z', state: 'READY', truncated: false, detailAvailable: false,
        summary: '', contentLength: 1, totalSegments: 1,
        payload: JSON.stringify({ tool: 'autowonder.get_workitem', callId: 'call-1', status: 'completed', output: 'Workitem details' }),
      }]),
    })));
    vi.mocked(api.getPlans).mockResolvedValue([{ id: 'plan-1', turnId: 200, actionsJson: '[]', payloadHash: 'hash', status: 'PENDING', resultJson: null, expiresAt: '2099-01-01T00:00:00Z' }]);
    const user = userEvent.setup(); mount(); await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(screen.queryByText('autowonder.get_workitem')).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'View execution details' }));
    await screen.findByText('autowonder.get_workitem');
    expect(screen.getByText('Workitem details')).toBeInTheDocument();
    expect(screen.queryByText(/Share/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm execution' }));
    await waitFor(() => expect(api.resolvePlan).toHaveBeenCalledWith(100, 'plan-1', 'hash', true));
  });
  it('gates setup to administrators and never starts an AI call during bootstrap', async () => {
    vi.mocked(api.setupStatus).mockResolvedValue({ ...ready, executorConfigured: false, launchConfigured: false, ready: false, executorId: null });
    useAuthStore.getState().setAccessLevel('READ_ONLY');
    const user = userEvent.setup(); mount(); await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('Ask your project administrator to complete setup or start the executor.');
    expect(screen.queryByRole('button', { name: 'Complete setup' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
  it('does not restore another account conversation preference', async () => {
    localStorage.setItem('chief-of-staff:99:1', JSON.stringify({ conversationId: 999 }));
    const user = userEvent.setup(); mount(); await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    expect(api.getConversation).not.toHaveBeenCalled();
  });
});
describe('Chief of Staff dragging', () => {
  it('drags the collapsed puck in both axes, persists, and does not open the panel', () => {
    mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, -60, -120);
    expect(chief()).toHaveStyle({ right: '80px', bottom: '140px' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(storedPrefs()).toMatchObject({ x: 80, y: 140 });
  });
  it('treats a sub-threshold move as a click', async () => {
    mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, 2, 2);
    fireEvent.click(puck);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(chief()).toHaveStyle({ right: '20px', bottom: '20px' });
  });
  it('suppresses the click after a drag and accepts the next click', async () => {
    mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, 0, -80);
    fireEvent.click(puck);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(puck);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('ignores secondary buttons, extra pointers and unmatched pointer events', () => {
    mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, 0, -100, { button: 2 });
    expect(chief()).toHaveStyle({ bottom: '20px' });
    fireEvent(puck, pointerEvent('pointerdown', 1, 100, 100));
    fireEvent(puck, pointerEvent('pointerdown', 2, 100, 100));
    fireEvent(puck, pointerEvent('pointermove', 2, 100, 0));
    fireEvent(puck, pointerEvent('pointerup', 2, 100, 0));
    expect(chief()).toHaveStyle({ bottom: '20px' });
    fireEvent(puck, pointerEvent('pointermove', 1, 100, 0));
    expect(chief()).toHaveStyle({ bottom: '120px' });
    fireEvent(puck, pointerEvent('pointerup', 1, 100, 0));
    expect(vi.mocked(Element.prototype.setPointerCapture)).toHaveBeenCalledTimes(1);
  });
  it('locks the docked puck to vertical movement and keeps the launcher tucked', () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ x: 0, y: 120, docked: true }));
    mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, 80, -40);
    expect(chief()).toHaveStyle({ right: '0px', bottom: '160px' });
    expect(document.querySelector('.aw-chief-launch')).toHaveClass('aw-chief-tucked');
    expect(storedPrefs()).toMatchObject({ x: 0, y: 160, docked: true });
  });
  it('drag the exposed edge button vertically without undocking, then still toggles it on a later click', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ x: 0, y: 120, docked: true }));
    mount();
    const dock = screen.getByRole('button', { name: 'Expand' });
    drag(dock, 0, -60);
    expect(chief()).toHaveStyle({ right: '0px', bottom: '180px' });
    fireEvent.click(dock);
    expect(screen.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    expect(storedPrefs()).toMatchObject({ docked: true, x: 0 });
    await new Promise(resolve => setTimeout(resolve, 0));
    fireEvent.click(dock);
    expect(screen.getByRole('button', { name: 'Collapse to edge' })).toBeInTheDocument();
    expect(storedPrefs()).toMatchObject({ docked: false });
  });
  it('moves the expanded panel with the puck and keeps the header draggable', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByRole('dialog');
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, 0, 60);
    expect(chief()).toHaveStyle({ right: '20px', bottom: '0px' });
    drag(document.querySelector('.aw-chief-header') as HTMLElement, 0, -100);
    expect(chief()).toHaveStyle({ right: '20px', bottom: '100px' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
  it('keeps the docked launcher at the right edge when the header is dragged', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100, x: 0, y: 80, width: 440, height: 620, docked: true }));
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByRole('dialog');
    drag(document.querySelector('.aw-chief-header') as HTMLElement, -200, -40);
    expect(chief()).toHaveStyle({ right: '0px', bottom: '116px' });
    expect(storedPrefs()).toMatchObject({ x: 0, docked: true });
    await user.click(screen.getByRole('button', { name: 'Collapse conversation' }));
    expect(document.querySelector('.aw-chief-launch')).toHaveClass('aw-chief-tucked');
  });
  it('does not start a drag from header buttons', async () => {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByRole('dialog');
    drag(screen.getByRole('button', { name: 'Conversation history' }), -120, -80);
    expect(chief()).toHaveStyle({ right: '20px', bottom: '20px' });
  });
  it('drags the grip in both axes', () => {
    mount();
    drag(document.querySelector('.aw-chief-grip') as HTMLElement, -60, -40);
    expect(chief()).toHaveStyle({ right: '80px', bottom: '60px' });
  });
  it('reclamps the stored position on mount and after a viewport resize', () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ x: 2000, y: 2000 }));
    mount();
    expect(chief()).toHaveStyle({ right: '1100px', bottom: '720px' });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    fireEvent(window, new Event('resize'));
    expect(chief()).toHaveStyle({ right: '620px', bottom: '520px' });
    expect(storedPrefs()).toMatchObject({ x: 620, y: 520 });
  });
  it('reclamps and re-docks the launcher when the viewport shrinks', () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ x: 300, y: 2000, docked: true }));
    mount();
    expect(chief()).toHaveStyle({ right: '0px', bottom: '720px' });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    fireEvent(window, new Event('resize'));
    expect(chief()).toHaveStyle({ right: '0px', bottom: '520px' });
  });
  it('stops on pointercancel and accepts a click once suppression clears', async () => {
    mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    drag(puck, 0, -80, { cancel: true });
    fireEvent(puck, pointerEvent('pointermove', 1, 0, 300));
    expect(chief()).toHaveStyle({ bottom: '100px' });
    await new Promise(resolve => setTimeout(resolve, 0));
    fireEvent.click(puck);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('opens and closes the panel from the keyboard', async () => {
    const user = userEvent.setup(); mount();
    const puck = screen.getByRole('button', { name: 'Open Chief of Staff' });
    puck.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
describe('Chief of Staff wide view', () => {
  async function openPanel() {
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    return { user, panel: await screen.findByRole('dialog') };
  }
  function fullRect(rect: { width: number; height: number; right?: number; bottom?: number }) {
    return { top: 0, left: 0, x: 0, y: 0, toJSON: () => ({}), right: 0, bottom: 0, ...rect } as DOMRect;
  }
  function mockPanelRect(panel: Element, rect: { width: number; height: number; right?: number; bottom?: number }) {
    return vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(fullRect(rect));
  }
  function emitResize(panel: Element) {
    const observer = TestResizeObserver.instances.at(-1)!;
    act(() => observer.callback([{ target: panel } as unknown as ResizeObserverEntry], observer as unknown as ResizeObserver));
  }
  it('expands to the wide overlay and exits from the header button', async () => {
    const { user, panel } = await openPanel();
    expect(panel).toHaveStyle({ width: '440px', height: '620px' });
    await user.click(wideButton('Wide view'));
    expect(panel).toHaveClass('aw-chief-expanded');
    expect(panel.style.width).toBe('');
    expect(panel.style.height).toBe('');
    const exit = wideButton('Exit wide view');
    expect(exit).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Open Chief of Staff' })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ expanded: true });
    await user.click(exit);
    expect(panel).not.toHaveClass('aw-chief-expanded');
    expect(panel).toHaveStyle({ width: '440px', height: '620px' });
    expect(screen.getByRole('button', { name: 'Open Chief of Staff' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ expanded: false });
  });
  it('exits wide view on Escape while keeping the panel open and the draft intact', async () => {
    const { user, panel } = await openPanel();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'keep me');
    await user.click(wideButton('Wide view'));
    await user.keyboard('{Escape}');
    expect(panel).not.toHaveClass('aw-chief-expanded');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('keep me');
  });
  it('ignores Escape during composition or when another handler consumed it', async () => {
    const { user, panel } = await openPanel();
    await user.click(wideButton('Wide view'));
    fireEvent.keyDown(panel, { key: 'Escape', keyCode: 229, isComposing: true });
    expect(panel).toHaveClass('aw-chief-expanded');
    const consumed = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    consumed.preventDefault();
    fireEvent(panel, consumed);
    expect(panel).toHaveClass('aw-chief-expanded');
    await user.keyboard('{Escape}');
    expect(panel).not.toHaveClass('aw-chief-expanded');
  });
  it('restores the wide state after collapsing and reopening the panel', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100, expanded: true }));
    const { user, panel } = await openPanel();
    expect(panel).toHaveClass('aw-chief-expanded');
    expect(screen.queryByRole('button', { name: 'Open Chief of Staff' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Collapse conversation' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    expect(screen.getByRole('dialog')).toHaveClass('aw-chief-expanded');
  });
  it('does not drag the panel from its header in wide view', async () => {
    const { user } = await openPanel();
    await user.click(wideButton('Wide view'));
    drag(document.querySelector('.aw-chief-header') as HTMLElement, -120, -80);
    expect(chief()).toHaveStyle({ right: '20px', bottom: '20px' });
  });
  it('hides the wide view switch on narrow viewports', async () => {
    stubMatchMedia(true);
    const { panel } = await openPanel();
    expect(panel).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wide view' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conversation history' })).toBeInTheDocument();
  });
  it('clamps stored sizes to ninety percent of the viewport', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ width: 2000, height: 2000 }));
    const { panel } = await openPanel();
    expect(panel).toHaveStyle({ width: '1152px', height: '720px' });
  });
  it('persists panel size changes reported by the resize observer', async () => {
    const { panel } = await openPanel();
    mockPanelRect(panel, { width: 500, height: 650 });
    emitResize(panel);
    expect(panel).toHaveStyle({ width: '500px', height: '650px' });
    expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ width: 500, height: 650 });
  });
  it('exits wide view with the size dragged out once the pointer is released', async () => {
    const { user, panel } = await openPanel();
    const rect = mockPanelRect(panel, { width: 1229, height: 736, right: 1260, bottom: 760 });
    await user.click(wideButton('Wide view'));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000);
    rect.mockReturnValue(fullRect({ width: 1180, height: 700, right: 1220, bottom: 720 }));
    emitResize(panel);
    // Intermediate drag frames must not exit immediately, or the user's final dragged size would be lost
    expect(panel).toHaveClass('aw-chief-expanded');
    rect.mockReturnValue(fullRect({ width: 1000, height: 700, right: 1200, bottom: 720 }));
    emitResize(panel);
    expect(panel).toHaveClass('aw-chief-expanded');
    clock.mockRestore();
    fireEvent(window, new Event('pointerup'));
    expect(panel).not.toHaveClass('aw-chief-expanded');
    expect(panel).toHaveStyle({ width: '1000px', height: '700px' });
    expect(chief()).toHaveStyle({ right: '80px', bottom: '32px' });
    expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ expanded: false, width: 1000, height: 700, x: 80, y: 32 });
  });
  it('stays wide when the pointer is released without a manual resize', async () => {
    const { user, panel } = await openPanel();
    mockPanelRect(panel, { width: 1229, height: 736, right: 1260, bottom: 760 });
    await user.click(wideButton('Wide view'));
    fireEvent(window, new Event('pointerup'));
    expect(panel).toHaveClass('aw-chief-expanded');
  });
  it('keeps wide view when the viewport rather than the panel changes size', async () => {
    const { user, panel } = await openPanel();
    const rect = mockPanelRect(panel, { width: 1229, height: 736, right: 1260, bottom: 760 });
    await user.click(wideButton('Wide view'));
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    fireEvent(window, new Event('resize'));
    rect.mockReturnValue(fullRect({ width: 1382, height: 828, right: 1414, bottom: 864 }));
    emitResize(panel);
    expect(panel).toHaveClass('aw-chief-expanded');
  });
});
describe('wideResizeExit', () => {
  const viewport = { width: 1280, height: 800 };
  it('ignores missing baselines and changes within two pixels', () => {
    expect(wideResizeExit({ width: 1229, height: 736, right: 1260, bottom: 760 }, null, viewport, false)).toBeNull();
    expect(wideResizeExit({ width: 1231, height: 735, right: 1260, bottom: 760 }, { width: 1229, height: 736 }, viewport, false)).toBeNull();
  });
  it('clamps the new size to the normal bounds and keeps the position continuous', () => {
    expect(wideResizeExit({ width: 1000, height: 700, right: 1200, bottom: 720 }, { width: 1229, height: 736 }, viewport, false))
      .toMatchObject({ width: 1000, height: 700, x: 80, y: 32 });
    expect(wideResizeExit({ width: 1400, height: 1000, right: 1280, bottom: 800 }, { width: 1000, height: 600 }, viewport, false))
      .toMatchObject({ width: 1152, height: 720, x: 0, y: 0 });
    expect(wideResizeExit({ width: 300, height: 300, right: 1280, bottom: 790 }, { width: 1000, height: 600 }, viewport, true))
      .toMatchObject({ width: 340, height: 400, x: 0, y: 0 });
  });
});

it('renders seven and two answers under their IN turns after reload and never reopens settled pending cards', async () => {
  localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
  const rows = (count: number, turnId: number) => Array.from({ length: count }, (_, i) => ({ requestId: `q-${turnId}-${i}`, turnId,
    mode: 'form', message: `question ${turnId}/${i}`, requestedSchema: '{"type":"object","properties":{"value":{"type":"string","title":"Answer"}}}',
    status: 'ANSWERED', gmtCreate: '', answerJson: JSON.stringify({ value: `exact answer ${turnId}/${i}` }), deliveryStatus: 'WRITTEN' as const }));
  const cards = [...rows(7, 200), ...rows(2, 202)];
  vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, questionHistory: cards, answerDeliveries: cards,
    pendingElicitations: cards.map(card => ({ ...card, status: 'PENDING' })),
    turns: [{ id: 200, direction: 'IN', content: 'First request', status: 'SUCCESS', error: null, gmtCreate: '' },
      { id: 201, direction: 'OUT', content: 'First result', status: 'SUCCESS', error: null, gmtCreate: '' },
      { id: 202, direction: 'IN', content: 'Second request', status: 'SUCCESS', error: null, gmtCreate: '' }] });
  const user = userEvent.setup(); const view = mount();
  await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
  for (const card of cards) expect(await screen.findAllByText(JSON.parse(card.answerJson).value)).toHaveLength(1);
  expect(screen.queryByText('Answer written to the executor, waiting for further progress')).not.toBeInTheDocument();
  expect(screen.queryByTestId('elicitation-wizard-q-200-0')).not.toBeInTheDocument();
  expect(screen.getByText('exact answer 200/0').closest('section')).toHaveTextContent('First request');
  expect(screen.getByText('exact answer 202/0').closest('section')).toHaveTextContent('Second request');
  view.unmount(); mount();
  await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
  for (const card of cards) expect(await screen.findAllByText(JSON.parse(card.answerJson).value)).toHaveLength(1);
});

it('restores expired original context without sending and respects Chief edit permissions and processing', async () => {
  localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
  const expired = { requestId: 'expired', turnId: 200, mode: 'form', message: 'Expired question', requestedSchema: '{"type":"object","properties":{"value":{"type":"string","title":"Question detail"}}}', status: 'EXPIRED', gmtCreate: '' };
  const data = { ...conversation, questionHistory: [expired], pendingElicitations: [{ ...expired, status: 'PENDING' }],
    turns: [{ id: 200, direction: 'IN', content: 'Actual original request', status: 'CANCELED', error: null, gmtCreate: '' },
      { id: 201, direction: 'OUT', content: 'persisted fallback', status: 'CANCELED', error: null, gmtCreate: '', display: { content: { code: 'QUESTION_EXPIRED' as const, args: {} } } }] };
  vi.mocked(api.getConversation).mockResolvedValue(data);
  const user = userEvent.setup(); mount();
  await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
  const input = await screen.findByRole('textbox', { name: 'Message' });
  const restore = await screen.findByRole('button', { name: 'Continue answering' });
  expect(screen.getByText('Closed after waiting for an answer')).toBeInTheDocument();
  expect(screen.queryByTestId('elicitation-wizard-expired')).not.toBeInTheDocument();
  expect(screen.queryByText('persisted fallback')).not.toBeInTheDocument();
  await user.type(input, 'Keep this draft');
  await user.click(restore); await user.click(restore);
  expect((input as HTMLTextAreaElement).value).toContain('Keep this draft\n\n');
  expect((input as HTMLTextAreaElement).value).toContain('Actual original request');
  expect((input as HTMLTextAreaElement).value).toContain('Question detail');
  expect((input as HTMLTextAreaElement).value.match(/Actual original request/g)).toHaveLength(1);
  expect(api.sendMessage).not.toHaveBeenCalled(); expect(api.replyElicitation).not.toHaveBeenCalled();
  act(() => useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Project', description: '' }, 'READ_ONLY'));
  expect(restore).toBeDisabled();
  act(() => useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Project', description: '' }, 'ADMIN'));
  const query = clients[0].getQueryCache().findAll().find(q => q.state.data === data)!;
  act(() => clients[0].setQueryData(query.queryKey, { ...data, processingStatus: 'PROCESSING', processingTurnId: 202 }));
  await waitFor(() => expect(restore).toBeDisabled());
  act(() => clients[0].setQueryData(query.queryKey, data));
  await waitFor(() => expect(restore).toBeEnabled());
  await user.click(screen.getByRole('button', { name: 'Send' }));
  await waitFor(() => expect(api.sendMessage).toHaveBeenCalledOnce());
  expect(api.replyElicitation).not.toHaveBeenCalled();
});

it('suppresses a stale Chief wizard after live-only resolution and resets identity scope on conversation switch', async () => {
  localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
  const pending = { requestId: 'reused-request', turnId: 200, mode: 'form', message: 'Live question', requestedSchema: '{"type":"object","properties":{"value":{"type":"string"}}}', status: 'PENDING', gmtCreate: '' };
  const first = { ...conversation, acpInteractionSupported: true, processingStatus: 'PROCESSING', processingTurnId: 200,
    pendingElicitations: [pending], turns: [{ id: 200, direction: 'IN', content: 'First live IN', status: 'PROCESSING', error: null, gmtCreate: '' }] };
  const second = { ...first, id: 101, title: 'Second conversation', pendingElicitations: [{ ...pending, message: 'Second pending question' }] };
  vi.mocked(api.getConversation).mockImplementation(async id => id === 100 ? first : second);
  vi.mocked(api.listConversations).mockResolvedValue([second]);
  const row = (id: number, eventType: string, data: Record<string, unknown>) => ({ eventId: id, eventType,
    dispatchAttempt: 1, eventSeq: id, occurredAt: '2026-01-01T00:00:00Z', state: 'READY', truncated: false,
    detailAvailable: false, summary: '', contentLength: 1, totalSegments: 1, payload: JSON.stringify({ data }) });
  server.use(http.get('/api/platform/conversations/100/turns/200/event-summaries', () => HttpResponse.json({
    success: true, code: '0', data: summaryPage([
      row(1, 'acp_elicitation', { requestId: pending.requestId, message: pending.message }),
      row(2, 'acp_elicitation_resolved', { requestId: pending.requestId, action: 'accept', status: 'ANSWERED', content: { value: 'live answer' } }),
    ]),
  })));
  const user = userEvent.setup(); mount();
  await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
  expect(await screen.findByText('live answer')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByTestId('elicitation-wizard-reused-request')).not.toBeInTheDocument());
  await user.click(screen.getByRole('button', { name: 'Conversation history' }));
  await user.click(await screen.findByRole('button', { name: 'Second conversation' }));
  expect(await screen.findByTestId('elicitation-wizard-reused-request')).toHaveTextContent('Second pending question');
  expect(screen.queryByText('live answer')).not.toBeInTheDocument();
});

describe('Chief of Staff guided setup', () => {
  it.each([false, true])('completes setup, generates, and copies in one click without waiting for polling (older poll: %s)', async (olderPoll) => {
    const initial = { ...ready, executorId: null, executorConfigured: false, launchConfigured: false, ready: false };
    const configured = { ...ready, ready: false };
    vi.mocked(api.setupStatus).mockResolvedValue(initial);
    vi.mocked(api.completeSetup).mockResolvedValue(configured);
    vi.mocked(buildExecutorLaunchCommand).mockResolvedValue(launchCommand);
    const completed = vi.fn();
    const unsubscribe = subscribeGuideEvents(event => {
      if (event.type === 'substep-completed') completed();
    });
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 0, capabilityReady: true });
    mount();
    act(() => openChiefPanel({ expanded: false }));
    await screen.findByRole('button', { name: 'Generate and copy command' });
    let resolveOlderPoll: ((value: api.SetupStatus) => void) | undefined;
    if (olderPoll) {
      const pendingPoll = new Promise<api.SetupStatus>(resolve => { resolveOlderPoll = resolve; });
      vi.mocked(api.setupStatus).mockReturnValueOnce(pendingPoll);
      act(() => { void clients[0].refetchQueries({ queryKey: ['chiefOfStaff', 7, 1, 'setup'], exact: true }); });
      await waitFor(() => expect(resolveOlderPoll).toBeDefined());
    }
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));
    await waitFor(() => expect(completed).toHaveBeenCalledTimes(1));
    // An older setup GET must not erase the executor returned by the completed POST.
    await act(async () => { resolveOlderPoll?.(initial); });
    expect(buildExecutorLaunchCommand).toHaveBeenCalledWith(20, { os: 'posix' });
    expect(await screen.findByText('cmd-x')).toBeInTheDocument();
    expect(screen.queryByText('The action did not succeed. Retry; you stay on this step.')).not.toBeInTheDocument();
    unsubscribe();
  });

  it('renders only the guided preparation panel and hides the composer during phase 1', async () => {
    vi.mocked(api.setupStatus).mockResolvedValue({ ...ready, executorConfigured: false, launchConfigured: false, ready: false });
    vi.mocked(api.completeSetup).mockResolvedValue({ ...ready, ready: false });
    vi.mocked(buildExecutorLaunchCommand).mockResolvedValue(launchCommand);
    const events: unknown[] = [];
    const unsubscribe = subscribeGuideEvents(event => events.push(event));
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: false });
    expect(await screen.findByText('Prepare the launch command')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Qoder' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conversation history' })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));
    await waitFor(() => expect(events).toContainEqual({ type: 'substep-completed' }));
    unsubscribe();
  });

  it('keeps the composer visible in the initialization phase while the conversation is processing', async () => {
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, processingStatus: 'PROCESSING', processingTurnId: 201,
      turns: [{ id: 201, direction: 'IN', content: 'Please initialize the current workspace', status: 'PROCESSING', gmtCreate: '' }] } as api.Conversation);
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: false, conversationId: 100 });
    expect(await screen.findByText(/The initialization request is prefilled/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop reply' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('prefills the initialization prompt and sends it with the reserved identity', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    const events: unknown[] = [];
    const unsubscribe = subscribeGuideEvents(event => events.push(event));
    mount();
    openChiefPanel({
      expanded: true,
      conversationId: 100,
      clientMessageId: 'reserved-1',
      prefill: 'Please initialize the current workspace and guide me through the configuration required for software delivery.',
    });
    const input = await screen.findByRole('textbox', { name: 'Message' });
    expect(input).toHaveValue('Please initialize the current workspace and guide me through the configuration required for software delivery.');
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledWith(100,
      'Please initialize the current workspace and guide me through the configuration required for software delivery.', 'reserved-1', '/workitems/128'));
    await waitFor(() => expect(events).toContainEqual({
      type: 'send-succeeded', conversationId: 100, clientMessageId: 'reserved-1',
    }));
    unsubscribe();
  });

  it('never overwrites an existing draft when the guide asks to prefill', async () => {
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    const input = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(input, 'my own draft');
    const results: boolean[] = [];
    openChiefPanel({ expanded: true, conversationId: 100, prefill: 'Please initialize the current workspace and guide me through the configuration required for software delivery.', onPrefillResult: accepted => results.push(accepted) });
    await waitFor(() => expect(results).toEqual([false]));
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('my own draft');
  });

  it('does not leave expanded mode on Escape while the guide is active', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: true, conversationId: 100, clientMessageId: 'reserved-1' });
    const panel = await screen.findByRole('dialog');
    expect(panel).toHaveClass('aw-chief-expanded');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toHaveClass('aw-chief-expanded');
  });

  it('reuses one conversation and one client message id while preparing the guided send', async () => {
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');
    const first = await prepareGuideSend(null);
    const second = await prepareGuideSend(null);
    expect(api.createConversation).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    expect(first.conversationId).toBe(100);
    expect(first.clientMessageId).toMatch(/[0-9a-f-]{8,}/);
    const existing = await prepareGuideSend(55);
    expect(existing.conversationId).toBe(55);
    expect(api.createConversation).toHaveBeenCalledTimes(1);
  });

  it('keeps the user window geometry during the guide and ignores user entry opens', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    act(() => openChiefPanel({ source: 'guide', expanded: true, conversationId: 100, clientMessageId: 'message-1' }));
    const panel = await screen.findByRole('dialog');
    expect(panel).toHaveClass('aw-chief-guide-panel');
    expect(panel).not.toHaveClass('aw-chief-expanded');
    expect(panel).toHaveStyle({ width: '440px', height: '620px' });

    act(() => openChiefPanel({ source: 'user', expanded: false }));

    expect(screen.getByRole('dialog')).toBe(panel);
    expect(await screen.findByTestId('guide-strip')).toBeInTheDocument();
  });

  it('lets the user expand and restore the guided panel from the header', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    act(() => openChiefPanel({ source: 'guide', conversationId: 100, clientMessageId: 'message-1' }));
    const panel = await screen.findByRole('dialog');
    expect(panel).not.toHaveClass('aw-chief-expanded');
    fireEvent.click(screen.getByRole('button', { name: 'Wide view' }));
    expect(panel).toHaveClass('aw-chief-expanded');
    fireEvent.click(screen.getByRole('button', { name: 'Exit wide view' }));
    expect(panel).not.toHaveClass('aw-chief-expanded');
    expect(panel).toHaveStyle({ width: '440px', height: '620px' });
  });

  it('clears a stale conversation when the guide opens phase 1', async () => {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 999 }));
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 1, capabilityReady: true });
    mount();
    act(() => openChiefPanel({ source: 'guide' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(localStorage.getItem('chief-of-staff:7:1') || '{}')).toMatchObject({ conversationId: null }));
    expect(api.getConversation).not.toHaveBeenCalledWith(999);
  });

  it('replaces the panel badge with the strip and never lifts a pending guide over the mask', async () => {
    mount();
    const root = () => document.querySelector('.aw-chief') as HTMLElement;
    act(() => publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 0, capabilityReady: true, pending: true }));
    act(() => openChiefPanel({ source: 'guide', expanded: false, conversationId: null }));
    expect(await screen.findByRole('dialog')).toHaveClass('aw-chief-guide-panel');
    expect(root()).not.toHaveClass('aw-chief-guide-focus');
    expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument();
    expect(document.querySelector('.aw-chief-panel[data-guide-spot]')).not.toBeInTheDocument();

    act(() => publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 0, capabilityReady: true, pending: false }));
    expect(await screen.findByTestId('guide-strip')).toBeInTheDocument();
    await waitFor(() => expect(root()).toHaveClass('aw-chief-guide-focus'));
  });
});

const PROMPT_ZH = 'Please initialize the current workspace and guide me through the configuration required for software delivery.';
const PROMPT_EN = 'Please initialize the current workspace and guide me through the configuration required for software delivery.';
const launchCommand: ExecutorLaunchCommandVO = {
  executorId: 20,
  clientKind: 'QODER_CLI',
  provider: 'qoder',
  memoryMode: 'platform',
  model: null,
  reasoningEffort: null,
  contextWindow: null,
  wsUrl: 'ws://localhost',
  runtimeVersion: '1.0.0',
  os: 'posix',
  debug: false,
  shell: null,
  command: 'cmd-x',
};

describe('Chief of Staff guided prompt and setup states', () => {
  it('follows the language for an untouched prompt but keeps an edited draft', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: true, conversationId: 100, clientMessageId: 'message-1', prefill: PROMPT_ZH });
    const textarea = () => document.querySelector('.aw-chief-input-shell textarea') as HTMLTextAreaElement;
    await waitFor(() => expect(textarea()?.value).toBe(PROMPT_ZH));

    await act(async () => { await i18n.changeLanguage('en-US'); });
    await waitFor(() => expect(textarea().value).toBe(PROMPT_EN));

    const user = userEvent.setup();
    await user.type(textarea(), ' keep me');
    const edited = `${PROMPT_EN} keep me`;
    expect(textarea().value).toBe(edited);
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(textarea().value).toBe(edited);
  });

  it('stops the two minute wait with a retry that resets the window', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: false });
    await screen.findByRole('button', { name: 'Generate and copy command' });
    vi.useFakeTimers();
    act(() => {
      publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 1, capabilityReady: true });
    });
    expect(screen.getByRole('status')).toHaveTextContent('Checking for the executor');

    act(() => { vi.advanceTimersByTime(125000); });
    expect(screen.getByText(/The executor is not online yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(screen.queryByText(/The executor is not online yet/)).not.toBeInTheDocument();
  });

  it('closes the panel when the guide requests it', async () => {
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: true, conversationId: 100, clientMessageId: 'message-1' });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();

    act(() => closeChiefPanel());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('rejects preparing a send after the workspace changed', async () => {
    let resolveCreate: ((value: api.Conversation) => void) | null = null;
    vi.mocked(api.createConversation).mockReturnValue(new Promise<api.Conversation>(resolve => { resolveCreate = resolve; }));
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');

    const pending = prepareGuideSend(null);
    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Other', description: '' }, 'ADMIN'));
    resolveCreate!({ ...conversation, id: 200 });

    await expect(pending).rejects.toThrow('workspace changed');
  });

  it('rejects preparing a send when Chief is not configured', async () => {
    vi.mocked(api.setupStatus).mockResolvedValue({ ...ready, agentId: null });
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('How can I help?');

    await expect(prepareGuideSend(null)).rejects.toThrow('Chief is not configured');
  });

  it('emits setup-ready only from the real readiness state', async () => {
    const events: Array<{ type: string }> = [];
    const unsubscribe = subscribeGuideEvents(event => events.push(event));
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 1, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: false });

    await screen.findByRole('button', { name: 'Generate and copy command' });
    await waitFor(() => expect(events.some(event => event.type === 'setup-ready')).toBe(true));
    unsubscribe();
  });

  it('keeps the draft and reports a failed guided send', async () => {
    vi.mocked(api.sendMessage).mockRejectedValue(new Error('offline'));
    const events: Array<{ type: string }> = [];
    const unsubscribe = subscribeGuideEvents(event => events.push(event));
    publishGuideRuntime({ active: true, workspaceId: 1, stage: 3, substep: 0, capabilityReady: true });
    mount();
    openChiefPanel({ expanded: true, conversationId: 100, clientMessageId: 'message-1', prefill: PROMPT_ZH });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled());

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(events).toContainEqual({ type: 'send-failed' }));
    expect((document.querySelector('.aw-chief-input-shell textarea') as HTMLTextAreaElement).value).toBe(PROMPT_ZH);
    unsubscribe();
  });

  it('shows the client selector and completes setup for an unconfigured executor', async () => {
    vi.mocked(api.setupStatus).mockResolvedValue({ ...ready, executorConfigured: false, launchConfigured: false, ready: false });
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));

    expect(await screen.findByRole('combobox', { name: 'Executor type' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Operating system' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete setup' }));
    await waitFor(() => expect(api.completeSetup).toHaveBeenCalledWith('QODER_CLI'));
  });

  it('offers launch command generation when setup is configured but not ready', async () => {
    vi.mocked(api.setupStatus).mockResolvedValue({ ...ready, ready: false });
    vi.mocked(buildExecutorLaunchCommand).mockResolvedValue(launchCommand);
    mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));

    expect(screen.queryByRole('button', { name: 'Complete setup' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Get startup command' }));
    await waitFor(() => expect(buildExecutorLaunchCommand).toHaveBeenCalledWith(20, { os: 'posix' }));
    expect(await screen.findByText('cmd-x')).toBeInTheDocument();
  });
});

describe('Chief of Staff action plan timeline', () => {
  const plan = (id: string, turnId: number, status = 'COMPLETED'): api.ActionPlan => ({
    id, turnId, actionsJson: '[{"tool":"example","arguments":{"workspaceId":1}}]', payloadHash: `hash-${id}`,
    status, resultJson: null, expiresAt: '2099-01-01T00:00:00Z',
  });
  const turns = [
    { id: 200, direction: 'IN', content: 'First question', status: 'SUCCESS', gmtCreate: '' },
    { id: 201, direction: 'OUT', content: 'First answer', status: 'SUCCESS', gmtCreate: '' },
    { id: 202, direction: 'IN', content: 'Second question', status: 'SUCCESS', gmtCreate: '' },
    { id: 203, direction: 'OUT', content: 'Second answer', status: 'SUCCESS', gmtCreate: '' },
  ];
  async function open(data: Partial<api.Conversation>, plans: api.ActionPlan[]) {
    localStorage.setItem('chief-of-staff:7:1', JSON.stringify({ conversationId: 100 }));
    vi.mocked(api.getConversation).mockResolvedValue({ ...conversation, turns, ...data } as api.Conversation);
    vi.mocked(api.getPlans).mockResolvedValue(plans);
    const user = userEvent.setup(); mount();
    await user.click(screen.getByRole('button', { name: 'Open Chief of Staff' }));
    await screen.findByText('First answer');
    return user;
  }
  const card = (id: string) => document.querySelector(`[data-plan-id="${id}"]`) as HTMLElement;

  it('renders each action plan under the reply of its inbound turn', async () => {
    await open({}, [plan('20', 202), plan('10', 200)]);
    const firstQuestion = screen.getByText('First question').closest('section')!;
    const secondQuestion = screen.getByText('Second question').closest('section')!;
    expect(firstQuestion.textContent).not.toContain('Action plan');
    expect(card('10').closest('section')).toBe(screen.getByText('First answer').closest('section'));
    expect(card('20').closest('section')).toBe(screen.getByText('Second answer').closest('section'));
    expect(card('10').compareDocumentPosition(secondQuestion) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(secondQuestion.compareDocumentPosition(card('20')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps plans of the same turn in ascending id order', async () => {
    await open({}, [plan('30', 200), plan('9', 200)]);
    expect([...document.querySelectorAll('[data-plan-id]')].map(node => node.getAttribute('data-plan-id'))).toEqual(['9', '30']);
  });

  it('anchors a plan that points at an outbound turn directly after it', async () => {
    await open({}, [plan('15', 203)]);
    expect(card('15').closest('section')).toBe(screen.getByText('Second answer').closest('section'));
  });

  it('falls back to the trailing group when no loaded turn owns the plan', async () => {
    await open({}, [plan('7', 999)]);
    const orphans = screen.getByTestId('chief-orphan-plans');
    expect(orphans.querySelector('[data-plan-id="7"]')).not.toBeNull();
    expect(orphans.textContent).toContain('Action plan');
    expect(screen.getByText('Second answer').compareDocumentPosition(orphans) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('jumps from the pending notice to the earliest pending plan and hides after confirmation', async () => {
    const latest = plan('9', 200, 'PENDING');
    const earliest = plan('5', 202, 'PENDING');
    const user = await open({}, [latest, earliest]);
    const notice = (await screen.findByText('2 plans awaiting confirmation')).closest('.aw-chief-pending-notice') as HTMLElement;
    expect(notice).toHaveAttribute('role', 'status');
    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    scrollSpy.mockClear();
    await user.click(within(notice).getByRole('button', { name: 'View' }));
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(card('5').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toHaveAttribute('aria-label', 'Collapse action plan details');
    const completed = { ...earliest, status: 'COMPLETED', resultJson: '[]' };
    vi.mocked(api.resolvePlan).mockResolvedValue(completed);
    vi.mocked(api.getPlans).mockResolvedValue([{ ...latest, status: 'COMPLETED' }, completed]);
    await user.click(within(card('5')).getByRole('button', { name: 'Confirm execution' }));
    await waitFor(() => expect(screen.queryByText(/plans? awaiting confirmation/)).not.toBeInTheDocument());
  });

  it('hides the pending notice in history mode', async () => {
    const user = await open({}, [plan('5', 200, 'PENDING')]);
    await screen.findByText('1 plans awaiting confirmation');
    await user.click(screen.getByRole('button', { name: 'Conversation history' }));
    expect(screen.queryByText(/plans? awaiting confirmation/)).not.toBeInTheDocument();
  });

  it('hides the pending notice for an archived conversation', async () => {
    await open({ archivedAt: '2026-01-01T00:00:00Z' }, [plan('5', 200, 'PENDING')]);
    expect(screen.queryByText(/plans? awaiting confirmation/)).not.toBeInTheDocument();
  });
});
