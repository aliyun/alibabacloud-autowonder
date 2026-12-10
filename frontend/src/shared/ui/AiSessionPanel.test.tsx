import { act } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AiSessionPanel } from './AiSessionPanel';
import { useAuthStore } from '@/shared/auth/store';
import { message } from 'antd';

const realtimeMock = vi.hoisted(() => ({
  onEvent: null as ((event: { payload: unknown }) => void) | null,
}));

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: (_channel: string | null, options: { onEvent: (event: { payload: unknown }) => void; enabled?: boolean }) => {
    realtimeMock.onEvent = options.enabled === false ? null : options.onEvent;
  },
}));

function renderPanel(props = {}, accessLevel: 'READ_ONLY' | 'READ_WRITE' = 'READ_WRITE') {
  useAuthStore.setState({ accessLevel });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AiSessionPanel scene="CLARIFICATION" bizRefType="WORKITEM" bizRefId={1} {...props} />
    </QueryClientProvider>,
  );
}

describe('AiSessionPanel', () => {
  beforeEach(() => {
    server.use(
      http.post('/api/ai/sessions', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 100 }),
      ),
      http.get('/api/ai/sessions/100', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 100, scene: 'CLARIFICATION', bizRefType: 'WORKITEM', bizRefId: 1,
            status: 'RUNNING', resultJson: null, error: null, gmtCreate: '2026-01-01',
            messages: [{ id: 1, sessionId: 100, role: 'USER', content: 'hello', gmtCreate: '2026-01-01' }],
          },
        }),
      ),
    );
  });

  it('renders input area for starting conversation', () => {
    renderPanel();
    expect(screen.getByPlaceholderText(/Enter a message/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send/ })).toBeInTheDocument();
  });

  it('creates session then loads full state via GET /{id}', async () => {
    renderPanel();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Analyze the requirement');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText('hello')).toBeInTheDocument();
    });
  });

  it('keeps send visible but does not create a session for read-only members', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    let createRequests = 0;
    server.use(
      http.post('/api/ai/sessions', () => {
        createRequests += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 100 });
      }),
    );

    renderPanel({}, 'READ_ONLY');
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Analyze the requirement');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    expect(errorSpy).toHaveBeenCalledWith('Current access: Read-only access. Send an AI session message requires Read and write access.');
    expect(createRequests).toBe(0);
    errorSpy.mockRestore();
  });

  it('shows clarification bootstrap text while the first response is still running', async () => {
    server.use(
      http.get('/api/ai/sessions/100', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 100, scene: 'CLARIFICATION', bizRefType: 'WORKITEM', bizRefId: 1,
            status: 'RUNNING', resultJson: null, error: null, gmtCreate: '2026-01-01',
            messages: [],
          },
        }),
      ),
    );

    renderPanel();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Analyze the requirement');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    expect(await screen.findByText('Preparing context for your conversation...')).toBeInTheDocument();
  });

  it('shows renderer + confirm when session is WAIT_USER with resultJson', async () => {
    server.use(
      http.get('/api/ai/sessions/100', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 100, scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1,
            status: 'WAIT_USER',
            resultJson: JSON.stringify({ purpose: 'Orders', keyBusiness: [], upstreams: [], downstreams: [], summaryMd: '# x' }),
            error: null, gmtCreate: '', messages: [],
          },
        }),
      ),
    );
    renderPanel({ scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1 });
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Scan');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Orders')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Save results/ })).toBeInTheDocument();
  });

  it('does not render a raw structured result json as a long AI chat message', async () => {
    const resultJson = JSON.stringify({
      name: 'Internal SDLC workflow for development agents',
      description: 'Workflow description',
      steps: [
        { order: 1, name: 'Requirement sufficiency analysis', kind: 'analysis', instructionMd: 'Analyze whether the context is sufficient.' },
      ],
    });
    server.use(
      http.get('/api/ai/sessions/100', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 100, scene: 'SDLC_GEN', bizRefType: 'ORG', bizRefId: 0,
            status: 'WAIT_USER',
            resultJson,
            error: null, gmtCreate: '',
            messages: [
              { id: 1, sessionId: 100, role: 'AI', content: resultJson, gmtCreate: '2026-01-01' },
            ],
          },
        }),
      ),
    );

    renderPanel({ scene: 'SDLC_GEN', bizRefType: 'ORG', bizRefId: 0 });
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Generate');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    expect(await screen.findByText('Structured results are ready. Preview and confirm them in the results panel.')).toBeInTheDocument();
    expect(screen.queryByText(/\{\s*"name":\s*"Internal SDLC workflow for development agents"/)).not.toBeInTheDocument();
  });

  it('does not retry auto-start after create session fails', async () => {
    let createAttempts = 0;
    server.use(
      http.post('/api/ai/sessions', () => {
        createAttempts += 1;
        return HttpResponse.json(
          { success: false, code: '20010', message: 'Repository scan is in progress', traceId: null, data: null },
          { status: 409 },
        );
      }),
    );

    renderPanel({
      scene: 'REPO_SCAN',
      bizRefType: 'REPO',
      bizRefId: 10000,
      autoStartInput: 'Please scan the auto-wonder repository',
    });

    expect(await screen.findByText('Repository scan is in progress')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(createAttempts).toBe(1);
    expect(screen.queryByText('Creating an AI scan session...')).not.toBeInTheDocument();
  });

  it('renders stream tokens and appends the final AI message when realtime streaming completes', async () => {
    server.use(
      http.get('/api/ai/sessions/100', () =>
        HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 100, scene: 'CLARIFICATION', bizRefType: 'WORKITEM', bizRefId: 1,
            status: 'RUNNING', resultJson: null, error: null, gmtCreate: '2026-01-01', messages: [],
          },
        }),
      ),
    );

    renderPanel();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Analyze the requirement');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    await act(async () => {
      realtimeMock.onEvent?.({ payload: { type: 'delta', text: 'Analyzing' } });
    });
    expect(await screen.findByText('Analyzing')).toBeInTheDocument();

    await act(async () => {
      realtimeMock.onEvent?.({
        payload: {
          type: 'ai_message_done',
          message: {
            id: 2,
            sessionId: 100,
            role: 'AI',
            content: 'Analysis complete',
            gmtCreate: '2026-01-01',
          },
        },
      });
    });

    expect(await screen.findByText('Analysis complete')).toBeInTheDocument();
    expect(screen.queryByText('Analyzing')).not.toBeInTheDocument();
  });

  it('restores the latest persisted session instead of faking WAIT_USER when a follow-up message fails', async () => {
    let getCount = 0;
    server.use(
      http.get('/api/ai/sessions/100', () => {
        getCount += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: getCount === 1
            ? {
                id: 100, scene: 'CLARIFICATION', bizRefType: 'WORKITEM', bizRefId: 1,
                status: 'WAIT_USER', resultJson: JSON.stringify({ summary: 'x' }), error: null, gmtCreate: '2026-01-01',
                messages: [{ id: 1, sessionId: 100, role: 'AI', content: 'Please provide more context', gmtCreate: '2026-01-01' }],
              }
            : {
                id: 100, scene: 'CLARIFICATION', bizRefType: 'WORKITEM', bizRefId: 1,
                status: 'COMPLETED', resultJson: JSON.stringify({ summary: 'x' }), error: null, gmtCreate: '2026-01-01',
                messages: [{ id: 1, sessionId: 100, role: 'AI', content: 'Please provide more context', gmtCreate: '2026-01-01' }],
              },
        });
      }),
      http.post('/api/ai/sessions/100/messages', () =>
        HttpResponse.json(
          { success: false, code: '19003', message: 'AI session is not awaiting confirmation', traceId: null, data: null },
          { status: 409 },
        ),
      ),
    );

    renderPanel();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Analyze the requirement');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    expect(await screen.findByText('Please provide more context')).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Add the API constraints');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText('Completed')).toBeInTheDocument();
    });
    expect(screen.queryByText('Add the API constraints')).not.toBeInTheDocument();
  });

  it('refreshes WAIT_USER structured result when a realtime result event arrives', async () => {
    const resultJson = JSON.stringify({
      purpose: 'Orders',
      keyBusiness: ['Place order'],
      upstreams: [],
      downstreams: [],
      summaryMd: '# Orders',
    });
    let getCount = 0;
    server.use(
      http.get('/api/ai/sessions/100', () => {
        getCount += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: getCount === 1
            ? {
                id: 100, scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1,
                status: 'RUNNING', resultJson: null, error: null, gmtCreate: '2026-01-01', messages: [],
              }
            : {
                id: 100, scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1,
                status: 'WAIT_USER', resultJson, error: null, gmtCreate: '2026-01-01', messages: [],
              },
        });
      }),
    );

    renderPanel({ scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1 });
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Scan');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText('AI is thinking...')).toBeInTheDocument();
    });

    await act(async () => {
      realtimeMock.onEvent?.({
        payload: {
          type: 'result',
          sessionId: 100,
          resultJson,
        },
      });
    });

    await waitFor(() => {
      expect(getCount).toBe(2);
      expect(screen.getByDisplayValue('Orders')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Save results/ })).toBeInTheDocument();
  });

  it('shows completed feedback after confirming a WAIT_USER result', async () => {
    const resultJson = JSON.stringify({
      purpose: 'Orders',
      keyBusiness: [],
      upstreams: [],
      downstreams: [],
      summaryMd: '# x',
    });
    let getCount = 0;
    server.use(
      http.get('/api/ai/sessions/100', () => {
        getCount += 1;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 100, scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1,
            status: getCount > 1 ? 'COMPLETED' : 'WAIT_USER',
            resultJson, error: null, gmtCreate: '2026-01-01', messages: [],
          },
        });
      }),
      http.post('/api/ai/sessions/100/confirm', () =>
        HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null }),
      ),
    );

    const onConfirm = vi.fn();
    renderPanel({ scene: 'REPO_SCAN', bizRefType: 'REPO', bizRefId: 1, onConfirm });
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Enter a message/), 'Scan');
    await user.click(screen.getByRole('button', { name: /Send/ }));

    expect(await screen.findByRole('button', { name: /Save results/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Save results/ }));

    await waitFor(() => {
      expect(screen.getByText(/Applied/)).toBeInTheDocument();
      expect(onConfirm).toHaveBeenCalledWith(expect.stringContaining('Orders'));
    });
    expect(screen.queryByRole('button', { name: /Save results/ })).not.toBeInTheDocument();
  });

  it('does not send when Enter is pressed during IME composition', async () => {
    let createAttempts = 0;
    server.use(
      http.post('/api/ai/sessions', () => {
        createAttempts += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 100 });
      }),
    );
    renderPanel();
    const textarea = screen.getByPlaceholderText(/Enter a message/);
    fireEvent.change(textarea, { target: { value: 'candidate word' } });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', isComposing: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(createAttempts).toBe(0);
    expect(textarea).toHaveValue('candidate word');
  });

  it('does not send on Shift+Enter', async () => {
    let createAttempts = 0;
    server.use(
      http.post('/api/ai/sessions', () => {
        createAttempts += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 100 });
      }),
    );
    renderPanel();
    const textarea = screen.getByPlaceholderText(/Enter a message/);
    fireEvent.change(textarea, { target: { value: 'first line' } });
    fireEvent.keyDown(textarea, { key: 'Enter', code: 'Enter', shiftKey: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(createAttempts).toBe(0);
    expect(textarea).toHaveValue('first line');
  });
});
