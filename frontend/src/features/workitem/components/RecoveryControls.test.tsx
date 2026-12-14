import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { message, Modal } from 'antd';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkitemActionBar } from './WorkitemActionBar';
import { DeliveryStartRecords, RecoveryControls } from './RecoveryControls';
import type { DeliveryControlAction, RestartRound } from './RecoveryControls';
import { apiClient } from '@/shared/api/client';
import { useAuthStore } from '@/shared/auth/store';

vi.mock('@/shared/api/client', () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

type Pending<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason?: unknown) => void };
function pending<T>(): Pending<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}
function actionBar(deliveryControl: DeliveryControlAction | null, onStartDelivery?: () => void) {
  return <WorkitemActionBar deliveryControl={deliveryControl} workType="REQ" statusName="In Development" priority={1} hasSdlc onStartDelivery={onStartDelivery} />;
}
function show(closed: boolean, status: string, recovery = {}, restarts: Array<Record<string, unknown>> = [],
              control: Record<string, unknown> | null = null) {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { closed, canReopen: true,
    executions: [{ dispatchId: 100, agentId: 20, attempt: 2, status, recovery, control }], restarts } });
  const client = newClient();
  return render(<QueryClientProvider client={client}>
    <RecoveryControls workitemId="10" renderActions={actionBar} />
    <RecoveryControls workitemId="10" variant="execution" dispatchId={100} />
  </QueryClientProvider>);
}
function renderLedger(rounds: RestartRound[], props: Partial<ComponentProps<typeof DeliveryStartRecords>> = {}) {
  return render(<DeliveryStartRecords rounds={rounds} {...props} />);
}
function renderDelivery(onStartDelivery?: () => void) {
  const client = newClient();
  const renderActions = vi.fn((control: DeliveryControlAction | null) => actionBar(control, onStartDelivery));
  const view = (workitemId: string) => <QueryClientProvider client={client}>
    <RecoveryControls workitemId={workitemId} renderActions={renderActions} />
  </QueryClientProvider>;
  return { ...render(view('10')), view, client, renderActions };
}
function menuItem(menu: HTMLElement, label: string) {
  const item = within(menu).getByText(label).closest('[role="menuitem"]');
  if (!(item instanceof HTMLElement)) throw new Error(`Missing menu item: ${label}`);
  return item;
}
async function openDeliveryMenu(label = 'Close delivery') {
  await userEvent.click(await screen.findByRole('button', { name: 'More work item actions' }));
  const menu = await screen.findByRole('menu');
  await within(menu).findByText(label);
  return menu;
}
async function requestDeliveryAction(label = 'Close delivery') {
  const menu = await openDeliveryMenu(label);
  await userEvent.click(menuItem(menu, label));
  return screen.findByRole('dialog', { name: label });
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.post).mockResolvedValue({ data: {} });
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
});
afterEach(() => {
  Modal.destroyAll();
  message.destroy();
  useAuthStore.getState().clear();
  vi.restoreAllMocks();
});

