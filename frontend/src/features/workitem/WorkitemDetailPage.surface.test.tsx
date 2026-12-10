import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WorkitemDetailPage } from './WorkitemDetailPage';
import { useAuthStore } from '@/shared/auth/store';
import { BRANDING_QUERY_KEY } from '@/features/platform/brandingApi';
import { i18n } from '@/shared/i18n';
import { copyTextToClipboard } from '@/shared/lib/clipboard';

/** Why this is a separate file instead of being added to WorkitemDetailPage.test.tsx:
 *  that file's 57 cases share one set of msw handlers and polling, so the same commit
 *  randomly fails 2~21 of them (same on master); putting the single "right panel white
 *  background" guard in there would make it randomly ineffective.
 *  Here we keep only static-request cases that never enter clarify mode, so it is deterministic. */

// Mock the library function instead of stubbing navigator.clipboard — the fallback branch is already covered by shared/lib/clipboard.test.ts.
vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn().mockResolvedValue(true),
}));

const copyMock = vi.mocked(copyTextToClipboard);

const mockWorkitem = {
  id: '1', workType: 'REQ', title: 'Cross-border payment refactoring', contentMd: '# Background',
  templateId: null, statusNodeId: null, statusName: 'In Development', sdlcId: '10',
  sdlcName: 'Standard process', assigneeType: 'AGENT', assigneeRef: '100',
  assigneeName: 'Coder-01', priority: 1, version: 3,
  gmtCreate: '2026-07-01T10:00:00Z', gmtModified: '2026-07-09T12:00:00Z',
};

function ok<T>(data: T) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

/** Covers only the requests fired on the detail page's first screen; returning empty collections keeps the polling condition false, avoiding timing jitter from a second round of requests. */
function surfaceHandlers() {
  return [
    http.get('/api/workitems/1/dispatch-requests', () => ok([])),
    http.get('/api/workitems/1', () => ok(mockWorkitem)),
    http.get('/api/workitems/1/unified-timeline/window', () => ok([])),
    http.get('/api/workitems/1/participants', () => ok([])),
    http.get('/api/workitems/1/mention-candidates', () => ok([])),
    http.get('/api/workitems/1/delivery-progress', () => ok({ steps: [] })),
    http.get('/api/workitems/1/clarification', () => ok(null)),
    http.get('/api/workitems/1/artifacts', () => ok([])),
    http.get('/api/workitems/1/requirement-documents', () => ok([])),
    // The detail page's first screen renders RecoveryControls, which fetches /recovery; without it msw's error strategy
    // throws an unhandled request rejection, which vitest records as an unhandled error and warns may cause false positives.
    http.get('/api/workitems/1/recovery', () => ok({ closed: false, executions: [] })),
  ];
}

/** Branding for a private deployment: the share link must land on this domain, not the intranet default in the code. */
function privateDeploymentBrandingHandler() {
  return http.get('/api/platform/branding/public', () => ok({
    platformName: 'AutoWonder',
    logoUrl: '/logo.png',
    themeKey: 'aliyun-orange',
    primaryColor: '#f97316',
    domain: 'https://wonder.example.com',
    mcpBaseUrl: 'https://wonder.example.com/api/mcp',
    recommendedRuntimeVersion: '0.2.152',
    deploymentVersion: 'x.x.x',
    communityEdition: false,
    canManage: false,
  }));
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workitems/1']}>
        <Routes>
          <Route path="/workitems/:id" element={<WorkitemDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

describe('WorkitemDetailPage right panel surface', () => {
  beforeEach(() => {
    copyMock.mockClear();
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  });

  it('keeps the themed right panel independently scrollable', async () => {
    server.use(...surfaceHandlers());
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Cross-border payment refactoring' })).toBeInTheDocument();

    // The detail container uses shared appearance tokens and switches with the light/dark theme.
    const panel = screen.getByTestId('workitem-right-panel');
    expect(panel).toHaveStyle({ overflowY: 'auto' });
    expect(panel).toHaveStyle({ flexShrink: 0 });
  });

  it('copies the deployment link of the workitem from the top-right share entry', async () => {
    server.use(...surfaceHandlers(), privateDeploymentBrandingHandler());
    const { queryClient } = renderPage();

    expect(await screen.findByRole('heading', { name: 'Cross-border payment refactoring' })).toBeInTheDocument();
    // Click only after the branding data lands in the cache: clicking earlier falls back to origin, making the assertion a timing gamble
    await waitFor(() => expect(queryClient.getQueryData(BRANDING_QUERY_KEY))
      .toMatchObject({ domain: 'https://wonder.example.com' }));

    fireEvent.click(screen.getByTestId('workitem-share-button'));

    expect(copyMock).toHaveBeenCalledWith('https://wonder.example.com/workitems/1 《Cross-border payment refactoring》');
    // Flush the ✓ feedback state update so act warnings don't leak into the next case
    await act(async () => {});
    expect(screen.getByTestId('workitem-share-button')).toHaveTextContent('Copied');
  });
});

afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

it('projects the backend external assignee marker from the held detail response without another query', async () => {
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  let calls = 0;
  const raw = 'JIRA user (ID: null)';
  const fixture = { ...mockWorkitem, assigneeType: 'EXTERNAL', assigneeName: raw, assigneeDisplayName: raw,
    assigneeNameFallback: { provider: 'JIRA', subjectId: null, displayName: null } };
  server.use(http.get('/api/workitems/1', () => { calls++; return ok(fixture); }), ...surfaceHandlers());
  renderPage();
  expect(await screen.findByText(raw)).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('JIRA user (ID: null)')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  expect(screen.getByText(raw)).toBeInTheDocument();
  expect(calls).toBe(1);
  expect(fixture.assigneeName).toBe(raw);
});
