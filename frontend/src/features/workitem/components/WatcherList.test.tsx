import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WatcherList } from './WatcherList';
import { useWatchers } from '../hooks';
import type { Participant } from '@/shared/types/workitem';

vi.mock('../hooks', () => ({
  useWatchers: vi.fn(),
}));

const mockedUseWatchers = vi.mocked(useWatchers);

function watchers(list: Participant[], isLoading = false) {
  // useWatchers returns a react-query result; provide only the fields the component uses here
  mockedUseWatchers.mockReturnValue({ data: list, isLoading } as unknown as ReturnType<typeof useWatchers>);
}

describe('WatcherList', () => {
  beforeEach(() => {
    mockedUseWatchers.mockReset();
  });

  it('renders each watcher with a count in the card title', () => {
    watchers([
      { userId: 100, name: 'Cai He', displayId: '10000', role: 'HUMAN', roleName: 'Watcher', isAgent: false, online: false, status: '0' },
      { userId: 101, name: 'Zhang San', displayId: '10001', role: 'HUMAN', roleName: 'Watcher', isAgent: false, online: false, status: '0' },
    ]);

    render(<WatcherList workitemId="42" />);

    expect(screen.getByTestId('workitem-watcher-list')).toBeInTheDocument();
    expect(screen.getByText('Watchers (2)')).toBeInTheDocument();
    expect(screen.getByText('Cai He')).toBeInTheDocument();
    expect(screen.getByText('Zhang San')).toBeInTheDocument();
    expect(screen.getByText('ID 10000')).toBeInTheDocument();
  });

  it('shows an empty state when nobody is watching', () => {
    watchers([]);

    render(<WatcherList workitemId="42" />);

    expect(screen.getByText('Watchers')).toBeInTheDocument();
    expect(screen.getByText('No watchers')).toBeInTheDocument();
  });

  it('falls back to userId when displayId is missing', () => {
    watchers([
      { userId: 55, name: 'Li Si', role: 'HUMAN', roleName: 'Watcher', isAgent: false, online: false, status: '0' },
    ]);

    render(<WatcherList workitemId="42" />);

    expect(screen.getByText('ID 55')).toBeInTheDocument();
  });
});
