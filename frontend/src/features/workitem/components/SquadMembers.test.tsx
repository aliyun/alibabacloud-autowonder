import { describe, expect, it } from 'vitest';
import { act } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SquadMembers } from './SquadMembers';
import type { Participant } from '@/shared/types/workitem';

describe('SquadMembers', () => {
  it('renders full agent identity and executor-derived online state', async () => {
    const participants: Participant[] = [
      {
        userId: 41,
        name: 'Agent Dev',
        displayId: '41',
        role: 'AGENT',
        roleName: 'Development squad member',
        isAgent: true,
        online: false,
        status: 'ONLINE',
        executorStatus: 'OFFLINE',
      },
      {
        userId: 42,
        name: 'Agent CR',
        displayId: '42',
        role: 'AGENT',
        roleName: 'Development squad member',
        isAgent: true,
        online: true,
        status: 'ONLINE',
        executorStatus: 'BUSY',
      },
    ];

    render(<SquadMembers participants={participants} />);

    expect(screen.getByText('Agent Dev')).toBeInTheDocument();
    expect(screen.getByText('41 · Squad member')).toBeInTheDocument();
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByText('Agent CR')).toBeInTheDocument();
    expect(screen.getByText('42 · Squad member')).toBeInTheDocument();
    expect(screen.getByText('Running')).toBeInTheDocument();
    expect(screen.queryByText(/Executor:/)).not.toBeInTheDocument();
    await userEvent.hover(screen.getByText('Running', { selector: '.aw-task-status' }));
    expect(await screen.findByText('Agent status: Online · Executor: Running')).toBeInTheDocument();
  });

  it('separates human participants from development squad members', async () => {
    const user = userEvent.setup();
    const participants: Participant[] = [
      {
        userId: 41,
        targetType: 'AGENT',
        name: 'Agent Dev',
        displayId: '41',
        role: 'AGENT',
        roleName: 'Development squad member',
        isAgent: true,
        online: false,
        status: 'ONLINE',
        executorStatus: 'OFFLINE',
      },
      {
        userId: 10000,
        name: 'Cai He',
        displayId: '10000',
        role: 'HUMAN',
        roleName: 'Human',
        isAgent: false,
        online: false,
        status: '0',
        executorStatus: 'OFFLINE',
      },
    ];

    render(<SquadMembers participants={participants} />);

    expect(screen.getByRole('tablist', { name: 'Members' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Agents' })).toBeInTheDocument();
    expect(screen.getByText('Agent Dev')).toBeInTheDocument();
    expect(screen.queryByText('Cai He')).not.toBeInTheDocument();
    expect(screen.getByText('Offline', { selector: '.aw-task-status' })).toBeInTheDocument();
    expect(screen.getByLabelText('Agent avatar')).toHaveTextContent('A');

    await act(async () => {
      await user.click(screen.getByRole('tab', { name: 'Humans' }));
    });

    expect(await screen.findByText('Cai He')).toBeInTheDocument();
    expect(screen.getByText('10000 · Human')).toBeInTheDocument();
    expect(screen.getByLabelText('Human participant avatar')).toHaveTextContent('C');
    expect(screen.queryByText('Agent Dev')).not.toBeInTheDocument();
    expect(screen.queryByText('Offline')).not.toBeInTheDocument();
    expect(screen.queryByText(/Executor:/)).not.toBeInTheDocument();
  });
});

it('switches coded participant identities and runtime statuses, preserving unknown role text and authored names', async () => {
  const { i18n } = await import('@/shared/i18n');
  const participants: Participant[] = [
    { userId: 1, name: '<em>员工</em>', role: 'AGENT', roleName: 'Development squad member', isAgent: true, online: false, status: 'PENDING_REVIEW', executorStatus: 'OFFLINE' },
    { userId: 2, name: '<b>自定义</b>', targetType: 'CUSTOM', role: 'CUSTOM', roleName: '<em>My identity</em>', isAgent: true, online: true, status: 'constructor', executorStatus: 'CUSTOM_STATE' },
    { userId: 3, name: 'User original name', role: 'HUMAN', roleName: 'Human', isAgent: false, online: false },
  ];
  const { container } = render(<SquadMembers participants={participants} />);
  await act(async () => { await i18n.changeLanguage('en-US'); });
  try {
    expect(screen.getByText('1 · Squad member')).toBeInTheDocument();
    expect(screen.getByText('Offline', { selector: '.aw-task-status' })).toBeInTheDocument();
    expect(screen.getByText('2 · <em>My identity</em>')).toBeInTheDocument();
    expect(screen.getByText('CUSTOM_STATE', { selector: '.aw-task-status' })).toBeInTheDocument();
    await userEvent.hover(screen.getByText('Offline', { selector: '.aw-task-status' }));
    expect(await screen.findByText('Agent status: Pending review · Executor: Offline')).toBeInTheDocument();
    await userEvent.hover(screen.getByText('CUSTOM_STATE', { selector: '.aw-task-status' }));
    expect(await screen.findByText('Agent status: constructor · Executor: CUSTOM_STATE')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Agent avatar').map((el) => el.textContent)).toEqual(['员', '自']);
    await userEvent.click(screen.getByRole('tab', { name: 'Humans' }));
    expect(screen.getByText('3 · Human')).toBeInTheDocument();
    expect(screen.getByText('User original name')).toBeInTheDocument();
    expect(container.querySelector('em')).toBeNull();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
    expect(screen.getByText('3 · Human')).toBeInTheDocument();
  } finally { await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
});
