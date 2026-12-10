import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RepoScanRenderer } from './RepoScanRenderer';
import type { RepoScanResult } from '@/shared/types/ai';

const base: RepoScanResult = {
  purpose: 'Order service',
  keyBusiness: ['Place order'],
  upstreams: [],
  downstreams: [],
  summaryMd: '# Conclusion',
};

describe('RepoScanRenderer', () => {
  it('renders purpose and summary values', () => {
    render(<RepoScanRenderer value={base} onChange={() => {}} />);
    expect(screen.getByDisplayValue('Order service')).toBeInTheDocument();
    expect(screen.getByDisplayValue('# Conclusion')).toBeInTheDocument();
    expect(screen.getByText('Place order')).toBeInTheDocument();
  });

  it('emits updated purpose on edit', async () => {
    const onChange = vi.fn();
    render(<RepoScanRenderer value={base} onChange={onChange} />);
    const input = screen.getByDisplayValue('Order service');
    await userEvent.type(input, 'X');
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ purpose: 'Order serviceX' }),
    );
  });

  it('adds a keyBusiness tag', async () => {
    const onChange = vi.fn();
    render(<RepoScanRenderer value={base} onChange={onChange} />);
    await userEvent.click(screen.getByText('+ Key business areas'));
    const tagInput = screen.getByRole('textbox', { name: /Add Key business areas/ });
    await userEvent.type(tagInput, 'Payment{enter}');
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ keyBusiness: ['Place order', 'Payment'] }),
    );
  });

  it('disables inputs when disabled', () => {
    render(<RepoScanRenderer value={base} onChange={() => {}} disabled />);
    expect(screen.getByDisplayValue('Order service')).toBeDisabled();
  });
});
