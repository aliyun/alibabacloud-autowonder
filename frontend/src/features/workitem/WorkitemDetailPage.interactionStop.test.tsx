import { cleanup, fireEvent, render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Modal } from 'antd';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WorkitemDetailPage } from './WorkitemDetailPage';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import type { TimelineItem } from '@/shared/types/workitem';

const mockWorkitem = {
  id: '1', workType: 'REQ', title: 'Per-comment execution stop', contentMd: '# Background',
  templateId: null, statusNodeId: null, statusName: 'In Development', sdlcId: '10',
  sdlcName: 'Standard Workflow', assigneeType: 'AGENT', assigneeRef: '100',
  assigneeName: 'Coder-01', priority: 1, version: 3,
  gmtCreate: '2026-10-29T06:00:00Z', gmtModified: '2026-10-29T06:00:00Z',
};

function ok<T>(data: T) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

const timelineItem: TimelineItem = {
  id: 1,
  type: 'comment',
  authorId: 7,
  authorName: 'Taofei',
  authorType: 'HUMAN',
  isAgent: false,
  content: 'Please check API compatibility',
  gmtCreate: '2026-10-29T06:00:00Z',
  interactions: [{
    guidanceId: 9,
    dispatchId: 91,
    executionStatus: 'RUNNING',
    targetAgentId: 40013,
    targetAgentName: 'AW Full-stack Development',
    status: 'DELIVERED',
    controlEligible: true,
    cancelRequested: false,
    stopPending: false,
    control: { end: { allowed: true }, forceEnd: { allowed: false } },
  }],
};

