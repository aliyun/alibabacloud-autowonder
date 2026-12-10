import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { EllipsisText } from './EllipsisText';

function mockMeasurements(overflowing: boolean) {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => (overflowing ? 200 : 100) });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 100 });
}

afterEach(() => {
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
  cleanup();
});

describe('EllipsisText', () => {
  it('shows the tooltip on hover only when content overflows', async () => {
    mockMeasurements(true);
    render(<EllipsisText tooltip="Full title">Truncated title</EllipsisText>);
    fireEvent.mouseEnter(screen.getByText('Truncated title'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Full title');
  });

  it('shows the tooltip on keyboard focus when content overflows', async () => {
    mockMeasurements(true);
    render(<EllipsisText tooltip="Full title">Truncated title</EllipsisText>);
    const text = screen.getByText('Truncated title');
    expect(text).toHaveAttribute('tabindex', '0');
    fireEvent.focus(text);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Full title');
  });

  it('shows no tooltip when content fits', () => {
    mockMeasurements(false);
    render(<EllipsisText tooltip="Full title">Short title</EllipsisText>);
    fireEvent.mouseEnter(screen.getByText('Short title'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
