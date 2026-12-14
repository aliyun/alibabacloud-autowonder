import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import { WorkitemActionBar } from './components/WorkitemActionBar';

const baseProps = {
  workType: 'TASK',
  priority: 2,
};

describe('workitem status system label', () => {
  afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

  it('renders seeded status through the system label key and follows language switches', async () => {
    render(<WorkitemActionBar {...baseProps} statusName="In Progress" statusLabelKey="statusNode.TASK.doing" />);
    expect(screen.getByText('In Progress')).toBeInTheDocument();
    await i18n.changeLanguage('en-US');
    expect(screen.getByText('In Progress')).toBeInTheDocument();
    await i18n.changeLanguage('zh-CN');
    expect(screen.getByText('In Progress')).toBeInTheDocument();
  });

  it('keeps authored or unknown status names verbatim', async () => {
    const { rerender } = render(<WorkitemActionBar {...baseProps} statusName="Custom status" statusLabelKey={null} />);
    await i18n.changeLanguage('en-US');
    expect(screen.getByText('Custom status')).toBeInTheDocument();
    rerender(<WorkitemActionBar {...baseProps} statusName="Custom status" statusLabelKey="statusNode.REQ.unknown" />);
    expect(screen.getByText('Custom status')).toBeInTheDocument();
  });
});
