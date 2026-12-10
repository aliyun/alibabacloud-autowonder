import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChiefGuidedSetup, type ChiefGuidedSetupProps } from './ChiefGuidedSetup';
import * as api from './api';
import { buildExecutorLaunchCommand, type ExecutorLaunchCommandVO } from '@/features/executor/api';
import { copyTextToClipboard } from '@/shared/lib/clipboard';

vi.mock('./api');
vi.mock('@/features/executor/api');
vi.mock('@/shared/lib/clipboard');

const launchCommand: ExecutorLaunchCommandVO = {
  executorId: 20,
  clientKind: 'QODER_CLI',
  provider: 'qoder',
  memoryMode: 'platform',
  model: null,
  reasoningEffort: null,
  contextWindow: null,
  wsUrl: 'ws://localhost',
  runtimeVersion: '1.0.0',
  os: 'posix',
  debug: false,
  shell: null,
  command: 'launch-cmd',
};

const baseSetup: api.SetupStatus = {
  agentId: 10,
  executorId: 20,
  agentConfigured: true,
  skillsConfigured: true,
  executorConfigured: true,
  launchConfigured: true,
  ready: false,
  missingSkills: [],
};

function renderGuided(overrides: Partial<ChiefGuidedSetupProps> = {}) {
  const handlers = {
    onClientKindChange: vi.fn(),
    onOsChange: vi.fn(),
    onCommandChange: vi.fn(),
    onAdvance: vi.fn(),
    onCheckStatus: vi.fn(),
    onResetWait: vi.fn(),
  };
  const props: ChiefGuidedSetupProps = {
    setup: baseSetup,
    substep: 0,
    clientKind: 'QODER_CLI',
    os: 'posix',
    command: null,
    waitExpired: false,
    ...handlers,
    ...overrides,
  };
  return { ...render(<ChiefGuidedSetup {...props} />), handlers };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('ChiefGuidedSetup', () => {
  it('completes setup, generates, and copies in one click', async () => {
    vi.mocked(api.completeSetup).mockResolvedValue({ ...baseSetup, executorConfigured: true });
    vi.mocked(buildExecutorLaunchCommand).mockResolvedValue(launchCommand);
    vi.mocked(copyTextToClipboard).mockResolvedValue(true);
    const { handlers } = renderGuided({ setup: { ...baseSetup, executorConfigured: false } });
    const user = userEvent.setup();

    expect(screen.getByRole('radio', { name: 'Qoder' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Qoder CN' })).toBeInTheDocument();
    expect(screen.getByText('Generate and copy command')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));

    await waitFor(() => expect(api.completeSetup).toHaveBeenCalledWith('QODER_CLI'));
    expect(buildExecutorLaunchCommand).toHaveBeenCalledWith(20, { os: 'posix' });
    expect(handlers.onCommandChange).toHaveBeenCalledWith('launch-cmd');
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith('launch-cmd'));
    expect(handlers.onAdvance).toHaveBeenCalledTimes(1);
  });

  it('reuses an existing executor and skips the first substep', async () => {
    const { handlers } = renderGuided();

    await waitFor(() => expect(handlers.onAdvance).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('radio', { name: 'Qoder' })).toBeDisabled();
  });

  it('changing the host OS updates the segmented control', () => {
    const { handlers } = renderGuided({ setup: { ...baseSetup, executorConfigured: false } });

    fireEvent.click(screen.getByText('Windows'));
    expect(handlers.onOsChange).toHaveBeenCalledWith('windows');
  });

  it('stays on the step with the error when completing setup fails', async () => {
    vi.mocked(api.completeSetup).mockRejectedValue(new Error('draft requires review'));
    const { handlers } = renderGuided({ setup: { ...baseSetup, executorConfigured: false } });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));

    expect(await screen.findByText('draft requires review')).toBeInTheDocument();
    expect(buildExecutorLaunchCommand).not.toHaveBeenCalled();
    expect(handlers.onAdvance).not.toHaveBeenCalled();
  });

  it('falls back to the localized failure message for non-Error rejections', async () => {
    vi.mocked(buildExecutorLaunchCommand).mockRejectedValue('offline');
    const { handlers } = renderGuided({ command: 'launch-cmd' });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));

    expect(await screen.findByText('The action did not succeed. Retry; you stay on this step.')).toBeInTheDocument();
    expect(handlers.onAdvance).not.toHaveBeenCalled();
  });

  it('reports a failure instead of generating without an executor', async () => {
    vi.mocked(api.completeSetup).mockResolvedValue({ ...baseSetup, executorId: null, executorConfigured: true });
    const { handlers } = renderGuided({ setup: { ...baseSetup, executorId: null, executorConfigured: false } });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));

    expect(await screen.findByText('The action did not succeed. Retry; you stay on this step.')).toBeInTheDocument();
    expect(buildExecutorLaunchCommand).not.toHaveBeenCalled();
    expect(handlers.onAdvance).not.toHaveBeenCalled();
  });

  it('offers a manual copy path when the clipboard write fails', async () => {
    vi.mocked(buildExecutorLaunchCommand).mockResolvedValue(launchCommand);
    vi.mocked(copyTextToClipboard).mockResolvedValue(false);
    const { handlers } = renderGuided({ command: 'launch-cmd' });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Copy command' }));

    expect(await screen.findByText('Copy failed. Select the text above and copy it manually.')).toBeInTheDocument();
    expect(handlers.onAdvance).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Copied manually' }));
    expect(handlers.onAdvance).toHaveBeenCalledTimes(1);
  });

  it('marks the command as copied after a successful copy', async () => {
    vi.mocked(copyTextToClipboard).mockResolvedValue(true);
    renderGuided({ command: 'launch-cmd' });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Copy command' }));

    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(screen.getByText('Waiting to be pasted')).toBeInTheDocument();
  });

  it('waits online with the command, status, and a manual check', async () => {
    const { handlers } = renderGuided({ substep: 1, command: 'launch-cmd' });
    const user = userEvent.setup();

    expect(screen.getByText('Launch command (macOS / Linux)')).toBeInTheDocument();
    expect(screen.getByText('launch-cmd')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Checking for the executor');
    await user.click(screen.getByRole('button', { name: 'Check manually' }));

    expect(handlers.onCheckStatus).toHaveBeenCalledTimes(1);
    expect(handlers.onAdvance).not.toHaveBeenCalled();
    expect(screen.queryByText(/The executor is not online yet/)).not.toBeInTheDocument();
  });

  it('regenerates a missing command in the waiting substep without advancing', async () => {
    vi.mocked(buildExecutorLaunchCommand).mockResolvedValue(launchCommand);
    vi.mocked(copyTextToClipboard).mockResolvedValue(true);
    const { handlers } = renderGuided({ substep: 1, command: null });
    const user = userEvent.setup();

    expect(screen.getByText('A configured executor is offline. Regenerate the launch command and restart it on the machine that runs the executor.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'macOS / Linux' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Generate and copy command' }));

    await waitFor(() => expect(handlers.onCommandChange).toHaveBeenCalledWith('launch-cmd'));
    expect(buildExecutorLaunchCommand).toHaveBeenCalledWith(20, { os: 'posix' });
    expect(copyTextToClipboard).toHaveBeenCalledWith('launch-cmd');
    expect(handlers.onAdvance).not.toHaveBeenCalled();
  });

  it('shows the timeout notice and resets the wait window', async () => {
    const { handlers, rerender } = renderGuided({ substep: 1, command: 'launch-cmd', waitExpired: true });
    expect(screen.getByRole('status')).toHaveTextContent('Automatic checks paused');
    const user = userEvent.setup();

    expect(screen.getByText(/The executor is not online yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Retry/ }));
    expect(handlers.onResetWait).toHaveBeenCalledTimes(1);

    act(() => {
      rerender(<ChiefGuidedSetup
        setup={baseSetup}
        substep={1}
        clientKind="QODER_CLI"
        os="posix"
        command="launch-cmd"
        waitExpired={false}
        {...handlers}
      />);
    });
    expect(screen.queryByText(/The executor is not online yet/)).not.toBeInTheDocument();
  });
});
