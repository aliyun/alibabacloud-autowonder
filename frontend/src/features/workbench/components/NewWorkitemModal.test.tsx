import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { NewWorkitemModal } from './NewWorkitemModal';

const { createMock, assignMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  assignMock: vi.fn(),
}));

vi.mock('@/features/workitem/hooks', () => ({
  useCreateWorkitem: () => ({ mutateAsync: createMock, isPending: false }),
  useAssignWorkitem: () => ({ mutateAsync: assignMock, isPending: false }),
}));

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', data, traceId: null });
}

function renderModal(onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/workbench']}>
        <Routes>
          <Route path="/workbench" element={<NewWorkitemModal open onClose={onClose} />} />
          <Route path="/workitems/:id" element={<div>Work item detail page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onClose, unmount: view.unmount };
}

const deliveryHandlers = [
  http.get('/api/squads', () => ok({
    list: [{ id: 1, name: 'AW delivery group', description: '', memberCount: 1, gmtCreate: '' }],
    total: 1, pageNum: 1, pageSize: 100,
  })),
  http.get('/api/squads/:squadId/members', () => ok([
    { agentId: 77, agentName: 'Agent-77', roleCode: 'AW_FS_DEV' },
    { agentId: 88, agentName: 'Agent-88', roleCode: null },
  ])),
];

async function pickSquadAndAgent() {
  await userEvent.click(screen.getByLabelText(/Delivery squad/));
  await userEvent.click(await screen.findByText('AW delivery group'));
  await userEvent.click(await screen.findByLabelText(/Delivery digital worker/));
  await userEvent.click(await screen.findByText('Agent-77 (AW_FS_DEV)'));
}

async function fillRequiredFields() {
  await userEvent.type(screen.getByLabelText('Title'), 'Workbench new work item');
  await userEvent.type(screen.getByLabelText('Description'), 'Body content');
}

/** Type a future time into the date picker and confirm with Enter/blur (rc-picker's text input path). */
async function pickFutureTime(value: string) {
  const input = document.querySelector('.ant-picker-input input') as HTMLInputElement;
  fireEvent.mouseDown(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
  fireEvent.blur(input);
  await waitFor(() => expect(input).not.toHaveValue(''));
}

beforeEach(() => {
  useAuthStore.getState().clear();
  useAuthStore.getState().setUser({ id: 7, username: 'me', nickname: 'Me', email: 'me@example.com' });
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'W', description: '' }, 'READ_WRITE');
  createMock.mockReset();
  assignMock.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  server.use(...deliveryHandlers);
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().clear();
});

