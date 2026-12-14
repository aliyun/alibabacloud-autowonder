import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SdlcGenRenderer } from './SdlcGenRenderer';
import type { SdlcGenResult } from '@/shared/types/ai';

const base: SdlcGenResult = {
  name: 'Default workflow',
  description: 'Internal development workflow for a single agent',
  steps: [
    {
      order: 1,
      name: 'Requirement sufficiency analysis',
      kind: 'analysis',
      instructionMd: 'Determine whether the current context is sufficient to complete the task; if not, report back to the requirement assignee.',
      checklist: ['Confirm the context is complete', 'Identify missing information'],
      gatePolicy: { passCriteria: 'Context is complete or missing information has been reported' },
      required: true,
      timeoutSeconds: 300,
      retryBudget: 0,
    },
    {
      order: 2,
      name: 'Code implementation',
      kind: 'implementation',
      instructionMd: 'Complete the code implementation in the worktree and review the diff.',
      checklist: ['Complete the code implementation'],
      gatePolicy: { passCriteria: 'The diff matches expectations' },
      required: true,
    },
  ],
};

describe('SdlcGenRenderer', () => {
  it('renders flow name and steps', () => {
    render(<SdlcGenRenderer value={base} onChange={() => {}} />);
    expect(screen.getByDisplayValue('Default workflow')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Internal development workflow for a single agent')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Requirement sufficiency analysis')).toBeInTheDocument();
    expect(screen.getAllByText('Analysis').length).toBeGreaterThan(0);
    expect(screen.getByDisplayValue(/Determine whether the current context is sufficient/)).toBeInTheDocument();
    expect(screen.queryByText('Role code')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Role code/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Success transition/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Failure transition/)).not.toBeInTheDocument();
  });

  it('moving a step up reindexes order', async () => {
    const onChange = vi.fn();
    render(<SdlcGenRenderer value={base} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Move step 2 up/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      name: 'Default workflow',
      description: 'Internal development workflow for a single agent',
      steps: [
        expect.objectContaining({ order: 1, name: 'Code implementation' }),
        expect.objectContaining({ order: 2, name: 'Requirement sufficiency analysis' }),
      ],
    }));
  });

  it('adds a step', async () => {
    const onChange = vi.fn();
    render(<SdlcGenRenderer value={base} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Add step/ }));
    const call = onChange.mock.calls[onChange.mock.calls.length - 1][0] as SdlcGenResult;
    expect(call.steps).toHaveLength(3);
    expect(call.steps[2].order).toBe(3);
    expect(call.steps[2]).toEqual(expect.objectContaining({
      kind: 'analysis',
      instructionMd: '',
      checklist: [],
      gatePolicy: { passCriteria: '' },
      required: true,
    }));
  });

  it('deletes a step', async () => {
    const onChange = vi.fn();
    render(<SdlcGenRenderer value={base} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Delete step 1/ }));
    const call = onChange.mock.calls[onChange.mock.calls.length - 1][0] as SdlcGenResult;
    expect(call.steps).toHaveLength(1);
    expect(call.steps[0]).toEqual(expect.objectContaining({ order: 1, name: 'Code implementation' }));
  });

  it('edits instruction and checklist as structured workflow content', async () => {
    const onChange = vi.fn();
    render(<SdlcGenRenderer value={base} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Instructions, step 1'), { target: { value: 'New detailed instructions' } });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      steps: [
        expect.objectContaining({ instructionMd: 'New detailed instructions' }),
        expect.any(Object),
      ],
    }));
  });
});
