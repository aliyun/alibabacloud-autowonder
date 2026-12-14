import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkitemContent } from './WorkitemContent';
import { copyTextToClipboard } from '@/shared/lib/clipboard';

vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn(),
}));

vi.mock('@/shared/auth/useAccessCommand', () => ({
  useAccessCommand: () => (_mode: string, _label: string, action: () => void) => action(),
}));

const copyMock = vi.mocked(copyTextToClipboard);

describe('WorkitemContent copy entry', () => {
  beforeEach(() => {
    copyMock.mockReset();
    copyMock.mockResolvedValue(true);
  });

  it('copies the workitem body markdown from the header entry', async () => {
    const md = '# Background\n\nBody content';
    render(<WorkitemContent title="Sample work item" contentMd={md} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await userEvent.click(await screen.findByText('Copy original Markdown'));

    expect(copyMock).toHaveBeenCalledTimes(1);
    expect(copyMock).toHaveBeenCalledWith(md);
  });

  it('copies readable plain text for the workitem body', async () => {
    render(<WorkitemContent title="Sample work item" contentMd={'# Background\n- One item'} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await userEvent.click(await screen.findByText('Copy plain text'));

    expect(copyMock).toHaveBeenCalledWith('Background\n\n- One item');
  });

  it('hides the copy entry when the body is empty', () => {
    render(<WorkitemContent title="Sample work item" contentMd="   " />);

    expect(screen.queryByRole('button', { name: 'Copy content' })).not.toBeInTheDocument();
  });

  it('hides the copy entry while editing', async () => {
    render(<WorkitemContent title="Sample work item" contentMd="# Background" />);

    await userEvent.click(screen.getByRole('button', { name: /Edit/ }));

    expect(screen.queryByRole('button', { name: 'Copy content' })).not.toBeInTheDocument();
  });
});

describe('WorkitemContent null body', () => {
  it('renders the section without crashing when contentMd is null', () => {
    render(<WorkitemContent title="Empty work item" contentMd={null} />);

    expect(screen.getByTestId('workitem-content-section')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy content' })).not.toBeInTheDocument();
  });

  it('opens the editor with an empty body when contentMd is null', async () => {
    render(<WorkitemContent title="Empty work item" contentMd={null} />);

    await userEvent.click(screen.getByRole('button', { name: /Edit/ }));

    expect(screen.getByLabelText('Work item body')).toHaveValue('');
  });

  it('saves an empty-string body when editing a null-body workitem', async () => {
    const onSave = vi.fn();
    render(<WorkitemContent title="Empty work item" contentMd={null} onSave={onSave} />);

    await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
    await userEvent.type(screen.getByLabelText('Work item title'), ' supplementary title');
    await userEvent.click(screen.getByRole('button', { name: /Save/ }));

    expect(onSave).toHaveBeenCalledWith({ title: 'Empty work item supplementary title', contentMd: '' });
  });
});

describe('WorkitemContent body overflow containment', () => {
  it('renders a long fenced code block in the body as a contained pre', () => {
    const md = [
      'On the work item detail page, the body sometimes overflowed its area to the right',
      '',
      '```',
      "MCP error -32602: Structured content does not match the tool's output schema: data/assigneeName must be string, data/assigneeDisplayName must be string",
      '```',
    ].join('\n');
    render(<WorkitemContent title="Sample work item" contentMd={md} />);

    const section = screen.getByTestId('workitem-content-section');
    const pre = section.querySelector('pre');
    expect(pre).not.toBeNull();
    // jsdom's computed style omits default values; assert the inline declarations directly
    expect(pre).toHaveStyle({ overflowX: 'auto', maxWidth: '100%' });
    expect(section).toHaveTextContent('On the work item detail page, the body sometimes overflowed its area to the right');
    expect(pre).toHaveTextContent('data/assigneeDisplayName must be string');
  });
});