function pageHandlers(items: TimelineItem[]) {
  return [
    http.get('/api/workitems/1/dispatch-requests', () => ok([])),
    http.get('/api/workitems/1', () => ok(mockWorkitem)),
    http.get('/api/workitems/1/unified-timeline/window', () => ok(items)),
    http.get('/api/workitems/1/participants', () => ok([])),
    http.get('/api/workitems/1/mention-candidates', () => ok([])),
    http.get('/api/workitems/1/delivery-progress', () => ok({ steps: [] })),
    http.get('/api/workitems/1/clarification', () => ok(null)),
    http.get('/api/workitems/1/artifacts', () => ok([])),
    http.get('/api/workitems/1/requirement-documents', () => ok([])),
    http.get('/api/workitems/1/recovery', () => ok({ closed: false, executions: [] })),
    http.get('/api/dispatches/:dispatchId/runtime-trace/events/window', () => ok({ changed: true, lastSeq: 1, events: [] })),
  ];
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workitems/1']}>
        <Routes>
          <Route path="/workitems/:id" element={<WorkitemDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemDetailPage comment interaction stop wiring', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  afterEach(async () => {
    Modal.destroyAll();
    cleanup();
    await i18n.changeLanguage('zh-CN');
  });

  it('ends only the dispatch bound to the clicked comment interaction', async () => {
    const posts: unknown[] = [];
    server.use(...pageHandlers([timelineItem]),
      http.post('/api/workitems/1/recovery', async ({ request }) => {
        posts.push(await request.json());
        return ok({ closed: false, executions: [] });
      }));

    renderPage();

    const timeline = await screen.findByTestId('workitem-timeline-section');
    await userEvent.click(within(timeline).getByRole('button', { name: 'End this execution' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText('End execution #91?').length).toBeGreaterThan(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'End this execution' }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ action: 'cancel', dispatchId: 91, force: false });
    await act(async () => {});
  });

  it('hides the interaction control from read-only members', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(...pageHandlers([timelineItem]));

    renderPage();

    expect(await screen.findByText('Please check API compatibility')).toBeInTheDocument();
    const timeline = screen.getByTestId('workitem-timeline-section');
    expect(within(timeline).queryByRole('button', { name: 'End this execution' })).not.toBeInTheDocument();
  });

  it('shows the interaction control to ADMIN members', async () => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'ADMIN');
    server.use(...pageHandlers([timelineItem]));

    renderPage();

    const timeline = await screen.findByTestId('workitem-timeline-section');
    expect(within(timeline).getByRole('button', { name: 'End this execution' })).toBeInTheDocument();
  });

  it('refetches the timeline and reports the card-local failure when the stop request fails', async () => {
    // Non-active card: keep the 2s fast polling from interfering with the "is the timeline refetched after failure" count assertion.
    const failedItem: TimelineItem = {
      ...timelineItem,
      interactions: [{ ...timelineItem.interactions![0], status: 'FAILED' }],
    };
    let timelineCalls = 0;
    server.use(...pageHandlers([failedItem]));
    server.use(
      http.get('/api/workitems/1/unified-timeline/window', () => {
        timelineCalls += 1;
        return ok([failedItem]);
      }),
      http.post('/api/workitems/1/recovery', () => HttpResponse.json(
        { success: false, code: '500', message: 'The execution state changed', traceId: null, data: null },
        { status: 500 },
      )),
    );

    renderPage();

    const timeline = await screen.findByTestId('workitem-timeline-section');
    await waitFor(() => expect(timelineCalls).toBe(1));
    await userEvent.click(within(timeline).getByRole('button', { name: 'End this execution' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'End this execution' }));

    await waitFor(() => expect(within(timeline).getByRole('alert'))
      .toHaveTextContent('The end request failed. The current state is unconfirmed; refresh and try again.'));
    await waitFor(() => expect(timelineCalls).toBe(2));
  });

  it('keeps pending state per dispatch when two cards stop concurrently', async () => {
    const twoCards: TimelineItem = {
      ...timelineItem,
      interactions: [
        { ...timelineItem.interactions![0], guidanceId: 9, dispatchId: 91 },
        { ...timelineItem.interactions![0], guidanceId: 10, dispatchId: 92, targetAgentName: 'AW Code Reviewer' },
      ],
    };
    const posts: Array<{ dispatchId: number }> = [];
    const resolvers = new Map<number, () => void>();
    server.use(...pageHandlers([twoCards]),
      http.post('/api/workitems/1/recovery', async ({ request }) => {
        const body = await request.json() as { dispatchId: number };
        posts.push(body);
        await new Promise<void>((resolve) => { resolvers.set(body.dispatchId, resolve); });
        return ok({ closed: false, executions: [] });
      }));

    renderPage();

    const timeline = await screen.findByTestId('workitem-timeline-section');
    const stopButtons = () => within(timeline).getAllByRole('button', { name: 'End this execution' });
    expect(stopButtons()).toHaveLength(2);

    await userEvent.click(stopButtons()[0]);
    let dialogs = await screen.findAllByRole('dialog');
    await userEvent.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: 'End this execution' }));
    await waitFor(() => expect(posts).toHaveLength(1));

    // The first confirm dialog stays open and loading until its request completes; dispatch a click directly to open the second card's confirm dialog.
    fireEvent.click(stopButtons()[1]);
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(2));
    dialogs = screen.getAllByRole('dialog');
    await userEvent.click(within(dialogs[dialogs.length - 1]).getByRole('button', { name: 'End this execution' }));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((post) => post.dispatchId)).toEqual([91, 92]);
    await waitFor(() => expect(stopButtons()[0].className).toContain('ant-btn-loading'));
    expect(stopButtons()[1].className).toContain('ant-btn-loading');

    const releaseFirst = resolvers.get(91)!;
    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(stopButtons()[0].className).not.toContain('ant-btn-loading'));
    expect(stopButtons()[1].className).toContain('ant-btn-loading');

    const releaseSecond = resolvers.get(92)!;
    await act(async () => { releaseSecond(); });
    await waitFor(() => expect(stopButtons()[1].className).not.toContain('ant-btn-loading'));
  });
});
