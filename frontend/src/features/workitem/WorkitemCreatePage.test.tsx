import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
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
          <Route path="/workitems/:id" element={<div>Work item detail</div>} />
          <Route path="/workitems" element={<div>Work item list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemCreatePage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    vi.restoreAllMocks();
  });

  it('returns to the workitem list from the title without submitting', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Back to work items' }));
    expect(screen.getByText('Work item list')).toBeInTheDocument();
  });

  it('does not render deprecated SDLC field nor the scheduled delivery module', () => {
    renderPage();

    expect(screen.queryByLabelText(/SDLC flow/)).not.toBeInTheDocument();
    expect(screen.queryByText('Scheduled delivery (optional)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Delivery squad')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Delivery digital worker')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Scheduled execution time')).not.toBeInTheDocument();

    expect(screen.getByLabelText('Type')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toBeInTheDocument();
    expect(screen.getByLabelText('Priority')).toBeInTheDocument();
  });

  it('creates a workitem without auto assignment payload', async () => {
    let requestedBody: Record<string, unknown> | null = null;
    server.use(
      http.post('/api/workitems', async ({ request }) => {
        requestedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 88,
            workType: 'REQ',
            title: requestedBody.title,
            contentMd: requestedBody.contentMd,
            priority: requestedBody.priority,
            assigneeType: 'HUMAN',
            assigneeRef: 10000,
            assigneeName: 'Human',
            assigneeDisplayName: 'Human(10000)',
            version: 0,
            gmtCreate: '2026-07-19T10:00:00Z',
            gmtModified: '2026-07-19T10:00:00Z',
          },
        });
      }),
    );

    renderPage();

    await userEvent.type(screen.getByLabelText('Title'), 'Remove invalid fields');
    await userEvent.type(screen.getByLabelText('Description'), 'Create the work item only');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));

    await waitFor(() => {
      expect(requestedBody).toEqual({
        workType: 'REQ',
        title: 'Remove invalid fields',
        contentMd: 'Create the work item only',
        priority: 2,
      });
    });
    expect(await screen.findByText('Work item detail')).toBeInTheDocument();
  });

  it('does not create from the direct route for a read-only member', async () => {
    let createCalls = 0;
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.post('/api/workitems', () => {
        createCalls += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: {} });
      }),
    );
    renderPage();

    await userEvent.type(screen.getByLabelText('Title'), 'Read-only work item');
    await userEvent.type(screen.getByLabelText('Description'), 'Cannot submit');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. Create a work item requires Read and write access.');
    expect(createCalls).toBe(0);
    expect(screen.getByText('New work item')).toBeInTheDocument();
  });

  it('never queries squads nor sends assignment fields when squads exist', async () => {
    let squadCalls = 0;
    let memberCalls = 0;
    let requestedBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/squads', () => {
        squadCalls += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { list: [{ id: 1, name: 'AW delivery group', description: '', memberCount: 1, gmtCreate: '' }], total: 1, pageNum: 1, pageSize: 100 },
        });
      }),
      http.get('/api/squads/:squadId/members', () => {
        memberCalls += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [{ agentId: 77, agentName: 'Agent-77', roleCode: 'AW_FS_DEV' }],
        });
      }),
      http.post('/api/workitems', async ({ request }) => {
        requestedBody = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 99, workType: 'REQ', title: 'Regular work item', contentMd: 'No scheduled configuration', priority: 2,
            assigneeType: 'HUMAN', assigneeRef: 10000, version: 0,
            gmtCreate: '2026-09-08T10:00:00Z', gmtModified: '2026-09-08T10:00:00Z',
          },
        });
      }),
    );

    renderPage();

    await userEvent.type(screen.getByLabelText('Title'), 'Regular work item');
    await userEvent.type(screen.getByLabelText('Description'), 'No scheduled configuration');
    expect(screen.queryByText('AW delivery group')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Leave empty to run immediately')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Create/ }));

    await waitFor(() => {
      expect(requestedBody).toEqual({
        workType: 'REQ',
        title: 'Regular work item',
        contentMd: 'No scheduled configuration',
        priority: 2,
      });
    });
    expect(await screen.findByText('Work item detail')).toBeInTheDocument();
    expect(squadCalls).toBe(0);
    expect(memberCalls).toBe(0);
  });

  it('stays on the form and shows no success toast when create fails', async () => {
    let createCalls = 0;
    const success = vi.spyOn(message, 'success').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.success>,
    );
    server.use(
      http.post('/api/workitems', () => {
        createCalls += 1;
        return HttpResponse.json({ success: false, code: '500', message: 'Creation failed', traceId: null, data: null });
      }),
    );

    renderPage();

    await userEvent.type(screen.getByLabelText('Title'), 'Failing work item');
    await userEvent.type(screen.getByLabelText('Description'), 'Submission fails');
    await userEvent.click(screen.getByRole('button', { name: /Create/ }));

    await waitFor(() => expect(createCalls).toBe(1));
    // The mutateAsync rejection propagates through microtasks to handleSubmit's catch; flush explicitly before asserting
    await act(async () => {
      await Promise.resolve();
    });

    expect(success).not.toHaveBeenCalled();
    expect(screen.getByText('New work item')).toBeInTheDocument();
    expect(screen.queryByText('Work item detail')).not.toBeInTheDocument();
  });

  it('returns to the workitem list when cancel is clicked', async () => {
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /Cancel/ }));

    expect(await screen.findByText('Work item list')).toBeInTheDocument();
  });
});