describe('delivery recovery', () => {
  it.each([false, true])('closes or reopens delivery through an explicit confirmed menu action when closed=%s', async (closed) => {
    show(closed, 'SUCCEEDED');
    const label = closed ? 'Reopen delivery' : 'Close delivery';
    expect(await screen.findByTestId('workitem-action-bar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    const menu = await openDeliveryMenu(label);
    expect(menuItem(menu, label)).toHaveAttribute('aria-disabled', 'false');
    await userEvent.click(menuItem(menu, label));
    const dialog = await screen.findByRole('dialog', { name: label });
    expect(apiClient.post).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: label }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/api/workitems/10/recovery', {
      action: closed ? 'reopen' : 'close', dispatchId: undefined, force: false,
    }));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('does not claim the runtime stopped after forced platform cancellation', async () => {
    show(true, 'CANCELED', { cancel_requested: 1, stop_pending: 1, forced: 1 }, [],
      { action: 'CANCEL', phase: 'UNCONFIRMED', origin: 'USER', forced: true, stopPending: true });
    const menu = await openDeliveryMenu('Reopen delivery');
    expect(screen.getByText(/The platform has ended this execution, but the executor stop is unconfirmed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(menuItem(menu, 'Reopen delivery')).toBeInTheDocument();
  });

  it('does not show the user force warning for a system timeout stop', async () => {
    show(true, 'TIMEOUT', { cancel_requested: 1, stop_pending: 1, forced: 1 }, [],
      { action: 'STOP', phase: 'REQUESTED', origin: 'TIMEOUT', forced: false, stopPending: true });
    await openDeliveryMenu('Reopen delivery');
    expect(screen.queryByText(/The platform has ended this execution, but the executor stop is unconfirmed/)).not.toBeInTheDocument();
  });

  it('keeps execution actions out of the recovery detail panel', async () => {
    show(false, 'FAILED');
    await openDeliveryMenu();
    expect(screen.queryByText('Dispatch 100 · Attempt 2')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Execution actions' })).not.toBeInTheDocument();
    expect(screen.queryByText('Cancel this execution')).not.toBeInTheDocument();
  });
});

describe('delivery start records', () => {
  it('renders a single failed start as a section row with a red-only status', () => {
    renderLedger([{ restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline', gmt_create: '2026-09-18T08:00:00Z' }]);
    const block = screen.getByTestId('delivery-restart-rounds');
    expect(within(block).getByText('Delivery start records')).toBeInTheDocument();
    expect(within(block).getByText('Delivery start')).toBeInTheDocument();
    const status = within(block).getByText('Start failed');
    expect(status).toHaveClass('aw-restart-status', 'is-failed');
    expect(within(block).getByText('Agent is offline')).toBeInTheDocument();
    expect(within(block).queryByRole('button', { name: /All/ })).not.toBeInTheDocument();
    expect(within(block).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the stopping-old-executions phase with its reason', () => {
    renderLedger([{ restart_round: 2, status: 'STOPPING_OLD', stop_reason: 'Stopping 1 previous execution; the new round starts after stop confirmation' }]);
    const block = screen.getByTestId('delivery-restart-rounds');
    expect(within(block).getByText('Round 2')).toBeInTheDocument();
    expect(within(block).getByText('Stopping previous executions')).toHaveClass('aw-restart-status');
    expect(within(block).getByText(/Stopping 1 previous execution/)).toBeInTheDocument();
  });

  it('keeps a normal latest round collapsed behind the fold control', async () => {
    renderLedger([
      { restart_round: 3, status: 'STARTED', dispatch_id: 88, source_dispatch_id: 86, gmt_create: '2026-09-18T08:00:00Z' },
      { restart_round: 2, status: 'SUPERSEDED', dispatch_id: 80 },
    ]);
    const block = screen.getByTestId('delivery-restart-rounds');
    const fold = within(block).getByRole('button', { name: /All 2 rounds/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(within(block).queryByText('Round 3')).not.toBeInTheDocument();
    await userEvent.click(fold);
    expect(within(block).getByRole('button', { name: /Collapse rounds/ })).toHaveAttribute('aria-expanded', 'true');
    expect(within(block).getByText('Round 3')).toBeInTheDocument();
    expect(within(block).getByText('Started')).toHaveClass('aw-restart-status');
    expect(within(block).getByText('Dispatch #88 · Replaces #86')).toBeInTheDocument();
    expect(within(block).getByText('Superseded by a newer round')).toBeInTheDocument();
  });

  it('keeps historical failures collapsed when the current dispatch has no failing round', async () => {
    renderLedger([
      { restart_round: 10, status: 'FAILED', stop_reason: 'Agent is offline' },
      { restart_round: 4, status: 'FAILED', stop_reason: 'Insufficient executor capacity' },
    ], { currentDispatchId: 10046 });
    const block = screen.getByTestId('delivery-restart-rounds');
    expect(within(block).queryByText('Round 10')).not.toBeInTheDocument();
    const fold = within(block).getByRole('button', { name: /All 2 rounds/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(fold);
    expect(within(block).getByText('Round 10')).toBeInTheDocument();
  });

  it('keeps a lone failed restart available after a previous dispatch', async () => {
    renderLedger([{ restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline' }],
      { currentDispatchId: 10046 });
    const block = screen.getByTestId('delivery-restart-rounds');
    const fold = within(block).getByRole('button', { name: /All 1 round/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(within(block).queryByText('Agent is offline')).not.toBeInTheDocument();
    await userEvent.click(fold);
    expect(within(block).getByText('Agent is offline')).toBeInTheDocument();
  });

  it('expands a failure attached to the current dispatch', () => {
    renderLedger([{ restart_round: 2, status: 'FAILED', dispatch_id: 10046, stop_reason: 'Executor not connected' }],
      { currentDispatchId: 10046 });
    const block = screen.getByTestId('delivery-restart-rounds');
    expect(within(block).getByText('Round 2')).toBeInTheDocument();
    expect(within(block).getByText('Executor not connected')).toBeInTheDocument();
  });

  it('renders newest first regardless of input order', () => {
    renderLedger([
      { restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline' },
      { restart_round: 3, status: 'FAILED', stop_reason: 'Executor not connected' },
      { restart_round: 2, status: 'SUPERSEDED', dispatch_id: 40 },
    ]);
    const block = screen.getByTestId('delivery-restart-rounds');
    const rows = [...block.querySelectorAll('.aw-restart-no')].map(element => element.textContent);
    expect(rows).toEqual(['Round 3', 'Round 2', 'Delivery start']);
  });

  it.each(['STARTED', 'STARTING'])('renders nothing for a single normal round (%s)', status => {
    const { container } = renderLedger([{ restart_round: 1, status, dispatch_id: 70 }]);
    expect(container).toBeEmptyDOMElement();
  });

  it('summarises the latest failure for a non-focused block with a clamped reason', () => {
    const long = 'SELECTION_INTERNAL_ERROR: internal scheduler error; the task was not dispatched; 3 retries still failed, check the executor connection and network policy';
    renderLedger([{ restart_round: 4, status: 'FAILED', stop_reason: long, gmt_create: '2026-09-18T08:00:00Z' }],
      { variant: 'summary' });
    const summary = screen.getByTestId('recovery-controls');
    expect(summary).toHaveAttribute('role', 'alert');
    expect(summary).toHaveClass('aw-agent-block-sub');
    expect(within(summary).getByText('Round 4 start')).toBeInTheDocument();
    expect(within(summary).getByText('Start failed')).toHaveClass('is-failed');
    expect(within(summary).getByText(long)).toHaveAttribute('title', long);
    expect(screen.queryByTestId('delivery-restart-rounds')).not.toBeInTheDocument();
  });

  it('collapses a normal multi-round block into one quiet fold line and expands in place', async () => {
    renderLedger([
      { restart_round: 3, status: 'STARTED', dispatch_id: 90 },
      { restart_round: 2, status: 'STARTED', dispatch_id: 88 },
    ], { variant: 'summary' });
    const quiet = screen.getByRole('button', { name: 'Delivery start records · 2' });
    expect(quiet).toHaveClass('aw-agent-block-sub', 'is-quiet');
    expect(quiet).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(quiet);
    const block = screen.getByTestId('delivery-restart-rounds');
    expect(within(block).getByText('Delivery start records')).toBeInTheDocument();
    expect(within(block).getByText('Round 3')).toBeInTheDocument();
    expect(within(block).getByText('Round 2')).toBeInTheDocument();
  });

  it('downgrades a historical failure to the quiet fold for a non-focused block', () => {
    renderLedger([
      { restart_round: 3, status: 'STARTED', dispatch_id: 90 },
      { restart_round: 2, status: 'FAILED', stop_reason: 'Agent is offline' },
    ], { variant: 'summary', currentDispatchId: 90 });
    const quiet = screen.getByRole('button', { name: 'Delivery start records · 2' });
    expect(quiet).toHaveClass('is-quiet');
    expect(screen.queryByTestId('recovery-controls')).not.toBeInTheDocument();
    expect(screen.queryByText('Agent is offline')).not.toBeInTheDocument();
  });

  it('hides a single successful start for a non-focused block', () => {
    const { container } = renderLedger([{ restart_round: 1, status: 'STARTED', dispatch_id: 70 }], { variant: 'summary' });
    expect(container).toBeEmptyDOMElement();
  });

  it('expands a failed summary into the full round list', async () => {
    renderLedger([
      { restart_round: 2, status: 'FAILED', stop_reason: 'Executor not connected' },
      { restart_round: 1, status: 'SUPERSEDED', dispatch_id: 30, source_dispatch_id: 29 },
    ], { variant: 'summary' });
    await userEvent.click(screen.getByRole('button', { name: /All 2 rounds/ }));
    const block = screen.getByTestId('delivery-restart-rounds');
    expect(within(block).getByText('Round 2')).toBeInTheDocument();
    expect(within(block).getByText('Dispatch #30 · Replaces #29')).toBeInTheDocument();
    expect(screen.queryByTestId('recovery-controls')).not.toBeInTheDocument();
  });

  it('renders nothing for deliveries that were never restarted', () => {
    const { container } = renderLedger([]);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('recovery placement', () => {
  it('keeps execution recovery and restart rounds out of the page header', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { closed: false, executions: [{ dispatchId: 100, agentId: 20, attempt: 1, status: 'FAILED', recovery: {} }], restarts: [{ restart_round: 1, status: 'FAILED', stop_reason: 'Agent is offline' }] } });
    const client = newClient();
    render(<QueryClientProvider client={client}><RecoveryControls workitemId="10" /></QueryClientProvider>);
    await screen.findByRole('button', { name: 'Close delivery' });
    expect(screen.queryByText(/Execution recovery & cancellation|Delivery restart rounds|Dispatch|Could not start delivery round 1|Agent is offline/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('delivery-restart-rounds')).not.toBeInTheDocument();
    expect(screen.queryByTestId('recovery-controls')).not.toBeInTheDocument();
  });

  it('shows only the selected dispatch and suppresses retry for an older attempt', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { closed: false, executions: [
      { dispatchId: 100, agentId: 20, attempt: 1, status: 'FAILED', error: 'old failure', recovery: {} },
      { dispatchId: 101, agentId: 20, attempt: 2, status: 'RUNNING', error: 'current detail', recovery: {} },
    ], restarts: [] } });
    const client = newClient();
    const view = (dispatchId: number) => <QueryClientProvider client={client}><RecoveryControls workitemId="10" variant="execution" dispatchId={dispatchId} /></QueryClientProvider>;
    const { rerender } = render(view(100));
    await screen.findByText('old failure');
    expect(screen.queryByText('current detail')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Execution actions' })).not.toBeInTheDocument();
    rerender(view(101));
    await screen.findByText('current detail');
    expect(screen.queryByText('old failure')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Execution actions' })).not.toBeInTheDocument();
  });
});

describe('delivery action placement contract', () => {
  it('renders the delivery descriptor only as a menu item, not an inline state/button group', async () => {
    show(false, 'SUCCEEDED');
    const actionBar = await screen.findByTestId('workitem-action-bar');
    expect(screen.queryByTestId('delivery-toggle')).not.toBeInTheDocument();
    expect(within(actionBar).queryByText('Delivery open')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close delivery' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const menu = await openDeliveryMenu();
    expect(menuItem(menu, 'Close delivery')).toHaveClass('ant-dropdown-menu-item-danger');
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Reassign', 'Assign to a person', 'Reconcile now', 'Close delivery', 'Delete work item',
    ]);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it.each([false, true])('preserves the standalone button and original confirmation when closed=%s', async (closed) => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { closed, canReopen: true, executions: [] } });
    render(<QueryClientProvider client={newClient()}><RecoveryControls workitemId="10" /></QueryClientProvider>);
    const label = closed ? 'Reopen delivery' : 'Close delivery';
    const button = await screen.findByRole('button', { name: label });
    const group = screen.getByTestId('delivery-toggle');
    expect(group).toHaveClass('aw-delivery-toggle');
    expect(group.children).toHaveLength(2);
    expect(group.children[0]).toHaveClass('aw-delivery-toggle-state');
    expect(group.children[0]).toHaveTextContent(closed ? 'Delivery closed' : 'Delivery open');
    expect(group.children[1]).toBe(button);
    await userEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: label });
    expect(apiClient.post).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: label }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    expect(apiClient.post).toHaveBeenCalledWith('/api/workitems/10/recovery', { action: closed ? 'reopen' : 'close', dispatchId: undefined, force: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('supplies null while loading then a structured action descriptor without invoking it', async () => {
    const read = pending<{ data: unknown }>();
    vi.mocked(apiClient.get).mockReturnValue(read.promise as never);
    const renderActions = vi.fn((control: DeliveryControlAction | null) => actionBar(control));
    render(<QueryClientProvider client={newClient()}><RecoveryControls workitemId="10" renderActions={renderActions} /></QueryClientProvider>);
    expect(renderActions).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('button', { name: 'Deliver again' })).toBeInTheDocument();
    await act(async () => { read.resolve({ data: { closed: false, canReopen: true, executions: [] } }); });
    await waitFor(() => expect(renderActions).toHaveBeenLastCalledWith({
      label: 'Close delivery', danger: true, disabled: false, disabledReason: null, pending: false, invoke: expect.any(Function),
    }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});

describe('delivery switch state machine', () => {
  it('cancels without a write, closes once, and follows the server readback before reopening', async () => {
    let state = { closed: false, canReopen: true, executions: [] as unknown[] };
    vi.mocked(apiClient.get).mockImplementation(async () => ({ data: state }));
    const writes: Pending<{ data: unknown }>[] = [];
    vi.mocked(apiClient.post).mockImplementation(() => {
      const write = pending<{ data: unknown }>();
      writes.push(write);
      return write.promise as never;
    });
    const { renderActions } = renderDelivery();

    const cancelled = await requestDeliveryAction();
    await userEvent.click(within(cancelled).getByRole('button', { name: /^Back$/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient.post).not.toHaveBeenCalled();

    const closing = await requestDeliveryAction();
    const confirm = within(closing).getByRole('button', { name: 'Close delivery' });
    act(() => { fireEvent.click(confirm); fireEvent.click(confirm); });
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(renderActions).toHaveBeenLastCalledWith(expect.objectContaining({ label: 'Close delivery', pending: true })));
    await userEvent.click(confirm);
    expect(apiClient.post).toHaveBeenCalledTimes(1);

    state = { closed: true, canReopen: true, executions: [] };
    await act(async () => { writes[0].resolve({ data: {} }); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const reopenedMenu = await openDeliveryMenu('Reopen delivery');
    expect(menuItem(reopenedMenu, 'Reopen delivery')).toHaveAttribute('aria-disabled', 'false');
    await userEvent.click(menuItem(reopenedMenu, 'Reopen delivery'));
    const reopening = await screen.findByRole('dialog', { name: 'Reopen delivery' });
    await userEvent.click(within(reopening).getByRole('button', { name: 'Reopen delivery' }));
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(apiClient.post).toHaveBeenLastCalledWith('/api/workitems/10/recovery', { action: 'reopen', dispatchId: undefined, force: false });

    state = { closed: false, canReopen: true, executions: [] };
    await act(async () => { writes[1].resolve({ data: {} }); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const openMenu = await openDeliveryMenu();
    expect(menuItem(openMenu, 'Close delivery')).toHaveAttribute('aria-disabled', 'false');
    expect(within(openMenu).queryByText('Reopen delivery')).not.toBeInTheDocument();
    expect(apiClient.post).toHaveBeenCalledTimes(2);
  });

  it('keeps reopen disabled while runs are unconfirmed and exposes the reason to keyboard focus', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { closed: true, canReopen: false, executions: [] } });
    renderDelivery();
    const menu = await openDeliveryMenu('Reopen delivery');
    const reopen = menuItem(menu, 'Reopen delivery');
    expect(reopen).toHaveAttribute('aria-disabled', 'true');
    const hint = within(menu).getByLabelText('End the unfinished cancellation first');
    expect(hint.tagName).toBe('SPAN');
    expect(hint).toHaveAttribute('tabindex', '0');
    act(() => { hint.focus(); });
    expect(hint).toHaveFocus();
    expect(await screen.findByRole('tooltip', { name: 'End the unfinished cancellation first' })).toBeInTheDocument();
    await userEvent.click(hint);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('preserves a focusable disabled-reopen reason for the standalone button too', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { closed: true, canReopen: false, executions: [] } });
    render(<QueryClientProvider client={newClient()}><RecoveryControls workitemId="10" /></QueryClientProvider>);
    const reopen = await screen.findByRole('button', { name: 'Reopen delivery' });
    expect(reopen).toBeDisabled();
    const hint = screen.getByLabelText('End the unfinished cancellation first');
    expect(hint.tagName).toBe('SPAN');
    expect(hint).toHaveAttribute('tabindex', '0');
    act(() => { hint.focus(); });
    expect(hint).toHaveFocus();
    expect(await screen.findByRole('tooltip', { name: 'End the unfinished cancellation first' })).toBeInTheDocument();
    await userEvent.click(reopen);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('reports a rejected write without claiming the delivery closed', async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { closed: false, canReopen: true, executions: [] } });
    const write = pending<{ data: unknown }>();
    vi.mocked(apiClient.post).mockReturnValue(write.promise as never);
    const error = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    const success = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    renderDelivery();
    const dialog = await requestDeliveryAction();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close delivery' }));
    await act(async () => { write.reject(new Error('Close delivery failed')); });
    await waitFor(() => expect(error).toHaveBeenCalledWith('Close delivery failed'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(success).not.toHaveBeenCalled();
    const menu = await openDeliveryMenu();
    expect(menuItem(menu, 'Close delivery')).toHaveAttribute('aria-disabled', 'false');
    expect(within(menu).queryByText('Reopen delivery')).not.toBeInTheDocument();
  });

  it('keeps the open state until the post-close readback arrives', async () => {
    let gets = 0;
    const readback = pending<{ data: unknown }>();
    vi.mocked(apiClient.get).mockImplementation(async () => {
      gets += 1;
      if (gets === 2) return readback.promise;
      return { data: { closed: false, canReopen: true, executions: [] } };
    });
    const write = pending<{ data: unknown }>();
    vi.mocked(apiClient.post).mockReturnValue(write.promise as never);
    const { renderActions } = renderDelivery();
    const dialog = await requestDeliveryAction();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close delivery' }));
    await act(async () => { write.resolve({ data: {} }); });
    await waitFor(() => expect(gets).toBeGreaterThanOrEqual(2));
    // Write succeeded but the readback has not arrived: do not offer reopen early; the dialog is still submitting.
    await waitFor(() => expect(renderActions).toHaveBeenLastCalledWith(expect.objectContaining({ label: 'Close delivery', pending: true })));
    expect(screen.queryByText('Reopen delivery')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    await act(async () => { readback.resolve({ data: { closed: true, canReopen: true, executions: [] } }); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(menuItem(await openDeliveryMenu('Reopen delivery'), 'Reopen delivery')).toHaveAttribute('aria-disabled', 'false');
  });

  it('never reuses one workitem delivery state on another workitem', async () => {
    const read = pending<{ data: unknown }>();
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => url.includes('/11/')
      ? read.promise : { data: { closed: false, canReopen: true, executions: [] } });
    const { view, rerender } = renderDelivery();
    const menu = await openDeliveryMenu();
    expect(menuItem(menu, 'Close delivery')).toBeInTheDocument();
    rerender(view('11'));
    await waitFor(() => expect(within(menu).queryByText('Close delivery')).not.toBeInTheDocument());
    expect(within(menu).queryByText('Reopen delivery')).not.toBeInTheDocument();
    await act(async () => { read.resolve({ data: { closed: true, canReopen: true, executions: [] } }); });
    await within(menu).findByText('Reopen delivery');
    expect(within(menu).queryByText('Close delivery')).not.toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledWith('/api/workitems/11/recovery');
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('shows a load failure instead of guessing the delivery state and retains all primary actions', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error('network'));
    const start = vi.fn();
    renderDelivery(start);
    expect(await screen.findByText('Could not load delivery recovery status. Refresh and try again.')).toBeInTheDocument();
    const bar = screen.getByTestId('workitem-action-bar');
    expect(within(bar).getByRole('button', { name: 'Change status' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Watch work item' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Add comment' })).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: 'Deliver again' }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('delivery-toggle')).not.toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: 'More work item actions' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByText('Close delivery')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Reopen delivery')).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'Delete work item' })).toBeInTheDocument();
    expect(apiClient.get).toHaveBeenCalledTimes(1);
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});

describe('delivery recovery permission boundary', () => {
  it.each([false, true])('retains the menu entry but denies read-only confirmation writes when closed=%s', async (closed) => {
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    show(closed, 'SUCCEEDED');
    const label = closed ? 'Reopen delivery' : 'Close delivery';
    const dialog = await requestDeliveryAction(label);
    await userEvent.click(within(dialog).getByRole('button', { name: label }));
    expect(await screen.findByText('Current access: Read-only access. Recover or close delivery requires Read and write access.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(menuItem(await openDeliveryMenu(label), label)).toHaveAttribute('aria-disabled', 'false');
  });

  it('rechecks current permissions when a confirmation opened with write access is submitted', async () => {
    show(false, 'SUCCEEDED');
    const dialog = await requestDeliveryAction();
    act(() => { useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY'); });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close delivery' }));
    expect(await screen.findByText('Current access: Read-only access. Recover or close delivery requires Read and write access.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
