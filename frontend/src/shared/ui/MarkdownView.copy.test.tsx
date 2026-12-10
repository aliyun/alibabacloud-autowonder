import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import { MarkdownView } from './MarkdownView';

vi.mock('@/shared/lib/clipboard', () => ({ copyTextToClipboard: vi.fn() }));

describe('MarkdownView block copy', () => {
  beforeEach(() => {
    vi.mocked(copyTextToClipboard).mockReset();
    vi.spyOn(message, 'success').mockImplementation(() => (() => {}) as ReturnType<typeof message.success>);
    vi.spyOn(message, 'error').mockImplementation(() => (() => {}) as ReturnType<typeof message.error>);
  });

  it('copies only the complete template body, preserving whitespace and special characters', async () => {
    const template = '1. Repository info\nAddress: <repo> & branch\n\n2. Test environment deployment\n  Command: npm run build';
    vi.mocked(copyTextToClipboard).mockResolvedValue(true);
    render(<MarkdownView copyCodeBlocks content={`Fill in the following template:\n\n\`\`\`text\n${template}\n\`\`\`\n\nSend it once completed.`} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith(template));
    expect(message.success).toHaveBeenCalledWith('Plain text copied');
  });

  it('reports clipboard failure without reporting success', async () => {
    vi.mocked(copyTextToClipboard).mockResolvedValue(false);
    render(<MarkdownView copyCodeBlocks content={'```text\nTemplate\n```'} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(message.error).toHaveBeenCalledWith("Could not copy. Check your browser's clipboard permissions."));
    expect(message.success).not.toHaveBeenCalled();
  });

  it('leaves other Markdown callers and inline code unchanged', () => {
    const { rerender } = render(<MarkdownView content={'```text\nTemplate\n```'} />);
    expect(screen.queryByRole('button', { name: 'Copy content' })).not.toBeInTheDocument();
    rerender(<MarkdownView copyCodeBlocks content={'Fill in `repository info`'} />);
    expect(screen.queryByRole('button', { name: 'Copy content' })).not.toBeInTheDocument();
  });

  it('copies each block independently and leaves raw HTML preformatted content alone', async () => {
    vi.mocked(copyTextToClipboard).mockResolvedValue(true);
    render(<MarkdownView copyCodeBlocks content={'```text\nTemplate one\n```\n\n```text\nTemplate two\n```\n\n<pre><span>Raw <strong>HTML</strong></span></pre>'} />);
    const buttons = screen.getAllByRole('button', { name: 'Copy content' });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenLastCalledWith('Template two'));
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(copyTextToClipboard).toHaveBeenLastCalledWith('Template one'));
  });
});
