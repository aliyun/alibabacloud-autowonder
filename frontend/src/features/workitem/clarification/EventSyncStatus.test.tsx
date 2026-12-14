import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EventSyncStatus } from './EventSyncStatus';

describe('EventSyncStatus', () => {
  it.each(['PREPARING', 'PARTIAL', 'DEFERRED', 'READY', 'EMPTY'] as const)(
    'keeps normal %s synchronization silent', preparationStatus => {
      const { container } = render(<EventSyncStatus preparationStatus={preparationStatus} syncing error={false} />);
      expect(container).toBeEmptyDOMElement();
    },
  );

  it('does not announce successful synchronization', () => {
    const { container } = render(<EventSyncStatus preparationStatus="READY" syncing={false} error={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('reports an explicit unavailable state instead of an empty panel', () => {
    render(<EventSyncStatus preparationStatus="UNAVAILABLE" syncing={false} error={false} />);
    expect(screen.getByText('Part of the execution process is unavailable')).toBeInTheDocument();
  });

  it('keeps existing content and offers a retry after a failure', () => {
    const onRetry = vi.fn();
    render(
      <EventSyncStatus preparationStatus="PARTIAL" syncing error onRetry={onRetry} />,
    );
    expect(screen.getByText('Could not load execution details')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders nothing for a turn that genuinely has no events', () => {
    const { container } = render(
      <EventSyncStatus preparationStatus="EMPTY" syncing={false} error={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
