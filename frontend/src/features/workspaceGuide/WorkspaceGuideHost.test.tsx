import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { WorkspaceGuideHost } from './WorkspaceGuideHost';
import { GuideStrip } from './GuideStrip';
import type { WorkspaceGuide, UpdateWorkspaceGuideBody } from './api';
import {
  emitGuideEvent,
  publishChiefPanelOpen,
  registerGuideSendPreparation,
  resetWorkspaceGuideBridge,
  subscribeChiefClosePanel,
  subscribeChiefOpenPanel,
  type ChiefOpenRequest,
} from './bridge';

const PROMPT = 'Please initialize the current workspace and guide me through the configuration required for software delivery.';

function envelope<T>(data: T) {
  return { success: true, code: '0', message: '', data, traceId: null };
}

function guide(overrides: Partial<WorkspaceGuide> = {}): WorkspaceGuide {
  return {
    eligible: true,
    status: 'IN_PROGRESS',
    stage: 1,
    substep: 0,
    conversationId: null,
    clientMessageId: null,
    version: 1,
    globallyDisabled: false,
    capabilityReady: true,
    ...overrides,
  };
}

let putBodies: UpdateWorkspaceGuideBody[] = [];
let skipCalls: number[] = [];
let currentGuide: WorkspaceGuide = guide();
let advanceFailure: { status: number; body: { success: boolean; code: string; message: string; traceId: string | null } } | null = null;
let opens: ChiefOpenRequest[] = [];
let clients: QueryClient[] = [];

function serveGuide(initial: WorkspaceGuide) {
  currentGuide = initial;
  server.use(http.get('/api/workspace-guide', () => HttpResponse.json(envelope(currentGuide))));
}

function serveAdvance() {
  server.use(http.put('/api/workspace-guide', async ({ request }) => {
    const body = await request.json() as UpdateWorkspaceGuideBody;
    putBodies.push(body);
    if (advanceFailure) {
      return HttpResponse.json(advanceFailure.body, { status: advanceFailure.status });
    }
    currentGuide = {
      ...currentGuide,
      status: body.status,
      stage: body.stage,
      substep: body.substep,
      conversationId: body.conversationId ?? currentGuide.conversationId,
      clientMessageId: body.clientMessageId ?? currentGuide.clientMessageId,
      version: body.version + 1,
    };
    return HttpResponse.json(envelope(currentGuide));
  }));
}

function serveSkip(result: 'ok' | 'fail' = 'ok') {
  server.use(http.post('/api/workspace-guide/skip', async ({ request }) => {
    const body = await request.json() as { version: number };
    skipCalls.push(body.version);
    if (result === 'fail') {
      return HttpResponse.json({ success: false, code: '50000', message: 'bad', traceId: null }, { status: 500 });
    }
    currentGuide = { ...currentGuide, status: 'SKIPPED', version: body.version + 1 };
    return HttpResponse.json(envelope(currentGuide));
  }));
}

/** Simulates the real Chief panel's open gating: the explainer strip only exists inside an opened panel. */
function GuideSurface() {
  const [open, setOpen] = useState(false);
  useEffect(() => subscribeChiefOpenPanel(() => setOpen(true)), []);
  useEffect(() => subscribeChiefClosePanel(() => setOpen(false)), []);
  useEffect(() => publishChiefPanelOpen(open), [open]);
  return open ? <div role="dialog" aria-label="Chief"><GuideStrip /></div> : null;
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  clients.push(client);
  return render(<QueryClientProvider client={client}><WorkspaceGuideHost /><GuideSurface /></QueryClientProvider>);
}

const stageSend = (overrides: Partial<WorkspaceGuide> = {}) => guide({
  stage: 3, conversationId: 88, clientMessageId: 'message-1', version: 6, ...overrides,
});

beforeEach(() => {
  resetWorkspaceGuideBridge();
  opens = [];
  putBodies = [];
  skipCalls = [];
  advanceFailure = null;
  subscribeChiefOpenPanel(request => opens.push(request));
  useAuthStore.getState().clear();
  useAuthStore.getState().setUser({ id: 7, username: 'owner', nickname: 'Owner', email: '' });
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'New workspace', description: '' }, 'ADMIN');
  serveAdvance();
});

