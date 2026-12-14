import { render, screen } from '@testing-library/react';
import { AdministratorContactList } from './AdministratorContactList';

describe('AdministratorContactList', () => {
  it('renders one list item per administrator with nickname and email on the same row', () => {
    render(
      <AdministratorContactList
        title="Platform administrators"
        emptyText="No platform administrator is available. Please contact a platform administrator."
        contacts={[
          { nickname: 'Zhou Ning', email: 'zhou@example.com' },
          { nickname: 'Alex', email: 'alex@example.com' },
        ]}
      />,
    );

    expect(screen.getByText('Platform administrators')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Zhou Ning');
    expect(items[0]).toHaveTextContent('zhou@example.com');
    expect(items[1]).toHaveTextContent('Alex');
  });

  it('only renders fields with a value and falls back to the generic hint when empty', () => {
    const { rerender } = render(
      <AdministratorContactList
        title="Platform administrators"
        emptyText="No platform administrator is available. Please contact a platform administrator."
        contacts={[{ nickname: 'OnlyName', email: null }, { nickname: null, email: 'only@example.com' }]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('OnlyName');
    expect(items[1]).toHaveTextContent('only@example.com');

    rerender(
      <AdministratorContactList title="Platform administrators" emptyText="No platform administrator is available. Please contact a platform administrator." contacts={[]} />,
    );
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.getByText('No platform administrator is available. Please contact a platform administrator.')).toBeInTheDocument();
  });
});
