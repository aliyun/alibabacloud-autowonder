import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentConfigGenRenderer } from './AgentConfigGenRenderer';
import type { AgentConfigGenResult } from '@/shared/types/ai';

const draft: AgentConfigGenResult = {
  name: 'Terraform work item triage assistant',
  avatarUrl: '',
  roleName: 'Work item triage specialist',
  roleCode: 'TERRAFORM_TRIAGE',
  businessBackground: 'Responsible for triaging Terraform-related work items.',
  responsibilities: 'Analyze requirements, identify owners, and output handling suggestions.',
  missingFields: ['workflow'],
  clarifyingQuestions: ['Should the default handling workflow be bound?'],
  recommendations: {
    executors: ['CLI executor'],
    skills: ['Terraform'],
    memories: ['Infrastructure standards'],
    workflows: ['Work item triage workflow'],
  },
};

describe('AgentConfigGenRenderer', () => {
  it('renders editable draft, missing fields and recommendations', () => {
    render(<AgentConfigGenRenderer value={draft} onChange={vi.fn()} disabled={false} />);

    expect(screen.getByText('More information is needed')).toBeInTheDocument();
    expect(screen.getByText('workflow')).toBeInTheDocument();
    expect(screen.getByText('Should the default handling workflow be bound?')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Terraform work item triage assistant')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Terraform')).toBeInTheDocument();
  });

  it('normalizes roleCode edits', async () => {
    const onChange = vi.fn();
    render(<AgentConfigGenRenderer value={{ ...draft, roleCode: '' }} onChange={onChange} disabled={false} />);

    fireEvent.change(screen.getAllByRole('textbox')[3], { target: { value: 'ops triage' } });

    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ roleCode: 'OPS_TRIAGE' }));
  });
});
