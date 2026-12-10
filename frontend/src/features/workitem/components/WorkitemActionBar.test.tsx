import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkitemActionBar } from './WorkitemActionBar';

const base = { workType: 'REQ', statusName: 'In Development', priority: 1 };

describe('WorkitemActionBar watch toggle', () => {
  it('shows an unwatched "Watch" entry when the user is not watching', () => {
    render(<WorkitemActionBar {...base} watched={false} />);

    const button = screen.getByTestId('workitem-watch-toggle');
    expect(button).toBeInTheDocument();
    expect(button).toHaveAccessibleName('Watch work item');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button).toHaveTextContent('Watch');
  });

  it('shows a watched "Watching" state when the user is already watching', () => {
    render(<WorkitemActionBar {...base} watched />);

    const button = screen.getByTestId('workitem-watch-toggle');
    expect(button).toHaveAccessibleName('Unwatch work item');
    expect(button).toHaveAttribute('aria-pressed', 'true');
  });

  it('calls onToggleWatch when the watch button is clicked', async () => {
    const onToggleWatch = vi.fn();
    render(<WorkitemActionBar {...base} watched={false} onToggleWatch={onToggleWatch} />);

    await userEvent.click(screen.getByTestId('workitem-watch-toggle'));

    expect(onToggleWatch).toHaveBeenCalledTimes(1);
  });

  it.each([0, 9])('renders the shared priority mapping on the right for %s', (priority) => {
    render(<WorkitemActionBar {...base} priority={priority} />);
    const tags = within(screen.getByTestId('workitem-action-tags'));
    expect(tags.getByText('Requirement')).toBeInTheDocument();
    expect(tags.getByText('In Development')).toBeInTheDocument();
    if (priority === 0) expect(tags.getByText('Urgent')).toBeInTheDocument();
    else expect(tags.getByText('Unknown priority')).toBeInTheDocument();
  });

  it('keeps primary actions together and puts low-frequency actions in the following menu', async () => {
    const onStartDelivery = vi.fn();
    const onAddComment = vi.fn();
    render(<WorkitemActionBar {...base} hasSdlc onStartDelivery={onStartDelivery} onAddComment={onAddComment} />);
    const primary = screen.getByRole('button', { name: 'Deliver again' }).parentElement!;
    expect(within(primary).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Deliver again', 'Change status', 'Watch', 'Add comment', '',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    expect(onAddComment).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Deliver again' }));
    expect(onStartDelivery).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'More work item actions' }));
    const menu = await screen.findByRole('menu');
    expect(menu.querySelector('button')).toBeNull();
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Reassign' }));
    expect(onStartDelivery).toHaveBeenCalledTimes(2);
  });

  it('offers start delivery as the primary action when no SDLC is bound', () => {
    render(<WorkitemActionBar {...base} />);

    expect(screen.getByRole('button', { name: 'Start delivery' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deliver again' })).not.toBeInTheDocument();
  });

  it('keeps a disabled delivery reason focusable without activating the item', async () => {
    const invoke = vi.fn();
    render(<WorkitemActionBar {...base} hasSdlc deliveryControl={{
      label: 'Reopen delivery', danger: false, disabled: true,
      disabledReason: 'End the unfinished cancellation first', pending: false, invoke,
    }} />);

    await userEvent.click(screen.getByRole('button', { name: 'More work item actions' }));
    const menu = await screen.findByRole('menu');
    const disabled = within(menu).getAllByRole('menuitem').find((item) => item.textContent?.includes('Reopen delivery'));
    const hint = disabled!.querySelector('span[tabindex="0"]') as HTMLElement;
    expect(hint).toHaveAttribute('aria-label', 'End the unfinished cancellation first');

    hint.focus();
    await userEvent.keyboard('{Enter}');

    expect(invoke).not.toHaveBeenCalled();
  });

  it('reflects the pending state while the toggle request is in flight', () => {
    render(<WorkitemActionBar {...base} watched={false} watchLoading />);

    const button = screen.getByTestId('workitem-watch-toggle');
    expect(button.querySelector('.ant-btn-loading-icon')).toBeInTheDocument();
  });
});
