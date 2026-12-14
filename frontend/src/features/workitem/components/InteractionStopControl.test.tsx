import { Modal } from 'antd';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InteractionStopControl } from './InteractionStopControl';
import type { CommentInteraction } from '@/shared/types/workitem';

const interaction: CommentInteraction = {
  guidanceId: 9,
  dispatchId: 91,
  targetAgentId: 40013,
  targetAgentName: 'AW Full-stack Development',
  status: 'DELIVERED',
  executionStatus: 'RUNNING',
  controlEligible: true,
  control: { end: { allowed: true }, forceEnd: { allowed: false } },
};

function renderControl(overrides: Partial<CommentInteraction> = {}, props: Partial<Parameters<typeof InteractionStopControl>[0]> = {}) {
  const onAction = vi.fn().mockResolvedValue(undefined);
  const onRefresh = vi.fn();
  const view = render(<InteractionStopControl interaction={{ ...interaction, ...overrides }} onAction={onAction} onRefresh={onRefresh} {...props} />);
  return { onAction, onRefresh, container: view.container };
}

describe('comment interaction stop control', () => {
  afterEach(() => { Modal.destroyAll(); cleanup(); });

  it('renders an icon-only end control with an accessible name', () => {
    const { container } = renderControl();

    const button = within(container).getByRole('button', { name: 'End this execution' });
    expect(button.textContent).toBe('');
    expect(within(container).queryByRole('button', { name: 'Force end' })).not.toBeInTheDocument();
    expect(within(container).queryByRole('button', { name: /Pause|Continue/ })).not.toBeInTheDocument();
  });

  it('confirms with the execution id and only sends the request on confirm', async () => {
    const { onAction, container } = renderControl();

    await userEvent.click(within(container).getByRole('button', { name: 'End this execution' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText('End execution #91?').length).toBeGreaterThan(0);
    expect(dialog.textContent).not.toContain('AW Full-stack Development');
    expect(dialog.textContent).not.toContain('Comment #');

    // The modal cancel button uses the app-provided "Back" label.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onAction).not.toHaveBeenCalled();

    await userEvent.click(within(container).getByRole('button', { name: 'End this execution' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'End this execution' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('end'));
  });

  it('offers force end once the cancel request is pending', async () => {
    const { onAction, container } = renderControl({
      status: 'DELIVERED',
      executionStatus: 'PAUSING',
      cancelRequested: true,
      control: { end: { allowed: false, reasonKey: 'delivery.controlReason.cancelling' }, forceEnd: { allowed: true } },
    });

    await userEvent.click(within(container).getByRole('button', { name: 'Force end' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByText('Force end execution #91?').length).toBeGreaterThan(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Force end' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledWith('forceEnd'));
  });

  it('stays hidden without a dispatch binding or a server capability', () => {
    const withoutDispatch = renderControl({ dispatchId: undefined });
    expect(within(withoutDispatch.container).queryByRole('button')).not.toBeInTheDocument();
    cleanup();
    const withoutCapability = renderControl({ control: { end: { allowed: false }, forceEnd: { allowed: false } } });
    expect(within(withoutCapability.container).queryByRole('button')).not.toBeInTheDocument();
  });

  it('marks the pending action as busy', () => {
    const { container } = renderControl({}, { pending: 'end' });
    expect(within(container).getByRole('button', { name: 'End this execution' }).className).toContain('ant-btn-loading');
  });

  it('reports a failed request locally and refreshes the card on demand', async () => {
    const onAction = vi.fn().mockRejectedValue(new Error('Execution state has changed'));
    const onRefresh = vi.fn();
    const { container } = render(<InteractionStopControl interaction={interaction} onAction={onAction} onRefresh={onRefresh} />);

    await userEvent.click(within(container).getByRole('button', { name: 'End this execution' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'End this execution' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The end request failed');
    await userEvent.click(within(container).getByRole('button', { name: 'Refresh status' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });
});
