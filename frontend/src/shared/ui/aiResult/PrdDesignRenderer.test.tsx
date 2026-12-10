import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { PrdDesignRenderer } from './PrdDesignRenderer';
import type { PrdDesignResult } from '@/shared/types/ai';

const base: PrdDesignResult = {
  title: 'Bulk work item import',
  goals: 'Let users import multiple work items at once',
  inScope: ['CSV upload', 'Failed-row receipt'],
  targetProjectAdaptation: 'Reuse the existing table components of the frontend app.',
  pages: [{ pageKey: 'import', name: 'Import page', route: '/workitems/import' }],
  interfaces: [
    { name: 'Import work items', method: 'POST', path: '/api/workitems/import', status: 'PLANNED' },
    { name: 'Query work items', method: 'GET', path: '/api/workitems', status: 'EXISTING' },
  ],
  requirements: [
    { key: 'REQ-001', title: 'Upload CSV', priority: 'P0', acceptanceCriteria: ['Reject with a reason when over 10MB'] },
    { key: 'REQ-002', title: 'Failure receipt', acceptanceCriteria: ['List the failed row numbers'], excluded: true },
  ],
  openQuestions: [
    { key: 'Q-001', question: 'What is the import limit?', blocking: true, resolved: false },
  ],
  risks: ['Large files take time to parse'],
};

function renderRenderer(value: PrdDesignResult) {
  return render(
    <ConfigProvider locale={zhCN}>
      <PrdDesignRenderer value={value} onChange={() => {}} />
    </ConfigProvider>,
  );
}

describe('PrdDesignRenderer', () => {
  it('renders the title, requirements and their keys', () => {
    renderRenderer(base);

    expect(screen.getByText('Bulk work item import')).toBeInTheDocument();
    expect(screen.getByText('REQ-001')).toBeInTheDocument();
    expect(screen.getByText('Upload CSV')).toBeInTheDocument();
  });

  it('warns about unresolved blocking questions so confirmation is not taken lightly', () => {
    renderRenderer(base);

    expect(screen.getByText('Blocking questions to resolve: 1')).toBeInTheDocument();
  });

  it('does not warn when the only blocking question is resolved', () => {
    renderRenderer({
      ...base,
      openQuestions: [{ key: 'Q-001', question: 'What is the import limit?', blocking: true, resolved: true }],
    });

    expect(screen.queryByText('Blocking questions to resolve: 1')).not.toBeInTheDocument();
  });

  it('flags planned interfaces as not yet existing', () => {
    renderRenderer(base);

    expect(screen.getByText('Planned')).toBeInTheDocument();
    expect(screen.getByText('Existing')).toBeInTheDocument();
  });

  it('marks an excluded requirement rather than hiding it', () => {
    renderRenderer(base);

    expect(screen.getByText('Excluded this round')).toBeInTheDocument();
    expect(screen.getByText('REQ-002')).toBeInTheDocument();
  });

  it('expands a requirement to reveal its acceptance criteria', async () => {
    const user = userEvent.setup();
    renderRenderer(base);

    // REQ-001 is the first expandable row; clicking its toggle reveals the criteria.
    await user.click(screen.getAllByRole('button', { name: '展开行' })[0]);

    expect(await screen.findByText('Reject with a reason when over 10MB')).toBeInTheDocument();
  });

  it('renders an empty state for a blank result', () => {
    renderRenderer({ title: '' });

    expect(screen.getByText('No design content yet')).toBeInTheDocument();
  });
});