afterEach(() => {
  cleanup();
  clients.forEach(client => client.clear());
  clients = [];
});

describe('WorkspaceGuideHost', () => {
  it('starts the access phase only after clicking the setup button', async () => {
    serveGuide(guide({ status: 'PENDING', stage: 1, substep: 0, version: 0 }));
    mount();
    const start = await screen.findByRole('button', { name: 'Set up Chief' });
    expect(screen.getByText('New workspace setup · 1/3')).toBeInTheDocument();
    expect(opens).toHaveLength(0);

    fireEvent.click(start);

    await waitFor(() => expect(putBodies).toEqual([expect.objectContaining({
      status: 'IN_PROGRESS', stage: 1, substep: 0, version: 0,
    })]));
    expect(opens[opens.length - 1]).toMatchObject({ expanded: false, conversationId: null });
  });

  it('persists the access substep and enters initialization on executor readiness', async () => {
    serveGuide(guide({ status: 'IN_PROGRESS', stage: 1, substep: 0, version: 3 }));
    registerGuideSendPreparation(vi.fn().mockResolvedValue({ conversationId: 88, clientMessageId: 'message-1' }));
    mount();
    await screen.findByText('Connect executor');

    act(() => emitGuideEvent({ type: 'substep-completed' }));
    await waitFor(() => expect(putBodies[0]).toMatchObject({ stage: 1, substep: 1, version: 3 }));
    expect(await screen.findByText(/Waiting for the executor to come online/)).toBeInTheDocument();

    act(() => emitGuideEvent({ type: 'setup-ready' }));
    await waitFor(() => expect(putBodies[1]).toMatchObject({ stage: 2, substep: 0 }));
    await waitFor(() => expect(putBodies[2]).toMatchObject({
      stage: 3, conversationId: 88, clientMessageId: 'message-1',
    }));
    await waitFor(() => expect(opens[opens.length - 1]).toMatchObject({
      source: 'guide', expanded: false, conversationId: 88, clientMessageId: 'message-1', prefill: PROMPT,
    }));
    expect(await screen.findByText(/The initialization request is prefilled/)).toBeInTheDocument();
  });

  it('restores a legacy stage 2 as the initialization phase and prefills once', async () => {
    serveGuide(guide({ stage: 2, version: 5 }));
    registerGuideSendPreparation(vi.fn().mockResolvedValue({ conversationId: 88, clientMessageId: 'message-1' }));
    mount();
    await screen.findByText(/The initialization request is prefilled/);

    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]).toMatchObject({ stage: 3, conversationId: 88, clientMessageId: 'message-1', version: 5 });
    expect(opens.filter(request => request.prefill !== null)).toHaveLength(1);
    expect(screen.getByText('Initialize').closest('.aw-guide-stepper-step')).toHaveClass('is-on');
  });

  it('never overwrites an existing draft and offers retry', async () => {
    serveGuide(stageSend());
    registerGuideSendPreparation(vi.fn().mockResolvedValue({ conversationId: 88, clientMessageId: 'message-1' }));
    mount();
    await screen.findByText(/The initialization request is prefilled/);
    const opened = opens[opens.length - 1];
    act(() => opened.onPrefillResult?.(false));
    expect(await screen.findByText('An existing draft was left untouched. Send or clear it, then retry.')).toBeInTheDocument();

    const before = opens.length;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(opens.length).toBeGreaterThan(before));
    expect(screen.queryByText('An existing draft was left untouched. Send or clear it, then retry.')).not.toBeInTheDocument();
  });

  it('blocks the handoff when the initialization capability is missing', async () => {
    serveGuide(stageSend({ capabilityReady: false }));
    registerGuideSendPreparation(vi.fn());
    mount();
    expect(await screen.findByText('Workspace initialization is not available yet, so it cannot be handed off. Retry later.')).toBeInTheDocument();
    expect(opens[opens.length - 1]).toMatchObject({ expanded: false, conversationId: 88, prefill: PROMPT });

    act(() => emitGuideEvent({ type: 'send-succeeded', conversationId: 88, clientMessageId: 'message-1' }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(putBodies).toHaveLength(0);
    expect(screen.getByText(/The initialization request is prefilled/)).toBeInTheDocument();
  });

  it('completes the guide as soon as the send is accepted', async () => {
    serveGuide(stageSend());
    registerGuideSendPreparation(vi.fn());
    mount();
    await screen.findByText(/The initialization request is prefilled/);
    act(() => emitGuideEvent({ type: 'send-succeeded', conversationId: 88, clientMessageId: 'message-1' }));
    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]).toMatchObject({
      status: 'COMPLETED', stage: 4, conversationId: 88, clientMessageId: 'message-1',
    });
    await waitFor(() => expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument());
    expect(await screen.findByText('Guide complete. Chief has the setup; see the workspace.')).toBeInTheDocument();
  });

  it('keeps a retry path when saving the accepted send fails', async () => {
    serveGuide(stageSend());
    registerGuideSendPreparation(vi.fn());
    advanceFailure = { status: 500, body: { success: false, code: '50000', message: 'down', traceId: null } };
    mount();
    await screen.findByText(/The initialization request is prefilled/);
    act(() => emitGuideEvent({ type: 'send-succeeded', conversationId: 88, clientMessageId: 'message-1' }));
    expect(await screen.findByText('Could not save the guide progress. Refresh and try again.')).toBeInTheDocument();
    advanceFailure = null;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(putBodies[putBodies.length - 1]).toMatchObject({
      status: 'COMPLETED', stage: 4, conversationId: 88, clientMessageId: 'message-1',
    }));
    await waitFor(() => expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument());
  });

  it('completes a legacy stage 4 guide without rendering it', async () => {
    serveGuide(guide({ stage: 4, version: 9, conversationId: 88, clientMessageId: 'message-1' }));
    mount();
    await waitFor(() => expect(putBodies).toHaveLength(1));
    expect(putBodies[0]).toMatchObject({
      status: 'COMPLETED', stage: 4, version: 9, conversationId: 88, clientMessageId: 'message-1',
    });
    expect(document.querySelector('.aw-guide-mask')).toBeNull();
    expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument();
  });

  it('skips only the current workspace and reports a failed save', async () => {
    serveGuide(guide({ stage: 1, version: 4 }));
    serveSkip('fail');
    mount();
    fireEvent.click(await screen.findByTestId('guide-strip').then(strip => strip.querySelector('.aw-guide-skip') as HTMLElement));
    expect(await screen.findByText('Could not save the skip preference. Retry.')).toBeInTheDocument();
    expect(screen.getByTestId('guide-strip')).toBeInTheDocument();

    serveSkip('ok');
    fireEvent.click(screen.getByTestId('guide-strip').querySelector('.aw-guide-skip') as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument());
    expect(skipCalls).toEqual([4, 4]);
  });

  it('does not skip when the stored progress has no version', async () => {
    serveGuide(guide({ stage: 1, version: null }));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(skipCalls).toHaveLength(0);
  });

  it('confirms the account-level disable only after the preference is saved', async () => {
    serveGuide(guide({ stage: 1, version: 4 }));
    mount();
    await screen.findByTestId('guide-strip');
    fireEvent.click(screen.getByRole('button', { name: 'Do not show again' }));
    const dialog = screen.getByRole('dialog', { name: 'Disable future workspace guides?' });
    expect(dialog).toHaveTextContent('This guide will no longer appear for this or any future workspace you create');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Disable future workspace guides?' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Do not show again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and close' }));
    await waitFor(() => expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument());
  });

  it('keeps the dialog open with a retry message when saving the disable preference fails', async () => {
    serveGuide(guide({ stage: 1, version: 4 }));
    server.use(http.put('/api/users/me/settings/:key', () =>
      HttpResponse.json({ success: false, code: '50000', message: 'down', traceId: null }, { status: 500 })));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Do not show again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm and close' }));
    expect(await screen.findByText('Saving the preference failed. Retry; the guide stays open.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and close' })).toBeInTheDocument();
  });

  it('never forces the overlay when the preference read fails', async () => {
    server.use(http.get('/api/workspace-guide', () =>
      HttpResponse.json({ success: false, code: '40005', message: 'preference down', traceId: null }, { status: 200 })));
    mount();
    expect(await screen.findByText('Could not read the workspace guide preference, so the guide is hidden.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    serveGuide(guide({ stage: 1, version: 4 }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Connect executor')).toBeInTheDocument();
  });

  it('does not blame the preference when the guide read fails for another reason', async () => {
    server.use(http.get('/api/workspace-guide', () =>
      HttpResponse.json({ success: false, code: '50000', message: 'guide table missing', traceId: 'trace-1' }, { status: 500 })));
    mount();
    expect(await screen.findByText('Could not load the workspace guide.')).toBeInTheDocument();
    expect(screen.queryByText('Could not read the workspace guide preference, so the guide is hidden.')).not.toBeInTheDocument();
  });

  it('does not blame the preference when the request cannot reach the server', async () => {
    server.use(http.get('/api/workspace-guide', () => HttpResponse.error()));
    mount();
    expect(await screen.findByText('Could not load the workspace guide.')).toBeInTheDocument();
    expect(screen.queryByText('Could not read the workspace guide preference, so the guide is hidden.')).not.toBeInTheDocument();
  });

  it('does not blame the preference when workspace access is denied', async () => {
    server.use(http.get('/api/workspace-guide', () =>
      HttpResponse.json({ success: false, code: '12008', message: 'denied', traceId: null }, { status: 403 })));
    mount();
    expect(await screen.findByText('Could not load the workspace guide.')).toBeInTheDocument();
    expect(screen.queryByText('Could not read the workspace guide preference, so the guide is hidden.')).not.toBeInTheDocument();
  });

  it('clears a failed guide read after switching workspaces', async () => {
    let calls = 0;
    server.use(http.get('/api/workspace-guide', () => {
      calls += 1;
      if (calls === 1) {
        return HttpResponse.json({ success: false, code: '50000', message: 'down', traceId: null }, { status: 500 });
      }
      return HttpResponse.json(envelope(guide({ stage: 1, version: 4 })));
    }));
    mount();
    expect(await screen.findByText('Could not load the workspace guide.')).toBeInTheDocument();

    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Another workspace', description: '' }, 'ADMIN'));

    expect(await screen.findByText('Connect executor')).toBeInTheDocument();
    expect(screen.queryByText('Could not load the workspace guide.')).not.toBeInTheDocument();
  });

  it('keeps the guide on the current step when a version conflict is reported', async () => {
    serveGuide(guide({ stage: 1, version: 4 }));
    advanceFailure = { status: 400, body: { success: false, code: '40002', message: 'conflict', traceId: null } };
    mount();
    await screen.findByTestId('guide-strip');
    act(() => emitGuideEvent({ type: 'substep-completed' }));
    expect(await screen.findByText('The guide progress changed and the latest state is shown.')).toBeInTheDocument();
    expect(screen.getByText('Connect executor')).toBeInTheDocument();
  });

  it('ignores a late response for the workspace that was left', async () => {
    let calls = 0;
    let releaseFirst: (() => void) | null = null;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    server.use(http.get('/api/workspace-guide', async () => {
      calls += 1;
      if (calls === 1) {
        await firstGate;
        return HttpResponse.json(envelope(guide({ stage: 1, version: 9 })));
      }
      return HttpResponse.json(envelope(guide({ eligible: false, status: null, stage: null, substep: null, version: null })));
    }));
    mount();
    await waitFor(() => expect(calls).toBe(1));
    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Another workspace', description: '' }, 'ADMIN'));
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument());
    act(() => { releaseFirst?.(); });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument();
  });

  it('reports a failed conversation preparation and stays on the initialization phase', async () => {
    // On-the-spot preparation is only needed when the conversation and dedup key are not yet available; stage 3 with identifiers reuses them directly.
    serveGuide(stageSend({ conversationId: null, clientMessageId: null }));
    registerGuideSendPreparation(vi.fn().mockRejectedValue(new Error('offline')));
    mount();
    expect(await screen.findByText('Could not prepare the initialization conversation. Retry.')).toBeInTheDocument();
    expect(putBodies).toHaveLength(0);
    expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument();
  });

  it('reports a failed guided send without advancing', async () => {
    serveGuide(stageSend());
    registerGuideSendPreparation(vi.fn());
    mount();
    await screen.findByText(/The initialization request is prefilled/);

    act(() => emitGuideEvent({ type: 'send-failed' }));

    expect(await screen.findByText('Sending failed. Your draft is kept; retry when ready.')).toBeInTheDocument();
    expect(putBodies).toHaveLength(0);
  });

  it('offers retry when initialization progress cannot be saved', async () => {
    serveGuide(stageSend({ version: 6, conversationId: null, clientMessageId: null }));
    registerGuideSendPreparation(vi.fn().mockResolvedValue({ conversationId: 88, clientMessageId: 'message-1' }));
    advanceFailure = { status: 500, body: { success: false, code: '50000', message: 'down', traceId: null } };
    mount();
    expect(await screen.findByText('Could not save the guide progress. Refresh and try again.')).toBeInTheDocument();

    advanceFailure = null;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(putBodies[putBodies.length - 1]).toMatchObject({
      stage: 3, conversationId: 88, clientMessageId: 'message-1',
    }));
    await waitFor(() => expect(opens[opens.length - 1]).toMatchObject({
      source: 'guide', expanded: false, conversationId: 88,
    }));
    expect(await screen.findByText(/The initialization request is prefilled/)).toBeInTheDocument();
  });

  it('drops a progress response that arrives after the workspace changed', async () => {
    serveGuide(guide({ stage: 1, substep: 0, version: 2 }));
    const gateHolder: { release?: () => void } = {};
    const putGate = new Promise<void>(resolve => { gateHolder.release = resolve; });
    server.use(http.put('/api/workspace-guide', async ({ request }) => {
      const body = await request.json() as UpdateWorkspaceGuideBody;
      putBodies.push(body);
      await putGate;
      return HttpResponse.json(envelope({ ...currentGuide, stage: 1, substep: 1, version: 3 }));
    }));
    mount();
    await screen.findByTestId('guide-strip');
    act(() => emitGuideEvent({ type: 'substep-completed' }));
    await waitFor(() => expect(putBodies).toHaveLength(1));

    act(() => useAuthStore.getState().setCurrentWorkspace({ id: 2, name: 'Another workspace', description: '' }, 'ADMIN'));
    serveGuide(guide({ eligible: false, status: null, stage: null, substep: null, version: null }));
    act(() => { gateHolder.release?.(); });
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(screen.queryByText('Could not save the guide progress. Refresh and try again.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guide-strip')).not.toBeInTheDocument();
  });

  it('clamps a legacy substep and ignores events for another stage', async () => {
    serveGuide(guide({ stage: 1, substep: 5, version: 3 }));
    registerGuideSendPreparation(vi.fn().mockResolvedValue({ conversationId: 88, clientMessageId: 'message-1' }));
    mount();
    expect(await screen.findByText(/Waiting for the executor to come online/)).toBeInTheDocument();

    act(() => {
      emitGuideEvent({ type: 'substep-completed' });
      emitGuideEvent({ type: 'send-succeeded', conversationId: 88, clientMessageId: 'message-1' });
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(putBodies).toHaveLength(0);

    act(() => {
      emitGuideEvent({ type: 'setup-ready' });
      emitGuideEvent({ type: 'setup-ready' });
    });
    await waitFor(() => expect(putBodies.map(body => [body.stage, body.substep])).toEqual([[2, 0], [3, 0]]));
  });

  it('keeps the guide open when starting it cannot be saved', async () => {
    serveGuide(guide({ status: 'PENDING', stage: 1, substep: 0, version: 0 }));
    advanceFailure = { status: 500, body: { success: false, code: '50000', message: 'down', traceId: null } };
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Chief' }));

    expect(await screen.findByText('Could not save the guide progress. Refresh and try again.')).toBeInTheDocument();
    expect(opens).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Set up Chief' })).toBeInTheDocument();
  });
});
