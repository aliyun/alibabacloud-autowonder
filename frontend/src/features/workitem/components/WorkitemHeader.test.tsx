import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkitemHeader } from './WorkitemHeader';

function renderHeader(props: Partial<React.ComponentProps<typeof WorkitemHeader>> = {}) {
  // The share button internally uses useQuery to fetch platform branding, so the header must be rendered inside a QueryClient;
  // create a fresh client each time to keep test cases from polluting each other through a shared cache.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkitemHeader title="Work item title" {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemHeader', () => {
  it('shows the full long title in a tooltip on hover', async () => {
    const title = 'This is an extra-long work item title that needs automatic ellipsis'.repeat(20);
    renderHeader({ title });

    fireEvent.mouseEnter(screen.getByRole('heading', { name: title }));

    expect(await screen.findByRole('tooltip')).toHaveTextContent(title);
  });

  it('renders the title and back button', () => {
    renderHeader();

    expect(screen.getByRole('heading', { name: 'Work item title' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to work items' })).toBeInTheDocument();
    expect(screen.queryByText('Delivery task')).not.toBeInTheDocument();
    expect(screen.queryByText('In Development')).not.toBeInTheDocument();
    expect(screen.queryByText('Requirement')).not.toBeInTheDocument();
  });

  it('keeps credits out of the title tools', () => {
    renderHeader({ workitemId: 54843 });
    expect(screen.queryByTestId('workitem-credits-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('workitem-share-button').closest('.aw-workitem-header-tools')?.children).toHaveLength(1);
  });

  it('renders the share entry once the workitem id is known', () => {
    renderHeader({ workitemId: 54843 });

    expect(screen.getByTestId('workitem-share-button')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
  });

  it('renders no share entry without a workitem id to link to', () => {
    renderHeader();

    expect(screen.queryByTestId('workitem-share-button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
  });
});