describe('NewWorkitemModal', () => {
  it('keeps the native file input hidden inside the antd form', () => {
    renderModal();

    expect(screen.getByTestId('workitem-create-file-input')).toHaveStyle({ display: 'none' });
    expect(screen.getAllByRole('button', { name: /Add files or images/ })).toHaveLength(1);
    expect(document.querySelector('.ant-form input[type="file"]')).toHaveStyle({ display: 'none' });
  });

  it('creates without assignment params when no digital worker is selected', async () => {
    createMock.mockResolvedValue({ id: 100 });
    const { onClose } = renderModal();

    expect(screen.getByText('New work item')).toBeInTheDocument();
    await fillRequiredFields();
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith(expect.objectContaining({
        workType: 'REQ',
        priority: 2,
        title: 'Workbench new work item',
        contentMd: 'Body content',
      }));
    });
    const payload = createMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.assigneeType).toBeUndefined();
    expect(payload.assigneeRef).toBeUndefined();
    expect(payload.scheduledStartAt).toBeUndefined();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findByText('Work item detail page')).toBeInTheDocument();
  });

  it('creates and starts immediately with the selected digital worker and squad', async () => {
    createMock.mockResolvedValue({ id: 101 });
    renderModal();

    await fillRequiredFields();
    await pickSquadAndAgent();
    expect(await screen.findByText('Start now')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith(expect.objectContaining({
        assigneeType: 'AGENT',
        assigneeRef: 77,
        squadId: 1,
      }));
    });
    const payload = createMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.scheduledStartAt).toBeUndefined();
  });

  it('blocks a scheduled start without a future time', async () => {
    renderModal();
    await fillRequiredFields();
    await pickSquadAndAgent();

    await userEvent.click(screen.getByText('Schedule'));
    await userEvent.click(await screen.findByRole('button', { name: 'Create and schedule' }));

    await waitFor(() => {
      expect(screen.getByText('Choose a future start time')).toBeInTheDocument();
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('keeps the form open when creation fails so the user can retry', async () => {
    createMock.mockRejectedValue(new Error('boom'));
    renderModal();

    await fillRequiredFields();
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(createMock).toHaveBeenCalled());
    expect(screen.getByLabelText('Title')).toHaveValue('Workbench new work item');
    expect(screen.queryByText('Work item detail page')).not.toBeInTheDocument();
  });

  /** QA-F2: a successful submission in scheduled mode must carry a future time and submit it together with the assignment parameters. */
  it('creates and schedules with a future time in the request payload', async () => {
    createMock.mockResolvedValue({ id: 102 });
    renderModal();

    await fillRequiredFields();
    await pickSquadAndAgent();
    await userEvent.click(screen.getByText('Schedule'));
    await pickFutureTime('2030-01-01 10:00:00');
    await userEvent.click(screen.getByRole('button', { name: 'Create and schedule' }));

    await waitFor(() => {
      const payload = createMock.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload).toMatchObject({ assigneeType: 'AGENT', assigneeRef: 77, squadId: 1 });
      expect(payload.scheduledStartAt).toEqual(expect.any(String));
      // Timezone-independent: the submitted start time must parse and be later than now.
      const scheduledAt = Date.parse(String(payload.scheduledStartAt));
      expect(Number.isNaN(scheduledAt)).toBe(false);
      expect(scheduledAt).toBeGreaterThan(Date.now());
    });
  });

  function clipboardWith(files: File[]) {
    return { files, items: [], getData: () => '' };
  }

  it('uploads pasted attachments before starting the selected digital worker', async () => {
    let uploadCalls = 0;
    createMock.mockResolvedValue({ id: 101 });
    assignMock.mockResolvedValue({ id: 101 });
    server.use(http.post('/api/workitems/101/requirement-documents', () => {
      uploadCalls += 1;
      return ok([]);
    }));
    renderModal();

    await fillRequiredFields();
    await pickSquadAndAgent();
    fireEvent.paste(screen.getByLabelText('Description'), {
      clipboardData: clipboardWith([new File([new Uint8Array(8)], 'image.png', { type: 'image/png' })]),
    });
    expect(await screen.findByText(/^粘贴-.*\.png$/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }));

    await waitFor(() => expect(assignMock).toHaveBeenCalled());
    expect(uploadCalls).toBe(1);
    const payload = createMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.assigneeType).toBeUndefined();
    expect(payload.assigneeRef).toBeUndefined();
    expect(assignMock).toHaveBeenCalledWith(expect.objectContaining({
      id: 101,
      assigneeType: 'AGENT',
      assigneeRef: 77,
      squadId: 1,
    }));
    expect(await screen.findByText('Work item detail page')).toBeInTheDocument();
  });

  it('keeps the creator assignment but still uploads attachments without a digital worker', async () => {
    let uploadCalls = 0;
    createMock.mockResolvedValue({ id: 104 });
    server.use(http.post('/api/workitems/104/requirement-documents', () => {
      uploadCalls += 1;
      return ok([]);
    }));
    renderModal();

    await fillRequiredFields();
    fireEvent.paste(screen.getByLabelText('Description'), {
      clipboardData: clipboardWith([new File(['notes'], 'shot.txt', { type: 'text/plain' })]),
    });
    expect(await screen.findByText('shot.txt')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(uploadCalls).toBe(1));
    const payload = createMock.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.assigneeType).toBeUndefined();
    expect(assignMock).not.toHaveBeenCalled();
    expect(await screen.findByText('Work item detail page')).toBeInTheDocument();
  });

  it('skips assignment and opens the work item when the attachment upload fails', async () => {
    createMock.mockResolvedValue({ id: 102 });
    server.use(http.post('/api/workitems/102/requirement-documents', () => HttpResponse.json(
      { success: false, code: '50000', message: 'storage down', traceId: null },
      { status: 500 },
    )));
    renderModal();

    await fillRequiredFields();
    await pickSquadAndAgent();
    fireEvent.paste(screen.getByLabelText('Description'), {
      clipboardData: clipboardWith([new File([new Uint8Array(8)], 'image.png', { type: 'image/png' })]),
    });
    await screen.findByText(/^粘贴-.*\.png$/);
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }));

    expect(await screen.findByText('Attachments could not be uploaded. The work item was created; retry from its detail page.')).toBeInTheDocument();
    expect(assignMock).not.toHaveBeenCalled();
    expect(await screen.findByText('Work item detail page')).toBeInTheDocument();
  });

  it('opens the created work item when assigning the worker fails after upload', async () => {
    createMock.mockResolvedValue({ id: 103 });
    assignMock.mockRejectedValue(new Error('executor offline'));
    server.use(http.post('/api/workitems/103/requirement-documents', () => ok([])));
    renderModal();

    await fillRequiredFields();
    await pickSquadAndAgent();
    fireEvent.paste(screen.getByLabelText('Description'), {
      clipboardData: clipboardWith([new File([new Uint8Array(8)], 'image.png', { type: 'image/png' })]),
    });
    await screen.findByText(/^粘贴-.*\.png$/);
    await userEvent.click(screen.getByRole('button', { name: 'Create and start' }));

    expect(await screen.findByText('The work item was created, but assigning the digital worker failed. Retry from its detail page.')).toBeInTheDocument();
    expect(assignMock).toHaveBeenCalledWith(expect.objectContaining({ id: 103, assigneeRef: 77 }));
    expect(await screen.findByText('Work item detail page')).toBeInTheDocument();
  });
});
