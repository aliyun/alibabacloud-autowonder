import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkitemMeta } from './WorkitemMeta';

const base = {
  workitemId: 42,
  assigneeName: 'caihe',
  assigneeDisplayName: 'Cai He(10000)',
  assigneeType: 'HUMAN',
  creatorDisplayName: 'Taofei(10018)',
  sdlcName: 'Standard flow',
};

describe('WorkitemMeta', () => {
  it('groups id, creator, assignee and SDLC without action-bar tags', () => {
    const { container } = render(<WorkitemMeta {...base} />);
    const row = container.firstElementChild!;
    expect(Array.from(row.children).map((item) => item.textContent)).toEqual([
      'Work item ID: 42', 'Creator: Taofei', 'Assignee: Cai He', 'SDLC: Standard flow',
    ]);
    expect(screen.queryByText('Requirement')).not.toBeInTheDocument();
    expect(screen.queryByText('In Development')).not.toBeInTheDocument();
    expect(screen.queryByText('High')).not.toBeInTheDocument();
  });

  it('leads with the workitem id when one is given', () => {
    const { container } = render(<WorkitemMeta {...base} />);
    expect(container.firstElementChild!.children[0].textContent).toBe('Work item ID: 42');
  });

  it('uses the Assignee label and strips id suffixes from names', () => {
    render(<WorkitemMeta {...base} />);
    expect(screen.getByText((_, node) => node?.textContent === 'Assignee: Cai He')).toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.textContent === 'Creator: Taofei')).toBeInTheDocument();
    expect(screen.queryByText(/10000/)).not.toBeInTheDocument();
    expect(screen.queryByText(/10018/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Assigned:/)).not.toBeInTheDocument();
  });

  it('marks agent assignees with the AI tag and keeps their name', () => {
    render(
      <WorkitemMeta
        {...base}
        assigneeType="AGENT"
        assigneeName="agent-40013"
        assigneeDisplayName="AW Full-stack Development(40013)"
      />,
    );
    expect(screen.getByText('AI')).toBeInTheDocument();
    expect(screen.getByText(/AW Full-stack Development/)).toBeInTheDocument();
    expect(screen.queryByText(/40013/)).not.toBeInTheDocument();
  });

  it('shows Unassigned when nobody is assigned', () => {
    render(<WorkitemMeta {...base} assigneeName={null} assigneeDisplayName={null} />);
    expect(screen.getByText((_, node) => node?.textContent === 'Assignee: Unassigned')).toBeInTheDocument();
  });

  it('falls back to the login name when no display name exists', () => {
    render(<WorkitemMeta {...base} assigneeDisplayName={null} />);
    expect(screen.getByText((_, node) => node?.textContent === 'Assignee: caihe')).toBeInTheDocument();
  });

  it('hides optional meta lines when absent', () => {
    render(
      <WorkitemMeta
        assigneeName={null}
        assigneeType="HUMAN"
        creatorDisplayName={undefined}
        sdlcName={null}
      />,
    );
    expect(screen.queryByText(/SDLC/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Creator/)).not.toBeInTheDocument();
    expect(screen.getByText((_, node) => node?.tagName === 'SPAN' && node.textContent === 'Assignee: Unassigned')).toBeInTheDocument();
  });

  it('omits the tag row when there are no tags and editing is disabled', () => {
    render(<WorkitemMeta {...base} />);
    expect(screen.queryByText(/Tags:/)).not.toBeInTheDocument();
  });

  it('shows read-only tags without an edit action', () => {
    render(<WorkitemMeta {...base} tags={['Release', 'Production']} />);
    expect(screen.getByText('Release')).toBeInTheDocument();
    expect(screen.getByText('Production')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit tags' })).not.toBeInTheDocument();
  });

  it('shows every tag without collapsing on the detail meta', () => {
    const tags = Array.from({ length: 12 }, (_, index) => `Tag${index}`);
    render(<WorkitemMeta {...base} tags={tags} tagsEditable onEditTags={vi.fn()} />);
    tags.forEach((tag) => expect(screen.getByText(tag)).toBeInTheDocument());
    expect(screen.queryByTestId('workitem-tags-overflow')).not.toBeInTheDocument();
  });

  it('opens the tag editor from the meta edit action and shows an add entry when needed', async () => {
    const onEditTags = vi.fn();
    const { rerender } = render(
      <WorkitemMeta {...base} tags={['Release']} tagsEditable onEditTags={onEditTags} />,
    );
    expect(screen.getByText('Release')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit tags' }));
    expect(onEditTags).toHaveBeenCalledTimes(1);

    rerender(<WorkitemMeta {...base} tags={[]} tagsEditable onEditTags={onEditTags} />);
    expect(screen.getByText('No tags yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add tags' }));
    expect(onEditTags).toHaveBeenCalledTimes(2);
  });
});

it('updates only a source-owned external assignee fallback while cached raw fields stay unchanged', async () => {
  const { i18n } = await import('@/shared/i18n');
  const { act } = await import('@testing-library/react');
  // Legacy cached raw value (persisted Chinese data): shown verbatim only when no source-owned fallback is present.
  const raw = 'JIRA 用户（ID: null）';
  const props = { ...base, assigneeType: 'EXTERNAL', assigneeName: raw, assigneeDisplayName: raw, assigneeNameFallback: { provider: 'JIRA', subjectId: null, displayName: null } };
  const view = render(<WorkitemMeta {...props} />);
  // zh-CN resources now mirror en-US, so the source-owned fallback renders the same English text in both locales.
  expect(screen.getByText('JIRA user (ID: null)')).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getByText('JIRA user (ID: null)')).toBeInTheDocument();
  expect(props.assigneeName).toBe(raw);
  view.rerender(<WorkitemMeta {...props} assigneeNameFallback={undefined} />);
  expect(screen.getByText(raw)).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});
