import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { ResultPane } from './ResultPane';
import type { AiSession } from '@/shared/types/ai';
import { useAuthStore } from '@/shared/auth/store';

function makeSession(overrides: Partial<AiSession> = {}): AiSession {
  return {
    id: 7,
    scene: 'REPO_SCAN',
    bizRefType: 'REPO',
    bizRefId: 1,
    status: 'WAIT_USER',
    resultJson: JSON.stringify({ purpose: 'Orders', keyBusiness: [], upstreams: [], downstreams: [], summaryMd: '# x' }),
    error: null,
    gmtCreate: '',
    messages: [],
    ...overrides,
  };
}

describe('ResultPane', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE' });
  });
  it('shows empty state without resultJson', () => {
    render(<ResultPane session={makeSession({ resultJson: null, status: 'QUEUED' })} />);
    expect(screen.getByText(/Start a conversation to see structured results here/)).toBeInTheDocument();
  });

  it('renders the scene renderer and a confirm button when WAIT_USER', () => {
    render(<ResultPane session={makeSession()} />);
    expect(screen.getByDisplayValue('Orders')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save results/ })).toBeInTheDocument();
  });

  it('POSTs edited struct to confirm with resultJson field', async () => {
    let body: unknown = null;
    server.use(
      http.post('/api/ai/sessions/7/confirm', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );
    const onConfirmed = vi.fn();
    render(<ResultPane session={makeSession()} onConfirmed={onConfirmed} />);
    const input = screen.getByDisplayValue('Orders');
    await userEvent.type(input, ' service');
    await userEvent.click(screen.getByRole('button', { name: /Save results/ }));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalled());
    expect(body).toMatchObject({ resultJson: expect.stringContaining('Orders service') });
  });

  it('renders read-only when COMPLETED', () => {
    render(<ResultPane session={makeSession({ status: 'COMPLETED' })} />);
    expect(screen.getByDisplayValue('Orders')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save results/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Applied/)).toBeInTheDocument();
  });

  it('uses draft wording for agent config confirmation', () => {
    render(<ResultPane session={makeSession({
      scene: 'AGENT_CONFIG_GEN',
      resultJson: JSON.stringify({
        name: 'Terraform work item triage assistant',
        roleName: 'Work item triage specialist',
        roleCode: 'TERRAFORM_TRIAGE',
        businessBackground: 'Responsible for triaging Terraform-related work items.',
        responsibilities: 'Analyze requirements, identify owners, and output handling suggestions.',
      }),
    })} />);

    expect(screen.getByRole('button', { name: /Use this draft/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save results/ })).not.toBeInTheDocument();
  });

  it('applies agent config drafts without completing the AI session', async () => {
    const onConfirmed = vi.fn();
    let confirmCalls = 0;
    server.use(
      http.post('/api/ai/sessions/7/confirm', () => {
        confirmCalls += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );

    render(<ResultPane session={makeSession({
      scene: 'AGENT_CONFIG_GEN',
      resultJson: JSON.stringify({
        name: 'Customer support assistant',
        roleName: 'Customer support specialist',
        roleCode: 'CUSTOMER_SUPPORT',
        businessBackground: 'Responsible for customer inquiries.',
        responsibilities: 'Identify issues and output reply suggestions.',
      }),
    })} onConfirmed={onConfirmed} />);

    await userEvent.click(screen.getByRole('button', { name: /Use this draft/ }));

    expect(onConfirmed).toHaveBeenCalledWith(expect.stringContaining('CUSTOMER_SUPPORT'));
    expect(confirmCalls).toBe(0);
  });

  it('shows an error message when confirm fails', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    server.use(
      http.post('/api/ai/sessions/7/confirm', () =>
        HttpResponse.json(
          { success: false, code: '19005', message: 'Unsupported AI scene', traceId: null, data: null },
          { status: 400 },
        ),
      ),
    );

    render(<ResultPane session={makeSession()} />);
    await userEvent.click(screen.getByRole('button', { name: /Save results/ }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Unsupported AI scene'));
    errorSpy.mockRestore();
  });

  it('keeps confirm visible but does not persist for read-only members', async () => {
    useAuthStore.setState({ accessLevel: 'READ_ONLY' });
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    let confirmRequests = 0;
    server.use(
      http.post('/api/ai/sessions/7/confirm', () => {
        confirmRequests += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );

    render(<ResultPane session={makeSession()} />);
    await userEvent.click(screen.getByRole('button', { name: /Save results/ }));

    expect(errorSpy).toHaveBeenCalledWith('Current access: Read-only access. Save AI results requires Read and write access.');
    expect(confirmRequests).toBe(0);
    errorSpy.mockRestore();
  });
});
