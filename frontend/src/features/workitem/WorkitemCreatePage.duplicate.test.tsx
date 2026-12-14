import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { WorkitemCreatePage } from './WorkitemCreatePage';
import { useAuthStore } from '@/shared/auth/store';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workitems/new']}>
        <Routes>
          <Route path="/workitems/new" element={<WorkitemCreatePage />} />
          <Route path="/workitems/:id" element={<div>Work item details</div>} />
          <Route path="/workitems" element={<div>Work item list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemCreatePage duplicate checks', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });

  it('reminds about an identical title after the input loses focus', async () => {
    server.use(
      http.post('/api/workitems/duplicate-checks', () => HttpResponse.json({
        success: true,
        code: '0',
        message: '',
        traceId: 'trace-dup',
        data: {
          checkId: null,
          title: 'Same-title work item',
          exactMatches: [{
            id: 77,
            title: 'Same-title work item',
            statusName: 'New',
            statusCategory: 'NEW',
            url: 'https://aw.example.com/workitems/77',
            matchType: 'EXACT_TITLE',
          }],
          exactTotal: 1,
          exactTruncated: false,
          intentEnabled: false,
          intentStatus: null,
          intentMatches: [],
          intentPartial: false,
        },
      })),
    );
    renderPage();

    await userEvent.type(screen.getByLabelText('Title'), 'Same-title work item');
    await userEvent.tab();

    await waitFor(() => expect(screen.getByText('Possible duplicate work items')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: 'Open in a new tab' });
    expect(link).toHaveAttribute('target', '_blank');
    // The reminder does not change the form content.
    expect(screen.getByLabelText('Title')).toHaveValue('Same-title work item');
  });

  it('keeps creating without waiting when nothing is duplicated', async () => {
    let posted = false;
    server.use(
      http.post('/api/workitems', async () => {
        posted = true;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { id: 88, workType: 'REQ', title: 'Standalone work item', contentMd: 'body', priority: 2 },
        });
      }),
    );
    renderPage();

    await userEvent.type(screen.getByLabelText('Title'), 'Standalone work item');
    await userEvent.type(screen.getByLabelText('Description'), 'body');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));

    await waitFor(() => expect(posted).toBe(true));
    expect(screen.queryByText('Possible duplicate work items')).not.toBeInTheDocument();
  });
});
