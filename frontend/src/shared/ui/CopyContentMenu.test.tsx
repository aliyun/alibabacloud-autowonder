import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { CopyContentMenu } from './CopyContentMenu';
import { copyTextToClipboard } from '@/shared/lib/clipboard';

vi.mock('@/shared/lib/clipboard', () => ({
  copyTextToClipboard: vi.fn(),
}));

const copyMock = vi.mocked(copyTextToClipboard);

describe('CopyContentMenu', () => {
  beforeEach(() => {
    copyMock.mockReset();
    copyMock.mockResolvedValue(true);
  });

  it('renders nothing for empty content', () => {
    const { container } = render(<CopyContentMenu contentMd={'   \n '} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing instead of crashing when contentMd is null', () => {
    const { container } = render(<CopyContentMenu contentMd={null} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing instead of crashing when contentMd is undefined', () => {
    const { container } = render(<CopyContentMenu contentMd={undefined} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('copies the raw markdown unchanged', async () => {
    const md = '# Title\n\n**emphasis** and [link](https://example.com)';
    render(<CopyContentMenu contentMd={md} />);
    expect(screen.queryAllByRole('img')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await userEvent.click(await screen.findByText('Copy original Markdown'));

    expect(copyMock).toHaveBeenCalledWith(md);
  });

  it('copies readable plain text derived from the parsed markdown', async () => {
    render(<CopyContentMenu contentMd={'# Title\n- A'} />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await userEvent.click(await screen.findByText('Copy plain text'));

    expect(copyMock).toHaveBeenCalledWith('Title\n\n- A');
  });

  it('reports success through antd message', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => ({}) as never);
    render(<CopyContentMenu contentMd="Content" />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await userEvent.click(await screen.findByText('Copy original Markdown'));

    expect(successSpy).toHaveBeenCalled();
    successSpy.mockRestore();
  });

  it('reports failure when the clipboard write fails', async () => {
    copyMock.mockResolvedValue(false);
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => ({}) as never);
    render(<CopyContentMenu contentMd="Content" />);

    await userEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await userEvent.click(await screen.findByText('Copy original Markdown'));

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
