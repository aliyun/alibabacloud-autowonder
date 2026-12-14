import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@/shared/i18n';
import { StepDurationChart } from './StepDurationChart';
import type { StepTiming } from '@/shared/types/workitem';

const steps: StepTiming[] = [
  { stepId: 1, name: 'Verify request and inputs', status: 'done', durationMs: 60_000 },
  { stepId: 2, name: 'Investigate routing', status: 'done', durationMs: 180_000 },
  { stepId: 3, name: 'Complete route evidence', status: 'active', durationMs: 120_000 },
  { stepId: 4, name: 'Review and hand over', status: 'pending', durationMs: null },
];
afterEach(async () => { await act(async () => { await i18n.changeLanguage('zh-CN'); }); });

describe('StepDurationChart', () => {
  it('shows the bottleneck, measured shares, and unstarted steps without inventing zero time', () => {
    render(<StepDurationChart dispatchId={11574} steps={steps} />);
    expect(screen.getByText('Recorded step time: 6m')).toBeVisible();
    expect(screen.getByText('Execution #11574')).toBeVisible();
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[1]).getByText('Longest')).toBeVisible();
    expect(within(rows[1]).getByText('50%')).toBeVisible();
    expect(within(rows[3]).getByText('Not started')).toBeVisible();
    expect(within(rows[3]).getByText('—')).toBeVisible();
    expect(within(rows[3]).queryByText('0s')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sort by duration' }));
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Investigate routing');
  });

  it('refreshes running measurements and switches language while preserving authored names', async () => {
    const { rerender } = render(<StepDurationChart dispatchId={11574} steps={steps} />);
    rerender(<StepDurationChart dispatchId={11574} steps={steps.map(step => step.stepId === 3 ? { ...step, durationMs: 360_000 } : step)} />);
    expect(screen.getByText('Longest').closest('li')).toHaveTextContent('Complete route evidence');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(screen.getByRole('region', { name: 'SDLC step duration' })).toBeVisible();
    expect(screen.getByText('Longest').closest('li')).toHaveTextContent('Complete route evidence');
    expect(screen.getByText('Recorded step time: 10m')).toBeVisible();
  });

  it('handles absent, invalid, and zero-duration records without NaN or false bottlenecks', () => {
    const { rerender } = render(<StepDurationChart dispatchId={1} />);
    expect(screen.getByText('No step timing records for this execution')).toBeVisible();
    rerender(<StepDurationChart dispatchId={1} steps={[
      { ...steps[0], durationMs: NaN }, { ...steps[1], durationMs: -1 },
      { ...steps[2], durationMs: 0, status: 'done' },
    ]} />);
    expect(screen.getByText('Recorded step time: 0s')).toBeVisible();
    expect(screen.getByText('Some steps have no timing records and are excluded from the total and percentages.')).toBeVisible();
    expect(screen.queryByText('Longest')).not.toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
  });
});
