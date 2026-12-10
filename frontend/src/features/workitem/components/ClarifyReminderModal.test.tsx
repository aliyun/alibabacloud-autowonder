import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClarifyReminderModal } from './ClarifyReminderModal';

type ModalProps = Partial<Parameters<typeof ClarifyReminderModal>[0]>;

function renderModal(props: ModalProps = {}) {
  const onConfirm = vi.fn();
  const onSkip = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <ClarifyReminderModal open onConfirm={onConfirm} onSkip={onSkip} onClose={onClose} {...props} />,
  );
  return { ...view, onConfirm, onSkip, onClose };
}

/** antd Modal renders into a portal on body, which container cannot reach; the close icon must be found via baseElement. */
function clickCloseIcon(baseElement: HTMLElement) {
  const closeIcon = baseElement.querySelector('.ant-modal-close');
  expect(closeIcon).not.toBeNull();
  return userEvent.click(closeIcon as Element);
}

/** antd's autoInsertSpace only inserts a space between two CJK characters; the label is now the English "Skip", so match it directly. */
const SKIP_BUTTON = /^Skip$/;
const CONFIRM_BUTTON = 'Continue to clarification';
/** Use a partial-match accessible name: pins it as the checkbox without depending on the full label wording. */
const REMEMBER_CHECKBOX = { name: /Remember my choice/ };

function rememberCheckbox() {
  return screen.getByRole('checkbox', REMEMBER_CHECKBOX);
}

describe('ClarifyReminderModal', () => {
  it('renders nothing while closed', () => {
    render(
      <ClarifyReminderModal open={false} onConfirm={vi.fn()} onSkip={vi.fn()} onClose={vi.fn()} />,
    );

    expect(screen.queryByText('Complete requirement clarification first')).toBeNull();
    expect(screen.queryByRole('button', { name: SKIP_BUTTON })).toBeNull();
    expect(screen.queryByRole('checkbox', REMEMBER_CHECKBOX)).toBeNull();
  });

  it('suggests finishing clarification and offers both skip and confirm', () => {
    renderModal();

    expect(screen.getByText('Complete requirement clarification first')).toBeInTheDocument();
    expect(screen.getByText(/Complete AI requirement clarification first to improve delivery quality/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SKIP_BUTTON })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CONFIRM_BUTTON })).toBeInTheDocument();
  });

  it('offers an unticked do-not-remind-again opt-out (work item 54819)', () => {
    renderModal();

    // Unchecked by default: noise reduction is the user's active choice; we must not decide for them to never be reminded again
    expect(rememberCheckbox()).toBeInTheDocument();
    expect(rememberCheckbox()).toHaveAccessibleName('Remember my choice and do not remind me again');
    expect(rememberCheckbox()).not.toBeChecked();
  });

  it('goes to clarification on confirm without touching the other two paths', async () => {
    const { onConfirm, onSkip, onClose } = renderModal();

    await userEvent.click(screen.getByRole('button', { name: CONFIRM_BUTTON }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(false);
    expect(onSkip).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('hands over to the original start-delivery flow on skip', async () => {
    const { onSkip, onConfirm, onClose } = renderModal();

    await userEvent.click(screen.getByRole('button', { name: SKIP_BUTTON }));

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('only dismisses itself through the close icon, never skipping into delivery', async () => {
    const { baseElement, onClose, onSkip, onConfirm } = renderModal();

    await clickCloseIcon(baseElement);

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('reports the opt-out on skip so the caller can persist it', async () => {
    const { onSkip, onConfirm } = renderModal();

    await userEvent.click(rememberCheckbox());
    expect(rememberCheckbox()).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: SKIP_BUTTON }));

    expect(onSkip).toHaveBeenCalledWith(true);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('reports the opt-out on confirm so the caller can persist it', async () => {
    const { onConfirm, onSkip } = renderModal();

    await userEvent.click(rememberCheckbox());
    await userEvent.click(screen.getByRole('button', { name: CONFIRM_BUTTON }));

    expect(onConfirm).toHaveBeenCalledWith(true);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('lets the opt-out be unticked again before choosing', async () => {
    const { onSkip } = renderModal();

    await userEvent.click(rememberCheckbox());
    await userEvent.click(rememberCheckbox());
    expect(rememberCheckbox()).not.toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: SKIP_BUTTON }));

    expect(onSkip).toHaveBeenCalledWith(false);
  });

  it('does not carry the opt-out through the close icon', async () => {
    const { baseElement, onClose, onSkip, onConfirm } = renderModal();

    await userEvent.click(rememberCheckbox());
    await clickCloseIcon(baseElement);

    // The close icon only means "I'm not deciding yet"; even a checked box must not be reported as a decision
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('starts unticked again when the reminder is reopened', async () => {
    const onConfirm = vi.fn();
    const onSkip = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <ClarifyReminderModal open onConfirm={onConfirm} onSkip={onSkip} onClose={onClose} />,
    );

    await userEvent.click(rememberCheckbox());
    expect(rememberCheckbox()).toBeChecked();

    rerender(<ClarifyReminderModal open={false} onConfirm={onConfirm} onSkip={onSkip} onClose={onClose} />);
    rerender(<ClarifyReminderModal open onConfirm={onConfirm} onSkip={onSkip} onClose={onClose} />);

    // Last time the user exited via the close icon, so the preference was not persisted; reopening must not keep the checked state and mislead the user
    expect(rememberCheckbox()).not.toBeChecked();
    expect(onSkip).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
