import { afterEach, describe, it, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import {
  HumanInterventionBadge,
  HumanInterventionAlert,
  getHumanInterventionName,
  isHumanInterventionRequired,
} from './HumanInterventionBadge';
import { stripAssigneeIdSuffix } from '../nameDisplay';

afterEach(async () => { cleanup(); await act(async () => { await i18n.changeLanguage('zh-CN'); }); });

it('keeps human guidance and raw names readable across languages without decorative image names', async () => {
  const item = { statusCategory: 'PENDING_DECISION', assigneeType: 'HUMAN' as const, assigneeRef: 1, assigneeName: '<raw user>' };
  render(<><HumanInterventionBadge item={item} /><HumanInterventionAlert item={item} /></>);
  expect(screen.queryAllByRole('img')).toHaveLength(0);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getAllByText(/<raw user>/)).toHaveLength(1);
  expect(screen.getByText('Human action')).toBeInTheDocument();
  expect(screen.queryAllByRole('img')).toHaveLength(0);
});

describe('getHumanInterventionName', () => {
  it('marks external pending decisions as unclaimed without naming a local owner', () => {
    const item = { statusCategory: 'PENDING_DECISION', assigneeType: 'EXTERNAL' as const,
      assigneeRef: 0, assigneeName: 'Source owner' };
    expect(getHumanInterventionName(item)).toBe('Unclaimed');
    expect(getHumanInterventionName({ ...item, statusCategory: 'IN_PROGRESS' })).toBeNull();
  });
  it('returns display name for a pending-decision workitem assigned to a human', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    })).toBe('Cai He');
  });

  it('falls back to assigneeName when display name is missing', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: null,
    })).toBe('caihe');
  });

  it('falls back to user id when no names exist', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: null, assigneeDisplayName: null,
    })).toBe('User 10000');
  });

  it('shows a pending human answer while preserving the agent assignee', async () => {
    const item = {
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'AGENT' as const, assigneeRef: 40013, assigneeName: 'Coder-01', assigneeDisplayName: 'Coder-01',
    };
    expect(getHumanInterventionName(item)).toBe('Awaiting an answer');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    expect(getHumanInterventionName(item)).toBe('Awaiting an answer');
  });

  it('returns null when no human is explicitly assigned', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null, assigneeDisplayName: null,
    })).toBeNull();
  });

  it('returns null outside the pending-decision category even for human assignees (spec 3.2)', () => {
    const base = {
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN' as const, assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    };
    expect(getHumanInterventionName({ ...base, statusCategory: 'NEW' })).toBeNull();
    expect(getHumanInterventionName({ ...base, statusCategory: 'IN_PROGRESS' })).toBeNull();
    expect(getHumanInterventionName({ ...base, statusCategory: 'DONE' })).toBeNull();
    expect(getHumanInterventionName({ ...base, statusCategory: 'CANCELED' })).toBeNull();
    expect(getHumanInterventionName({ ...base, statusCategory: null })).toBeNull();
  });

  it('ignores status names entirely (names are display-only, spec 3.1/3.2)', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION', statusName: 'Done',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    } as Parameters<typeof getHumanInterventionName>[0])).toBe('Cai He');
    expect(getHumanInterventionName({
      statusCategory: 'DONE', statusName: 'In Development',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    } as Parameters<typeof getHumanInterventionName>[0])).toBeNull();
  });

  it('drops a trailing employee-id suffix from the display name', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He(10000)',
    })).toBe('Cai He');
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He（10000）',
    })).toBe('Cai He');
  });

  it('drops the employee-id suffix from the assigneeName fallback too', () => {
    expect(getHumanInterventionName({
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe(10000)', assigneeDisplayName: null,
    })).toBe('caihe');
  });
});

describe('isHumanInterventionRequired', () => {
  it('is true only for the pending-decision category (same condition as "Pending decision")', () => {
    expect(isHumanInterventionRequired({ statusCategory: 'PENDING_DECISION' })).toBe(true);
    expect(isHumanInterventionRequired({ statusCategory: 'NEW' })).toBe(false);
    expect(isHumanInterventionRequired({ statusCategory: 'IN_PROGRESS' })).toBe(false);
    expect(isHumanInterventionRequired({ statusCategory: 'DONE' })).toBe(false);
    expect(isHumanInterventionRequired({ statusCategory: 'CANCELED' })).toBe(false);
    expect(isHumanInterventionRequired({ statusCategory: null })).toBe(false);
    expect(isHumanInterventionRequired({})).toBe(false);
  });
});

