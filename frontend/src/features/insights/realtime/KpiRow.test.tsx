import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import KpiRow from './KpiRow';

const sampleKpi = {
  todayCreatedWorkitems: 9,
  runningWorkitems: 4,
  todayCompletedTasks: 12,
  weekCompletedTasks: 57,
};

function kpiCard(label: string): HTMLElement {
  return screen.getByText(label).parentElement!;
}

describe('KpiRow', () => {
  it('renders the four workitem-level KPIs with labels, values and hints in order', () => {
    const { container } = render(<KpiRow kpi={sampleKpi} />);

    const labels = Array.from(container.querySelectorAll('.insight-kpi-label')).map((node) => node.textContent);
    expect(labels).toEqual(['Created today', 'Running', 'Completed today', 'Completed this week']);

    const values = Array.from(container.querySelectorAll('.insight-kpi-value')).map((node) => node.textContent);
    expect(values).toEqual(['9', '4', '12', '57']);

    const hints = Array.from(container.querySelectorAll('.insight-kpi-hint')).map((node) => node.textContent);
    expect(hints).toEqual(['Created today, excluding canceled', 'Executing work items', 'Work items', 'Work items']);
  });

  it('makes all four drill-down KPIs clickable', () => {
    render(<KpiRow kpi={sampleKpi} onKpiClick={() => {}} />);

    for (const label of ['Created today', 'Running', 'Completed today', 'Completed this week']) {
      expect(kpiCard(label)).toHaveAttribute('role', 'button');
      expect(kpiCard(label)).toHaveStyle({ cursor: 'pointer' });
    }
  });

  it('calls onKpiClick with the matching detail key', async () => {
    const handleClick = vi.fn();
    render(<KpiRow kpi={sampleKpi} onKpiClick={handleClick} />);

    const user = userEvent.setup();
    await user.click(screen.getByText('Completed today'));
    expect(handleClick).toHaveBeenCalledWith('todayCompletedTasks');

    await user.click(screen.getByText('Completed this week'));
    expect(handleClick).toHaveBeenCalledWith('weekCompletedTasks');

    await user.click(screen.getByText('Running'));
    expect(handleClick).toHaveBeenCalledWith('runningWorkitems');

    await user.click(screen.getByText('Created today'));
    expect(handleClick).toHaveBeenCalledWith('todayCreatedWorkitems');
  });

  it('opens the drill-down from the keyboard with Enter and Space', async () => {
    const handleClick = vi.fn();
    render(<KpiRow kpi={sampleKpi} onKpiClick={handleClick} />);

    const user = userEvent.setup();
    kpiCard('Running').focus();
    await user.keyboard('{Enter} ');
    expect(handleClick).toHaveBeenCalledTimes(2);
    expect(handleClick).toHaveBeenNthCalledWith(1, 'runningWorkitems');
    expect(handleClick).toHaveBeenNthCalledWith(2, 'runningWorkitems');
    await user.keyboard('{a}');
    expect(handleClick).toHaveBeenCalledTimes(2);

    kpiCard('Created today').focus();
    await user.keyboard('{Enter}');
    expect(handleClick).toHaveBeenNthCalledWith(3, 'todayCreatedWorkitems');
  });

  it('keeps every KPI static when no drill-down owner is provided', () => {
    render(<KpiRow kpi={sampleKpi} />);

    expect(kpiCard('Running')).not.toHaveAttribute('role');
    expect(kpiCard('Running')).toHaveStyle({ cursor: 'default' });
  });
});
