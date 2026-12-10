import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryImportRenderer } from './MemoryImportRenderer';
import type { MemoryImportResult } from '@/shared/types/ai';

const base: MemoryImportResult = {
  items: [
    { type: '项目知识', title: 'Build method', contentMd: 'Use maven' },
    { type: '避坑', title: 'Do not change the config', contentMd: 'It will blow up' },
  ],
};

describe('MemoryImportRenderer', () => {
  it('renders each item title', () => {
    render(<MemoryImportRenderer value={base} onChange={() => {}} />);
    expect(screen.getByDisplayValue('Build method')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Do not change the config')).toBeInTheDocument();
  });

  it('discarding an item removes it from onChange output', async () => {
    const onChange = vi.fn();
    render(<MemoryImportRenderer value={base} onChange={onChange} />);
    const discardButtons = screen.getAllByRole('button', { name: /Discard/ });
    await userEvent.click(discardButtons[0]);
    expect(onChange).toHaveBeenLastCalledWith({
      items: [{ type: '避坑', title: 'Do not change the config', contentMd: 'It will blow up' }],
    });
  });

  it('edits a title', async () => {
    const onChange = vi.fn();
    render(<MemoryImportRenderer value={base} onChange={onChange} />);
    const input = screen.getByDisplayValue('Build method');
    await userEvent.type(input, '!');
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([
          expect.objectContaining({ title: 'Build method!' }),
        ]),
      }),
    );
  });
});
