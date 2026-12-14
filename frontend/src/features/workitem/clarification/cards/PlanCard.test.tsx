import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PlanCard } from './PlanCard';

describe('PlanCard', () => {
  // F6: the three-state icons are the user's only basis for judging progress.
  it('renders each entry with its status affordance', () => {
    const view = render(
      <PlanCard
        entries={[
          { content: 'Completed item', priority: 'medium', status: 'completed' },
          { content: 'In-progress item', priority: 'high', status: 'in_progress' },
          { content: 'To-do item', priority: 'low', status: 'pending' },
        ]}
      />,
    );

    const completed = screen.getByTestId('plan-entry-completed-0');
    const running = screen.getByTestId('plan-entry-in_progress-1');
    const pending = screen.getByTestId('plan-entry-pending-2');

    expect(completed).toBeTruthy();
    expect(running).toBeTruthy();
    expect(pending).toBeTruthy();
    expect(screen.getByText('Completed item')).toBeInTheDocument();
    expect(screen.getByText('In-progress item')).toBeInTheDocument();
    expect(screen.getByText('To-do item')).toBeInTheDocument();

    // Three visual differences: check / spinner / hollow circle
    expect(completed.querySelector('[data-glyph="check-c"]')).not.toBeNull();
    expect(running.querySelector('.ant-spin')).not.toBeNull();
    expect(pending.querySelector('[data-testid="plan-entry-icon-pending"]')).not.toBeNull();
    expect(view.container.textContent).toContain('Execution plan');
  });

  it('marks completed entries as done and shows the completed count', () => {
    render(
      <PlanCard
        entries={[
          { content: 'Completed item', priority: 'low', status: 'completed' },
          { content: 'To-do item', priority: 'high', status: 'pending' },
        ]}
      />,
    );
    expect(screen.getByTestId('plan-entry-completed-0')).toHaveClass('done');
    expect(screen.getByTestId('plan-entry-pending-1')).not.toHaveClass('done');
    expect(screen.getByText('Completed item')).toHaveClass('txt');
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.getByText('High')).toHaveClass('pri', 'h');
  });

  it('renders nothing for an empty plan', () => {
    const { container } = render(<PlanCard entries={[]} />);
    expect(container.querySelector('[data-testid^="plan-entry"]')).toBeNull();
    expect(container.textContent).toBe('');
  });
});


it('preserves unknown external plan priorities instead of rendering a missing translation', () => {
  render(<PlanCard entries={[{ content: 'Provider plan', priority: 'provider_custom' as never, status: 'pending' }]} />);
  expect(screen.getByText('provider_custom')).toBeInTheDocument();
});
