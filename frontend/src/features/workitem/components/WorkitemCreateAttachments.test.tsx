import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkitemCreateAttachments, appendCreateAttachments } from './WorkitemCreateAttachments';

function file(name: string, size = 4): File {
  return new File([new Uint8Array(size)], name, { type: 'text/plain' });
}

describe('appendCreateAttachments', () => {
  it('appends new files without mutating the current selection', () => {
    const current = [file('a.txt')];
    const result = appendCreateAttachments(current, [file('b.txt')]);

    expect(result.error).toBeUndefined();
    expect(result.files.map((item) => item.name)).toEqual(['a.txt', 'b.txt']);
    expect(current.map((item) => item.name)).toEqual(['a.txt']);
  });

  it('ignores an empty selection', () => {
    const current = [file('a.txt')];
    expect(appendCreateAttachments(current, [])).toEqual({ files: current });
  });

  it('rejects a duplicate file name and keeps the selection unchanged', () => {
    const current = [file('a.txt')];
    const result = appendCreateAttachments(current, [file('A.TXT')]);

    expect(result.error).toBe('An attachment named A.TXT already exists.');
    expect(result.files).toBe(current);
  });

  it('rejects a selection that would exceed the attachment count limit', () => {
    const current = Array.from({ length: 10 }, (_, index) => file(`file-${index}.txt`));
    const result = appendCreateAttachments(current, [file('extra.txt')]);

    expect(result.error).toBe('Upload up to 10 requirement and design attachments.');
    expect(result.files).toBe(current);
  });
});

describe('WorkitemCreateAttachments', () => {
  it('renders the picker hint and forwards the picked files', () => {
    const onAdd = vi.fn();
    const onRemove = vi.fn();
    render(<WorkitemCreateAttachments files={[]} onAdd={onAdd} onRemove={onRemove} />);

    expect(screen.getByText('Paste screenshots or choose files; up to 5 MB each, 10 files and 20 MB total.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove attachment note.txt' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('workitem-create-file-input'), {
      target: { files: [file('note.txt')] },
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect((onAdd.mock.calls[0][0] as File[]).map((item) => item.name)).toEqual(['note.txt']);
  });

  it('keeps the native file input hidden so the button is the only attach control', () => {
    render(<WorkitemCreateAttachments files={[]} onAdd={vi.fn()} onRemove={vi.fn()} />);

    // antd Form's `.ant-form input[type="file"] { display: block }` overrides hidden, so an inline style fallback is required.
    expect(screen.getByTestId('workitem-create-file-input')).toHaveStyle({ display: 'none' });
    // The button's accessible name includes the icon (paper-clip Add files or images); match by text fragment.
    expect(screen.getAllByRole('button', { name: /Add files or images/ })).toHaveLength(1);
  });

  it('does not report an empty file selection', () => {
    const onAdd = vi.fn();
    render(<WorkitemCreateAttachments files={[]} onAdd={onAdd} onRemove={vi.fn()} />);

    fireEvent.change(screen.getByTestId('workitem-create-file-input'), { target: { files: [] } });

    expect(onAdd).not.toHaveBeenCalled();
  });

  it('opens the file picker from the button and removes a selected file', async () => {
    const onRemove = vi.fn();
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    render(<WorkitemCreateAttachments files={[file('note.txt')]} onAdd={vi.fn()} onRemove={onRemove} />);

    expect(screen.getByText('note.txt')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Add files or images/ }));
    expect(clickSpy).toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Remove attachment note.txt' }));
    expect(onRemove).toHaveBeenCalledWith(0);

    clickSpy.mockRestore();
  });

  it('shows compact chips with size, full-name title and the selection count', () => {
    const { container } = render(
      <WorkitemCreateAttachments
        files={[file('note.txt', 2048), file('b.txt')]}
        onAdd={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByText('2 / 10 selected')).toBeInTheDocument();
    const chips = container.querySelectorAll('.aw-file-chip');
    expect(chips).toHaveLength(2);
    const name = screen.getByText('note.txt');
    expect(name).toHaveAttribute('title', 'note.txt');
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(screen.getByText('4 B')).toBeInTheDocument();
  });

  it('hides the count when nothing is selected', () => {
    render(<WorkitemCreateAttachments files={[]} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.queryByText(/selected/)).not.toBeInTheDocument();
  });

  it('replaces the quota hint with an inline alert when validation fails', () => {
    render(
      <WorkitemCreateAttachments
        files={[file('a.txt')]}
        error="An attachment named A.TXT already exists."
        onAdd={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('An attachment named A.TXT already exists.');
    expect(screen.queryByText('Paste screenshots or choose files; up to 5 MB each, 10 files and 20 MB total.')).not.toBeInTheDocument();
    expect(screen.getByText('a.txt')).toBeInTheDocument();
  });
});
