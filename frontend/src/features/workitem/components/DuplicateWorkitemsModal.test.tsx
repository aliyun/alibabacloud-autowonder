import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import { i18n } from '@/shared/i18n';
import { DuplicateWorkitemsModal } from './DuplicateWorkitemsModal';
import type { DuplicateMatch } from '../api';

const MATCHES: DuplicateMatch[] = [
  {
    id: 101,
    title: 'Add work item duplicate detection',
    statusName: 'New',
    statusCategory: 'NEW',
    url: 'https://aw.example.com/workitems/101',
    matchType: 'EXACT_TITLE',
  },
  {
    id: 102,
    title: 'Add similar-requirement reminders to work items',
    statusName: 'In Development',
    statusCategory: 'IN_PROGRESS',
    url: null,
    matchType: 'SAME_INTENT',
  },
];

describe('DuplicateWorkitemsModal', () => {
  afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

  it('lists matches with new-tab links and a fallback id', async () => {
    render(<DuplicateWorkitemsModal open matches={MATCHES} onDismiss={() => undefined} />);

    expect(screen.getByText('Add work item duplicate detection')).toBeInTheDocument();
    // The match type must be visible: identical title and same intent are distinguishable in the same list.
    expect(screen.getByText('Identical title')).toBeInTheDocument();
    expect(screen.getByText('Same intent')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open in a new tab' });
    expect(link).toHaveAttribute('href', 'https://aw.example.com/workitems/101');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // Without a trustworthy URL, show only the ID; do not fabricate a link.
    expect(screen.getByText('ID: 102')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('dismisses without clearing anything', async () => {
    const onDismiss = vi.fn();
    render(<DuplicateWorkitemsModal open matches={MATCHES} onDismiss={onDismiss} />);

    await userEvent.click(screen.getByRole('button', { name: 'Ignore and continue' }));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('shows truncation and partial warning text', () => {
    render(<DuplicateWorkitemsModal open matches={MATCHES} truncated partial onDismiss={() => undefined} />);

    expect(screen.getByText('Too many identical titles; only part of the results is shown.')).toBeInTheDocument();
    expect(screen.getByText('Duplicate intent detection did not cover every candidate.')).toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    render(<DuplicateWorkitemsModal open={false} matches={MATCHES} onDismiss={() => undefined} />);

    expect(screen.queryByText('Add work item duplicate detection')).not.toBeInTheDocument();
  });

  it('localizes seeded system status and keeps authored names', async () => {
    const matches: DuplicateMatch[] = [
      { id: 201, title: 'With source key', statusName: 'In Progress', statusLabelKey: 'statusNode.TASK.doing', statusCategory: 'IN_PROGRESS', matchType: 'EXACT_TITLE' },
      { id: 202, title: 'Without source key', statusName: 'Custom status', statusLabelKey: null, statusCategory: 'IN_PROGRESS', matchType: 'EXACT_TITLE' },
    ];
    render(<DuplicateWorkitemsModal open matches={matches} onDismiss={() => undefined} />);

    expect(screen.getByText('In Progress')).toBeInTheDocument();
    expect(screen.getByText('Custom status')).toBeInTheDocument();

    await act(async () => { await i18n.changeLanguage('en-US'); });

    expect(screen.getByText('In Progress')).toBeInTheDocument();
    expect(screen.getByText('Custom status')).toBeInTheDocument();
  });
});