describe('stripAssigneeIdSuffix', () => {
  it('strips trailing parenthesized numeric ids (half/full-width)', () => {
    expect(stripAssigneeIdSuffix('Cai He(10000)')).toBe('Cai He');
    expect(stripAssigneeIdSuffix('Cai He（10000）')).toBe('Cai He');
    expect(stripAssigneeIdSuffix('Human (10000)')).toBe('Human');
  });

  it('keeps names without a numeric id suffix untouched', () => {
    expect(stripAssigneeIdSuffix('Cai He')).toBe('Cai He');
    expect(stripAssigneeIdSuffix('Coder-01')).toBe('Coder-01');
    expect(stripAssigneeIdSuffix('Cai He(product)')).toBe('Cai He(product)');
  });

  it('keeps the original value when stripping would leave it empty', () => {
    expect(stripAssigneeIdSuffix('(10000)')).toBe('(10000)');
  });
});

describe('HumanInterventionBadge', () => {
  it('renders the warning tag without the assignee name for a pending-decision workitem', () => {
    render(<HumanInterventionBadge item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    }} />);
    expect(screen.getByText('Human action')).toBeInTheDocument();
  });

  it('renders the tag without the employee id when the display name carries one', () => {
    render(<HumanInterventionBadge item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He(10000)',
    }} />);
    expect(screen.getByText('Human action')).toBeInTheDocument();
    expect(screen.queryByText(/Cai He\(10000\)/)).not.toBeInTheDocument();
  });

  it('shows pending input without pretending the agent is a human assignee', () => {
    render(<HumanInterventionBadge item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'AGENT', assigneeRef: 40013, assigneeName: 'Coder-01',
    }} />);
    expect(screen.getByText('Human action')).toBeInTheDocument();
    expect(screen.queryByText('Coder-01')).not.toBeInTheDocument();
  });

  it('renders nothing when assigneeRef is null', () => {
    const { container } = render(<HumanInterventionBadge item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null,
    }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for human assignees outside the pending-decision category', () => {
    const base = {
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN' as const, assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    };
    const created = render(<HumanInterventionBadge item={{ ...base, statusCategory: 'NEW' }} />);
    expect(created.container).toBeEmptyDOMElement();
    const done = render(<HumanInterventionBadge item={{ ...base, statusCategory: 'DONE', statusName: 'In Development' }} />);
    expect(done.container).toBeEmptyDOMElement();
    const canceled = render(<HumanInterventionBadge item={{ ...base, statusCategory: 'CANCELED' }} />);
    expect(canceled.container).toBeEmptyDOMElement();
  });
});

describe('HumanInterventionAlert', () => {
  it('shows an unclaimed badge and ownership guidance for external pending decisions', () => {
    const item = { statusCategory: 'PENDING_DECISION', assigneeType: 'EXTERNAL' as const,
      assigneeRef: 0, assigneeName: null };
    render(<><HumanInterventionBadge item={item} /><HumanInterventionAlert item={item} /></>);
    expect(screen.getByText('Human action')).toBeInTheDocument();
    expect(screen.getByText('Human intervention required: Unclaimed')).toBeInTheDocument();
    expect(screen.getByText('This work item has no local owner. Assign a person to take over or an agent to continue delivery.')).toBeInTheDocument();
  });
  it('renders the alert with name and guidance for a pending-decision workitem', () => {
    render(<HumanInterventionAlert item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    }} />);
    expect(screen.getByText('Human intervention required: Cai He')).toBeInTheDocument();
    expect(screen.getByText('This work item is assigned to a person. Handle it, provide decisions, or reassign it to an agent to continue delivery.')).toBeInTheDocument();
  });

  it('renders the alert without the employee id when the display name carries one', () => {
    render(<HumanInterventionAlert item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He(10000)',
    }} />);
    expect(screen.getByText('Human intervention required: Cai He')).toBeInTheDocument();
    expect(screen.queryByText(/Cai He\(10000\)/)).not.toBeInTheDocument();
  });

  it('guides the user to answer the running agent instead of reassigning it', () => {
    render(<HumanInterventionAlert item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'AGENT', assigneeRef: 40013, assigneeName: 'Coder-01',
    }} />);
    expect(screen.getByText(/The agent is waiting for a human answer/)).toBeInTheDocument();
  });

  it('renders nothing when assigneeRef is null', () => {
    const { container } = render(<HumanInterventionAlert item={{
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN', assigneeRef: null, assigneeName: null,
    }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for human assignees outside the pending-decision category', () => {
    const base = {
      statusCategory: 'PENDING_DECISION',
      assigneeType: 'HUMAN' as const, assigneeRef: 10000, assigneeName: 'caihe', assigneeDisplayName: 'Cai He',
    };
    const created = render(<HumanInterventionAlert item={{ ...base, statusCategory: 'NEW' }} />);
    expect(created.container).toBeEmptyDOMElement();
    const done = render(<HumanInterventionAlert item={{ ...base, statusCategory: 'DONE' }} />);
    expect(done.container).toBeEmptyDOMElement();
    const canceled = render(<HumanInterventionAlert item={{ ...base, statusCategory: 'CANCELED' }} />);
    expect(canceled.container).toBeEmptyDOMElement();
  });
});
