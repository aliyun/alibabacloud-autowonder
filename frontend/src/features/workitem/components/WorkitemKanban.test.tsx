import { message } from 'antd';
import { statusCategoryOf } from '../constants';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { within, render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/shared/auth/store';
import { WorkitemKanban } from './WorkitemKanban';
import type { Workitem } from '@/shared/types/workitem';

function mk(partial: Partial<Workitem>): Workitem {
  return {
    id: 1,
    workType: 'REQ',
    title: 't',
    contentMd: '',
    templateId: null,
    statusNodeId: null,
    statusName: 'In Development',
    statusCategory: 'NEW',
    sdlcId: null,
    sdlcName: null,
    assigneeType: 'HUMAN',
    assigneeRef: null,
    assigneeName: null,
    assigneeDisplayName: null,
    creatorId: null,
    creatorName: null,
    creatorDisplayName: null,
    priority: 3,
    version: 1,
    gmtCreate: '',
    gmtModified: '',
    ...partial,
  } as Workitem;
}

function renderKanban(props: React.ComponentProps<typeof WorkitemKanban>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <WorkitemKanban {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('WorkitemKanban pending-decision column display', () => {
  it('renders pending-decision cards flat without assignee grouping headers', () => {
    const items = [
      mk({ id: 1, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 10, assigneeDisplayName: 'Zhang San', title: 'Decision A' }),
      mk({ id: 2, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 10, assigneeName: 'Zhang San', title: 'Decision B' }),
      mk({ id: 3, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 20, assigneeDisplayName: 'Li Si', title: 'Decision C' }),
    ];
    renderKanban({ items, pendingDecisionSummary: { name: 'Zhang San', count: 52 } });

    // All three pending-decision work item titles are present
    expect(screen.getByText('Decision A')).toBeInTheDocument();
    expect(screen.getByText('Decision B')).toBeInTheDocument();
    expect(screen.getByText('Decision C')).toBeInTheDocument();
    // The column header badge only shows "My pending + the server count"
    const summary = screen.getByLabelText('Decision maker summary');
    expect(summary).toHaveTextContent('My pending 52');
    expect(summary.parentElement).toContainElement(screen.getByText('Pending decision'));
    // The pending-decision column is flat like the other lanes, no longer grouped by decision maker (acceptance rework 8/11)
    expect(document.querySelectorAll('.aw-kb-group')).toHaveLength(0);
  });

  it('filters to only mine when onlyMine is set', () => {
    const items = [
      mk({ id: 1, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 42, assigneeDisplayName: 'Zhang San', title: 'My decision' }),
      mk({ id: 2, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 99, assigneeDisplayName: 'Li Si', title: 'Someone else\'s decision' }),
    ];
    renderKanban({ items, onlyMine: true, currentUserId: 42, pendingDecisionSummary: { name: 'Zhang San', count: 1 } });
    expect(screen.queryByLabelText('Decision maker summary')).not.toBeInTheDocument();

    expect(screen.getByText('My decision')).toBeInTheDocument();
    expect(screen.queryByText('Someone else\'s decision')).not.toBeInTheDocument();
    // Other decision makers must not appear
    expect(screen.queryByText('Li Si')).not.toBeInTheDocument();
  });

  it('renders a single decision owner with a count-only summary badge', () => {
    const name = 'An extra-long decision maker name that needs the full hover display';
    renderKanban({ pendingDecisionSummary: { name, count: 1 }, items: [mk({ id: 1, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 42, assigneeDisplayName: name })] });
    expect(screen.getByLabelText('Decision maker summary')).toHaveTextContent('My pending 1');
    // The decision maker name appears only once, as the assignee in the card foot (the column header badge shows only the count, no group header)
    expect(document.querySelectorAll('.aw-kb-group')).toHaveLength(0);
    expect(screen.getAllByText(name)).toHaveLength(1);
  });

  it('shows dedicated empty hint when onlyMine yields nothing', () => {
    const items = [
      mk({ id: 1, statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 99, assigneeDisplayName: 'Li Si', title: 'Someone else\'s decision' }),
    ];
    renderKanban({ items, onlyMine: true, currentUserId: 42, pendingDecisionSummary: { name: 'Zhang San', count: 1 } });
    expect(screen.queryByLabelText('Decision maker summary')).not.toBeInTheDocument();

    expect(screen.getByText('No work items awaiting your decision')).toBeInTheDocument();
    expect(screen.queryByText('Someone else\'s decision')).not.toBeInTheDocument();
  });

  it('leaves non-pending columns flat (no grouping headers)', () => {
    const items = [
      mk({ id: 1, pendingDecision: false, statusName: 'New', assigneeType: 'HUMAN', assigneeRef: 10, assigneeDisplayName: 'Zhang San', title: 'Regular task' }),
    ];
    renderKanban({ items });

    expect(screen.getByText('Regular task')).toBeInTheDocument();
    expect(document.querySelectorAll('.aw-kb-group')).toHaveLength(0);
  });

  it('labels imported workitems and shows the external reporter', () => {
    renderKanban({ items: [mk({
      id: 10,
      title: 'Source requirement',
      statusName: 'New',
      sourceType: 'EXTERNAL',
      sourceProvider: 'AONE',
      sourceUrl: 'https://aone.example.com/v2/project/2087214/req/84877007',
      creatorDisplayName: 'Importer（10009）',
      sourceCreator: {
        id: 20001, provider: 'AONE', subjectId: '440501', subjectType: 'USER',
        displayName: 'Xuantong', mappedUserId: null,
      },
    })] });

    const sourceLink = screen.getByRole('link', { name: /From Aone/ });
    expect(sourceLink).toHaveAttribute(
      'href',
      'https://aone.example.com/v2/project/2087214/req/84877007',
    );
    expect(sourceLink).toHaveAttribute('target', '_blank');
    expect(screen.getByText('Source reporter: Xuantong')).toBeInTheDocument();
    expect(screen.queryByText(/440501/)).not.toBeInTheDocument();
    expect(screen.queryByText('Creator: Importer（10009）')).not.toBeInTheDocument();
  });

  it('does not add a source tag to locally created workitems', () => {
    renderKanban({ items: [mk({ id: 11, title: 'Locally created', sourceType: 'NATIVE' })] });

    expect(screen.queryByText(/From Aone/)).not.toBeInTheDocument();
  });
});

describe('WorkitemKanban priority and name display', () => {
  it('renders the priority as an outline tag beside the work type tag', () => {
    renderKanban({ items: [mk({ id: 1, priority: 0, title: 'Urgent work item' })] });
    const row = screen.getByText('Urgent').closest('div')!;
    expect(row).toContainElement(screen.getByText('Requirement'));
    expect(row).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('shows Unknown priority for unknown priority values without treating them as low', () => {
    renderKanban({ items: [mk({ id: 1, priority: 7, title: 'Unknown priority work item' })] });
    expect(screen.getByText('Unknown priority')).toBeInTheDocument();
  });

  it('strips id suffixes from assignee names and drops the creator line', () => {
    renderKanban({ items: [mk({
      id: 1,
      title: 'Name work item',
      assigneeType: 'AGENT',
      assigneeRef: 40013,
      assigneeName: 'agent-40013',
      assigneeDisplayName: 'AW Full-stack Development(40013)',
      creatorDisplayName: 'Cai He（10000）',
    })] });

    expect(screen.getByTitle('Assignee: AW Full-stack Development')).toHaveTextContent('AW Full-stack Development');
    expect(screen.queryByText(/Creator/)).not.toBeInTheDocument();
    expect(screen.queryByText(/40013/)).not.toBeInTheDocument();
    expect(screen.queryByText(/10000/)).not.toBeInTheDocument();
  });

  it('preserves the full long assignee name in the hover title', () => {
    const assignee = 'An extra-long agent name responsible for frontend acceptance';
    renderKanban({ items: [mk({ id: 1, assigneeType: 'AGENT', assigneeDisplayName: assignee })] });
    const field = screen.getByTitle(`Assignee: ${assignee}`);
    expect(field).toHaveTextContent(assignee);
  });

  it('shows Unassigned for unassigned cards', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Ownerless work item', assigneeName: null, assigneeDisplayName: null })] });
    expect(screen.getByTitle('Assignee: Unassigned')).toHaveTextContent('Unassigned');
  });

  it('falls back to Not returned for external cards without a reporter', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Work item without a reporter', sourceType: 'EXTERNAL', sourceCreator: undefined })] });
    expect(screen.getByText('Source reporter: Not returned')).toBeInTheDocument();
  });

  it('shows the card id in mono style beside the assignee', () => {
    renderKanban({ items: [mk({ id: 57123, title: 'Numbered work item' })] });
    const idSpan = screen.getByText('57123');
    expect(idSpan.getAttribute('style')).toContain('var(--aw-font-mono)');
    const foot = idSpan.closest('div')!;
    expect(foot).toContainElement(screen.getByTitle('Assignee: Unassigned'));
  });
});

describe('WorkitemKanban human handling and abnormal markers', () => {
  it('shows the assignee without a duplicate human-intervention tag', () => {
    const items = [
      mk({ id: 1, statusCategory: 'PENDING_DECISION', statusName: 'In Development', assigneeType: 'HUMAN', assigneeRef: 10000, assigneeDisplayName: 'Cai He', title: 'Human work item' }),
    ];
    renderKanban({ items });

    expect(screen.queryByText('Human action')).not.toBeInTheDocument();
    expect(screen.getByTitle('Assignee: Cai He')).toBeInTheDocument();
  });

  it('does not show the Human action tag for agent-assigned pending-decision cards', () => {
    const items = [
      mk({ id: 1, statusCategory: 'PENDING_DECISION', statusName: 'In Development', assigneeType: 'AGENT', assigneeRef: 40013, assigneeName: 'Coder-01', title: 'Agent work item' }),
    ];
    renderKanban({ items });

    expect(screen.getByText('Agent work item')).toBeInTheDocument();
    expect(screen.queryByText(/Human action/)).not.toBeInTheDocument();
  });

  it('does not show the Human action tag when no human is explicitly assigned', () => {
    const items = [
      mk({ id: 1, statusCategory: 'PENDING_DECISION', statusName: 'New', assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, title: 'Unassigned work item' }),
    ];
    renderKanban({ items });

    expect(screen.getByText('Unassigned work item')).toBeInTheDocument();
    expect(screen.queryByText(/Human action/)).not.toBeInTheDocument();
  });

  it('places the abnormal tag in the tag row without a duplicate assignee', () => {
    const items = [
      mk({
        id: 1, statusCategory: 'PENDING_DECISION', statusName: 'In Development', assigneeType: 'HUMAN', assigneeRef: 10000, assigneeDisplayName: 'Cai He',
        health: 'STUCK', healthReason: 'Execution timed out', title: 'Stuck and needing human action',
      }),
    ];
    renderKanban({ items });

    expect(screen.queryByText('Human action')).not.toBeInTheDocument();
    expect(screen.getByTitle('Assignee: Cai He')).toBeInTheDocument();
    const tagRow = screen.getByText('Stuck').closest('div')!;
    expect(tagRow).toContainElement(screen.getByText('Requirement'));
    expect(tagRow).toContainElement(screen.getByText('Low'));
    expect(tagRow).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('does not show the Human action tag merely because a human is assigned outside pending decision', () => {
    const items = [
      mk({
        id: 1, statusCategory: 'NEW', statusName: 'Pending decision review', assigneeType: 'HUMAN',
        assigneeRef: 10000, assigneeDisplayName: 'Cai He', title: 'New human work item',
      }),
    ];
    renderKanban({ items });

    expect(screen.getByText('New human work item')).toBeInTheDocument();
    expect(screen.queryByText(/Human action/)).not.toBeInTheDocument();
  });
});

describe('WorkitemKanban scheduled execution badge', () => {
  it('shows the Scheduled execution icon only for scheduled workitems', () => {
    const items = [
      mk({ id: 1, statusName: 'New', assigneeType: 'AGENT', assigneeRef: 5, title: 'Scheduled work item', scheduledStartAt: '2026-09-01T02:00:00Z' }),
      mk({ id: 2, statusName: 'New', assigneeType: 'HUMAN', assigneeRef: null, title: 'Regular work item' }),
    ];
    renderKanban({ items });

    expect(screen.getByText('Scheduled work item')).toBeInTheDocument();
    expect(screen.getByText('Regular work item')).toBeInTheDocument();
    expect(screen.getByLabelText('Scheduled execution')).toBeInTheDocument();
  });

  it('renders no Scheduled execution icon when no workitem is scheduled', () => {
    renderKanban({ items: [mk({ id: 1, statusName: 'New', title: 'Regular work item' })] });

    expect(screen.getByText('Regular work item')).toBeInTheDocument();
    expect(screen.queryByLabelText('Scheduled execution')).not.toBeInTheDocument();
  });
});


describe('WorkitemKanban drag and drop', () => {
  function drag(id: number, column: string) {
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(screen.getByTestId(`workitem-card-${id}`), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId(`kanban-column-${column}`), { dataTransfer });
    fireEvent.drop(screen.getByTestId(`kanban-column-${column}`), { dataTransfer });
  }

  it('marks the dragged card and the hovered column as the drop target', () => {
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    renderKanban({ items: [mk({ id: 1, statusName: 'New' })], onMove: vi.fn() });
    const card = screen.getByTestId('workitem-card-1');
    fireEvent.dragStart(card, { dataTransfer });
    expect(card).toHaveClass('dragging');
    const column = screen.getByTestId('kanban-column-IN_PROGRESS');
    fireEvent.dragOver(column, { dataTransfer });
    expect(column).toHaveClass('drop-target');
    fireEvent.drop(column, { dataTransfer });
    expect(card).not.toHaveClass('dragging');
    expect(column).not.toHaveClass('drop-target');
  });

  it('requests a move without optimistically relocating the card', () => {
    const item = mk({ id: 1, statusName: 'New' });
    const onMove = vi.fn();
    renderKanban({ items: [item], onMove });
    drag(1, 'IN_PROGRESS');
    expect(onMove).toHaveBeenCalledWith(item, 'IN_PROGRESS');
    expect(screen.getByTestId('kanban-column-NEW')).toContainElement(screen.getByTestId('workitem-card-1'));
    fireEvent.drop(screen.getByTestId('kanban-column-DONE'));
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('ignores same-column and external drops', () => {
    const onMove = vi.fn();
    renderKanban({ items: [mk({ id: 1, statusName: 'New' })], onMove });
    drag(1, 'NEW');
    fireEvent.drop(screen.getByTestId('kanban-column-DONE'));
    expect(onMove).not.toHaveBeenCalled();
  });

  it('supports cards in the pending-decision column', () => {
    const item = mk({ id: 1, statusCategory: 'PENDING_DECISION' });
    const onMove = vi.fn();
    renderKanban({ items: [item], onMove });
    drag(1, 'DONE');
    expect(onMove).toHaveBeenCalledWith(item, 'DONE');
  });

  it('disables dragging while a transition is being checked or saved', () => {
    const onMove = vi.fn();
    renderKanban({ items: [mk({ id: 1, statusName: 'New' })], onMove, transitionBusy: true });
    expect(screen.getByTestId('workitem-card-1')).toHaveAttribute('draggable', 'false');
    drag(1, 'DONE');
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe('WorkitemKanban counts', () => {
  it('shows full server totals above 99 even when only part of the column is loaded', () => {
    const { container } = renderKanban({
      items: [], columnKeys: ['NEW'], columnTotals: { NEW: 12345 },
    });
    expect(container.querySelector('.aw-kb-count')).toHaveTextContent('12345');
    expect(screen.queryByText('99+')).not.toBeInTheDocument();
  });
});

describe('WorkitemKanban status and highlight tags (prototype 04b ⑤ / 04c)', () => {
  it('shows the queued tag for pending executions outside DONE', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Queued work item', executionStatus: 'PENDING' })] });
    expect(screen.getByText('Queued')).toBeInTheDocument();
  });

  it('shows the healthy tag for idle NEW workitems with health OK', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Healthy work item', health: 'OK' })] });
    expect(screen.getByText('Healthy')).toBeInTheDocument();
  });

  it('hides the healthy tag once the workitem starts queuing', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Queued work item', health: 'OK', executionStatus: 'PENDING' })] });
    expect(screen.getByText('Queued')).toBeInTheDocument();
    expect(screen.queryByText('Healthy')).not.toBeInTheDocument();
  });

  it('dims DONE cards', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Completed work item', statusCategory: 'DONE' })] });
    expect(screen.getByTestId('workitem-card-1')).toHaveStyle({ opacity: '0.82' });
  });

  it('tints the pending column and my pending cards when I have pending decisions', () => {
    renderKanban({
      items: [
        mk({ id: 1, title: 'My decision', statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 42, assigneeDisplayName: 'Me' }),
        mk({ id: 2, title: 'Someone else\'s decision', statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 99, assigneeDisplayName: 'Colleague' }),
      ],
      currentUserId: 42,
      pendingDecisionSummary: { name: 'Me', count: 1 },
    });
    expect(screen.getByTestId('kanban-column-PENDING_DECISION')).toHaveClass('hot');
    expect(screen.getByTestId('workitem-card-1')).toHaveClass('hot');
    expect(screen.getByTestId('workitem-card-2')).not.toHaveClass('hot');
  });

  it('leaves the pending column plain without my pending decisions', () => {
    renderKanban({
      items: [mk({ id: 1, title: 'Someone else\'s decision', statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN', assigneeRef: 99, assigneeDisplayName: 'Colleague' })],
      currentUserId: 42,
      pendingDecisionSummary: { name: 'Me', count: 0 },
    });
    expect(screen.getByTestId('kanban-column-PENDING_DECISION')).not.toHaveClass('hot');
    expect(screen.getByTestId('workitem-card-1')).not.toHaveClass('hot');
    expect(screen.queryByText('My pending 0')).not.toBeInTheDocument();
  });
});


describe('WorkitemKanban column membership (spec 3.1)', () => {
  it('groups cards strictly by the server-provided statusCategory, never by status name', () => {
    const items = [
      mk({ id: 1, title: 'In-progress card', statusName: 'New', statusCategory: 'IN_PROGRESS' }),
      mk({ id: 2, title: 'New card whose name looks in-progress', statusName: 'In Development', statusCategory: 'NEW' }),
    ];
    renderKanban({ items });

    expect(screen.getByTestId('kanban-column-IN_PROGRESS')).toContainElement(screen.getByTestId('workitem-card-1'));
    expect(screen.getByTestId('kanban-column-NEW')).toContainElement(screen.getByTestId('workitem-card-2'));
  });

  it('hides CANCELED workitems from the board (priority 0: not shown on the board)', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Canceled work item', statusCategory: 'CANCELED' })] });
    expect(screen.queryByText('Canceled work item')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workitem-card-1')).not.toBeInTheDocument();
  });

  it('renders the CANCELED column only when the filter explicitly selects it', () => {
    renderKanban({
      items: [mk({ id: 1, title: 'Canceled work item', statusCategory: 'CANCELED' })],
      columnKeys: ['CANCELED'],
      columnTotals: { CANCELED: 1 },
    });
    expect(screen.getAllByTestId(/^kanban-column-/)).toHaveLength(1);
    expect(screen.getByTestId('kanban-column-CANCELED')).toContainElement(screen.getByTestId('workitem-card-1'));
    expect(screen.getByText('Canceled')).toBeInTheDocument();
  });

  it('falls back to the NEW column when the server category is missing', () => {
    renderKanban({ items: [mk({ id: 1, title: 'Fallback card', statusCategory: null })] });
    expect(screen.getByTestId('kanban-column-NEW')).toContainElement(screen.getByTestId('workitem-card-1'));
  });
});

describe('WorkitemKanban queued marker', () => {
  it('shows pending execution in the original in-progress column and clears it after dispatch', () => {
    const item = mk({ id: 91, title: 'Waiting for an executor', statusName: 'In Development', statusCategory: 'IN_PROGRESS', executionStatus: 'PENDING' });
    const { rerender } = renderKanban({ items: [item] });
    const card = screen.getByTestId('workitem-card-91');
    expect(within(card).getByText('Queued')).toBeInTheDocument();
    expect(statusCategoryOf(item)).toBe('IN_PROGRESS');
    expect(screen.getByTestId('kanban-column-IN_PROGRESS')).toContainElement(card);
    rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter><WorkitemKanban items={[{ ...item, executionStatus: 'RUNNING' }]} /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByText('Queued')).not.toBeInTheDocument();
  });

  it('does not mark completed workitems as queued from an old dispatch', () => {
    renderKanban({ items: [mk({ statusName: 'Done', statusCategory: 'DONE', executionStatus: 'PENDING' })] });
    expect(screen.queryByText('Queued')).not.toBeInTheDocument();
  });
});

it('styles kanban columns through the aw-kb-col class (surface via CSS vars, verified in browser)', () => {
  render(<MemoryRouter><WorkitemKanban items={[]} /></MemoryRouter>);
  expect(screen.getByTestId('kanban-column-NEW')).toHaveClass('aw-kb-col');
});

describe('WorkitemKanban horizontal adaptivity', () => {
  it('lets multi-column boards share the full row width without a per-column cap', () => {
    renderKanban({ items: [] });

    const columns = ['NEW', 'IN_PROGRESS', 'PENDING_DECISION', 'DONE']
      .map(key => screen.getByTestId(`kanban-column-${key}`));
    columns.forEach(column => {
      expect(column.style.maxWidth).toBe('');
      expect(column.style.minWidth).toBe('260px');
    });

    const row = screen.getByTestId('kanban-column-NEW').parentElement!;
    expect(row.style.display).toBe('flex');
    expect(row.style.overflowX).toBe('auto');
    expect(row.style.flexWrap).not.toBe('wrap');
  });

  it('keeps the single filtered column at the 360px cap without centering it', () => {
    renderKanban({ items: [], columnKeys: ['NEW'] });

    expect(screen.queryAllByTestId(/^kanban-column-/)).toHaveLength(1);
    const column = screen.getByTestId('kanban-column-NEW');
    expect(column.style.maxWidth).toBe('360px');
    expect(column.style.minWidth).toBe('260px');
    expect(column.parentElement!.style.justifyContent).not.toBe('center');
  });
});

describe('WorkitemKanban tags', () => {
  beforeEach(() => {
    useAuthStore.setState({ accessLevel: 'READ_WRITE', readOnlyDomains: [] });
  });

  afterEach(() => {
    message.destroy();
    useAuthStore.getState().clear();
  });

  it('shows the tags of a workitem below its title and collapses the overflow', () => {
    renderKanban({ items: [mk({ id: 7, title: 'Kanban title', tags: ['release', 'production', 'backend'] })] });

    const card = screen.getByTestId('workitem-card-7');
    expect(within(card).getByText('release')).toBeInTheDocument();
    expect(within(card).getByText('production')).toBeInTheDocument();
    expect(within(card).getByTestId('workitem-tags-overflow')).toHaveTextContent('+1');
    expect(within(card).getByRole('button', { name: 'Edit tags' })).toBeInTheDocument();
    const title = within(card).getByText('Kanban title');
    const tags = within(card).getByTestId('workitem-tags-cell-7');
    expect(title.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps read-only members away from the writable tag editor', async () => {
    const user = userEvent.setup();
    useAuthStore.setState({ accessLevel: 'READ_ONLY' });
    renderKanban({ items: [mk({ id: 8, title: 'Read-only kanban', tags: ['release'] })] });

    const card = screen.getByTestId('workitem-card-8');
    expect(within(card).queryByRole('button', { name: 'Edit tags' })).not.toBeInTheDocument();

    await user.click(within(card).getByText('release'));

    expect(await screen.findByText(/Edit tags requires Read and write access/)).toBeInTheDocument();
    expect(screen.queryByTestId('workitem-tags-editor')).not.toBeInTheDocument();
  });
});

describe('WorkitemKanban card watch', () => {
  function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location-probe">{location.pathname}</div>;
  }

  function renderWithProbe(props: React.ComponentProps<typeof WorkitemKanban>) {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/workitems']}>
          <WorkitemKanban {...props} />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  afterEach(() => {
    useAuthStore.getState().clear();
  });

  it('shows the watch state and toggles without opening the detail page', async () => {
    const onToggleWatch = vi.fn();
    renderWithProbe({ items: [mk({ id: 71, title: 'Watch card', watched: false })], onToggleWatch });

    const toggle = screen.getByTestId('workitem-card-watch-71');
    expect(toggle).toHaveAccessibleName('Watch work item');
    expect(toggle.querySelector('.anticon-star')).not.toHaveClass('aw-watch-active');

    await userEvent.click(toggle);
    expect(onToggleWatch).toHaveBeenCalledWith(expect.objectContaining({ id: 71 }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems$/);

    // Positive control: clicking other areas of the card still opens the detail
    await userEvent.click(screen.getByText('Watch card'));
    expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems\/71$/);
  });

  it('marks watched cards and never navigates when no watch handler is provided', async () => {
    renderWithProbe({ items: [mk({ id: 72, title: 'Watched card', watched: true })] });

    const toggle = screen.getByTestId('workitem-card-watch-72');
    expect(toggle).toHaveAccessibleName('Unwatch work item');
    expect(toggle.querySelector('.anticon-star')).toHaveClass('aw-watch-active');

    await userEvent.click(toggle);
    expect(screen.getByTestId('location-probe')).toHaveTextContent(/^\/workitems$/);
  });

  it('shows loading only on the card that is submitting a watch change', () => {
    renderWithProbe({
      items: [mk({ id: 73, title: 'Loading card A' }), mk({ id: 74, title: 'Loading card B' })],
      watchBusyId: 73,
      onToggleWatch: vi.fn(),
    });

    expect(screen.getByTestId('workitem-card-watch-73').querySelector('.ant-btn-loading-icon')).not.toBeNull();
    expect(screen.getByTestId('workitem-card-watch-74').querySelector('.ant-btn-loading-icon')).toBeNull();
  });
});
