import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';

const { renderCounts } = vi.hoisted(() => ({ renderCounts: { header: 0, timeline: 0 } }));

vi.mock('./components/WorkitemHeader', () => ({
  WorkitemHeader: () => {
    renderCounts.header += 1;
    return <div data-testid="probe-workitem-header" />;
  },
}));

// The page now hands the comment composer to UnifiedTimeline as a `composer` slot, so the probe
// must render that slot (like the real component) for the composer to be reachable.
vi.mock('./components/UnifiedTimeline', () => ({
  UnifiedTimeline: ({ composer }: { composer?: import('react').ReactNode }) => {
    renderCounts.timeline += 1;
    return <div data-testid="probe-unified-timeline">{composer}</div>;
  },
}));

import { WorkitemDetailPage } from './WorkitemDetailPage';

const mockWorkitem = {
  id: '1', workType: 'REQ', title: 'Cross-border payment refactor', contentMd: '# Background\nRefactor payment',
  templateId: '1', statusNodeId: '1', statusName: 'In Development', statusCategory: 'IN_PROGRESS', sdlcId: '10',
  sdlcName: 'Standard workflow', assigneeType: 'AGENT', assigneeRef: '100',
  assigneeName: 'Coder-01', priority: 1, version: 3,
  gmtCreate: '2026-07-01T10:00:00Z', gmtModified: '2026-07-09T12:00:00Z',
};

const mockParticipants = [
  { userId: '100', name: 'Coder-01', role: 'DEV', roleName: 'Development', isAgent: true, online: true },
  { userId: '200', name: 'Zhang San', role: 'REVIEWER', roleName: 'Review', isAgent: false, online: false },
];

function setupHandlers() {
  return [
    http.get('/api/workitems/1', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: mockWorkitem,
    })),
    http.get('/api/workitems/1/dispatch-requests', () => HttpResponse.json({ success: true, code: '0', data: [] })),
    http.get('/api/workitems/1/unified-timeline/window', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: [{ id: '1', type: 'comment', authorId: '100', authorName: 'Coder-01', authorType: 'AGENT', isAgent: true, content: 'Completed', gmtCreate: '2026-07-09T11:00:00Z' }],
    })),
    http.get('/api/workitems/1/participants', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: mockParticipants,
    })),
    http.get('/api/workitems/1/mention-candidates', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: mockParticipants,
    })),
    http.get('/api/workitems/1/delivery-progress', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { steps: [{ stepId: '1', name: 'Requirement analysis', status: 'done', executorName: null, subSteps: null }] },
    })),
    http.get('/api/workitems/1/clarification', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: null,
    })),
    http.get('/api/workitems/1/artifacts', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: [],
    })),
    http.get('/api/workitems/1/requirement-documents', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: [],
    })),
    http.get('/api/status-templates/1', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { id: 1, workType: 'REQ', name: 'Requirement Default Flow', isDefault: true, gmtCreate: '2026-07-01T10:00:00Z', gmtModified: '2026-07-01T10:00:00Z', nodes: [], transitions: [] },
    })),
    http.get('/api/workitems/:id/recovery', () => HttpResponse.json({
      success: true, code: '0', data: { closed: false, executions: [] },
    })),
  ];
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workitems/1']}>
        <Routes>
          <Route path="/workitems/:id" element={<WorkitemDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemDetailPage composer input isolation', () => {
  beforeEach(() => {
    renderCounts.header = 0;
    renderCounts.timeline = 0;
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    server.use(...setupHandlers());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('typing a mention query only re-renders the composer, not the page or timeline', async () => {
    renderPage();

    expect(await screen.findByTestId('probe-unified-timeline')).toBeInTheDocument();
    const composer = await screen.findByPlaceholderText('Write a comment; type @ to choose a member…');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    const headerRenders = renderCounts.header;
    const timelineRenders = renderCounts.timeline;
    expect(headerRenders).toBeGreaterThan(0);
    expect(timelineRenders).toBeGreaterThan(0);

    const user = userEvent.setup();
    await user.type(composer, '@Coder');

    // The matched fragment is wrapped in a <span>, splitting the accessible name; locate by title (the full name).
    expect(await waitFor(() => {
      const item = screen.getAllByRole('menuitem').find((el) => /Coder-01/.test(el.getAttribute('title') ?? ''));
      if (!item) throw new Error('mention item not found: Coder-01');
      return item;
    })).toBeInTheDocument();
    await waitFor(() => expect(renderCounts.timeline).toBe(timelineRenders));
    expect(renderCounts.header).toBe(headerRenders);
  });
});
