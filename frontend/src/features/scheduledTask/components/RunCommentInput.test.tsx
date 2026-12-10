import { afterEach as resetAfterEach } from 'vitest';
import { act, waitFor } from '@testing-library/react';
import { i18n } from '@/shared/i18n';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

let mockCandidates: ScheduledRunMentionCandidate[] = [];
const mentionCandidatesMock = vi.fn();

vi.mock('../hooks', () => ({
  useScheduledTaskRunMentionCandidates: (...args: unknown[]) => mentionCandidatesMock(...args),
}));

import { RunCommentInput } from './RunCommentInput';
import type { ScheduledRunCommentBody, ScheduledRunMentionCandidate } from '../types';

function buildCandidates(): ScheduledRunMentionCandidate[] {
  return [
    { userId: 12, targetType: 'AGENT', name: 'Bug analysis agent', displayId: '40013', isAgent: true, online: true, mentionable: true, mentionDisabledReason: null },
    { userId: 21, targetType: 'AGENT', name: 'Archive agent', displayId: '40021', isAgent: true, online: false, mentionable: false, mentionDisabledReason: 'Not in this run’s frozen snapshot; cannot trigger execution with @' },
    { userId: 5, targetType: 'HUMAN', name: 'Zhang San', displayId: null, isAgent: false, online: true, mentionable: true, mentionDisabledReason: null },
  ];
}

function getTextArea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText(/Comment on this run/) as HTMLTextAreaElement;
}

function openMentionMenu(value: string): HTMLTextAreaElement {
  const textarea = getTextArea();
  fireEvent.change(textarea, { target: { value, selectionStart: value.length } });
  fireEvent.keyUp(textarea);
  return textarea;
}

function submitPayload(onSubmit: ReturnType<typeof vi.fn>): ScheduledRunCommentBody {
  return onSubmit.mock.calls[0][0] as ScheduledRunCommentBody;
}

beforeEach(() => {
  mockCandidates = buildCandidates();
  mentionCandidatesMock.mockReset();
  mentionCandidatesMock.mockImplementation(() => ({ data: mockCandidates, isLoading: false }));
});

describe('RunCommentInput mention menu', () => {
  it('loads mention candidates only after the @ trigger appears', () => {
    render(<RunCommentInput runId={10482} onSubmit={vi.fn()} />);
    expect(mentionCandidatesMock).toHaveBeenLastCalledWith(10482, null, false);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    openMentionMenu('@');
    expect(mentionCandidatesMock).toHaveBeenLastCalledWith(10482, '', true);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('selects a frozen agent with Enter and submits it as targetAgentIds', () => {
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    const textarea = openMentionMenu('@');

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveAttribute('aria-current', 'true');

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(textarea.value).toBe('@Bug analysis agent ');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submitPayload(onSubmit)).toEqual({
      contentMd: '@Bug analysis agent',
      targetAgentIds: [12],
      targetHumanIds: [],
    });
  });

  it('selects a human with the mouse and only submits targetHumanIds', () => {
    mockCandidates = [
      { userId: 5, targetType: 'HUMAN', name: 'Zhang San', displayId: null, isAgent: false, online: true, mentionable: true, mentionDisabledReason: null },
    ];
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    openMentionMenu('@');

    fireEvent.click(screen.getByRole('menuitem', { name: /Zhang San/ }));
    expect(getTextArea().value).toBe('@Zhang San ');

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(submitPayload(onSubmit)).toEqual({
      contentMd: '@Zhang San',
      targetAgentIds: [],
      targetHumanIds: [5],
    });
  });

  it('greys out non-frozen participants with a reason and skips them in keyboard navigation', () => {
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    const textarea = openMentionMenu('@');

    const items = screen.getAllByRole('menuitem');
    const disabledItem = items[1];
    expect(disabledItem).toBeDisabled();
    expect(disabledItem).toHaveAttribute('aria-disabled', 'true');
    expect(disabledItem.textContent).toContain('Not in this run’s frozen snapshot; cannot trigger execution with @');
    expect(disabledItem).not.toHaveAttribute('aria-current');

    fireEvent.click(disabledItem);
    expect(textarea.value).toBe('@');

    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    const afterArrowDown = screen.getAllByRole('menuitem');
    expect(afterArrowDown[1]).not.toHaveAttribute('aria-current');
    expect(afterArrowDown[2]).toHaveAttribute('aria-current', 'true');

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(textarea.value).toBe('@Zhang San ');

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(submitPayload(onSubmit)).toEqual({
      contentMd: '@Zhang San',
      targetAgentIds: [],
      targetHumanIds: [5],
    });
  });

  it('wraps around with ArrowUp and closes the menu with Escape', () => {
    render(<RunCommentInput runId={10482} onSubmit={vi.fn()} />);
    const textarea = openMentionMenu('@');
    expect(screen.getAllByRole('menuitem')[0]).toHaveAttribute('aria-current', 'true');

    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    const items = screen.getAllByRole('menuitem');
    expect(items[items.length - 1]).toHaveAttribute('aria-current', 'true');

    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(textarea.value).toBe('@');
  });

  it('filters candidates by the typed query and forwards it to the candidate endpoint', () => {
    render(<RunCommentInput runId={10482} onSubmit={vi.fn()} />);
    openMentionMenu('@Zhang');
    expect(mentionCandidatesMock).toHaveBeenLastCalledWith(10482, 'Zhang', true);

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain('Zhang San');
  });

  it('submits a plain comment with empty targets', () => {
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    const textarea = getTextArea();

    fireEvent.change(textarea, { target: { value: 'Please add the failure logs', selectionStart: 27 } });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(submitPayload(onSubmit)).toEqual({
      contentMd: 'Please add the failure logs',
      targetAgentIds: [],
      targetHumanIds: [],
    });
    expect(textarea.value).toBe('');
  });

  it('drops the target once the mention text is removed before submitting', () => {
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    const textarea = openMentionMenu('@');
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(textarea.value).toBe('@Bug analysis agent ');

    fireEvent.change(textarea, { target: { value: 'OK', selectionStart: 2 } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submitPayload(onSubmit)).toEqual({
      contentMd: 'OK',
      targetAgentIds: [],
      targetHumanIds: [],
    });
  });

  it('sends the comment with Enter when the mention menu is closed', () => {
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    const textarea = getTextArea();

    fireEvent.change(textarea, { target: { value: 'Continue observing', selectionStart: 18 } });
    fireEvent.keyDown(textarea, { key: 'Enter' });

    expect(submitPayload(onSubmit)).toEqual({
      contentMd: 'Continue observing',
      targetAgentIds: [],
      targetHumanIds: [],
    });
  });

  it('groups the current run squad first and labels every squad name', () => {
    mockCandidates = [
      { userId: 12, targetType: 'AGENT', name: 'Bug analysis agent', displayId: '40013', isAgent: true, online: true, mentionable: true, squadName: 'Delivery squad 1', currentSquad: true },
      { userId: 21, targetType: 'AGENT', name: 'Archive agent', displayId: '40021', isAgent: true, online: false, mentionable: false, mentionDisabledReason: 'Not in this run’s frozen snapshot; cannot trigger execution with @', squadName: 'Other squad', currentSquad: false },
      { userId: 5, targetType: 'HUMAN', name: 'Zhang San', displayId: null, isAgent: false, online: true, mentionable: true },
    ];
    const onSubmit = vi.fn();
    render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
    openMentionMenu('@');

    const menu = screen.getByRole('menu');
    expect(menu.querySelector('.aw-mm-group-label')?.textContent).toBe('Current delivery squadDelivery squad 1');
    expect(within(menu).getByText('Other squad members')).toBeInTheDocument();

    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Bug analysis agent');
    expect(items[0]).toHaveTextContent('Delivery squad 1');
    expect(items[1]).toHaveTextContent('Archive agent');
    expect(items[1]).toHaveTextContent('Other squad');
    expect(items[2]).toHaveTextContent('Zhang San');

    fireEvent.click(items[0]);
    expect(getTextArea().value).toBe('@Bug analysis agent ');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('falls back to a bare current-squad header when the squad name is missing', () => {
    mockCandidates = [
      { userId: 33, targetType: 'AGENT', name: 'Unnamed squad assistant', isAgent: true, online: true, mentionable: true, currentSquad: true, squadName: null },
    ];
    render(<RunCommentInput runId={10482} onSubmit={vi.fn()} />);
    openMentionMenu('@');
    expect(screen.getByRole('menu').querySelector('.aw-mm-group-label')?.textContent).toBe('Current delivery squad');
  });
});

it('switches an open mention menu without losing targets, caret, draft or raw names/reasons', async () => {
  mockCandidates = [
    { userId: 12, targetType: 'AGENT', name: '<b>Engineer</b>', online: false, mentionable: true },
    { userId: 5, targetType: 'HUMAN', name: 'Zhang San', mentionable: true },
    { userId: 21, targetType: 'AGENT', name: 'Custom', mentionable: false, mentionDisabledReason: '<b>Backend reason</b>' },
    { userId: 22, targetType: 'AGENT', name: 'Not frozen', mentionable: false },
  ];
  const onSubmit = vi.fn();
  const { container } = render(<RunCommentInput runId={10482} onSubmit={onSubmit} />);
  const textarea = openMentionMenu('@');
  fireEvent.keyDown(textarea, { key: 'Enter' });
  await waitFor(() => expect(textarea.selectionStart).toBe(textarea.value.length));
  fireEvent.change(textarea, { target: { value: '@<b>Engineer</b> @', selectionStart: 18 } });
  fireEvent.keyDown(textarea, { key: 'ArrowDown' });
  const caret = textarea.selectionStart;
  await act(() => i18n.changeLanguage('en-US'));
  expect(screen.getByRole('textbox', { name: 'Comment on this run' })).toBe(textarea);
  expect(textarea.value).toBe('@<b>Engineer</b> @');
  expect(textarea.selectionStart).toBe(caret);
  expect(screen.getByRole('menuitem', { name: /Zhang San Human/ })).toHaveAttribute('aria-current', 'true');
  expect(screen.getByRole('menuitem', { name: /Engineer.*Agent.*Offline/ })).toBeEnabled();
  expect(screen.getByRole('menuitem', { name: /Custom.*<b>Backend reason<\/b>/ })).toBeDisabled();
  expect(screen.getByRole('menuitem', { name: /Not frozen.*Not in this run’s frozen snapshot/ })).toBeDisabled();
  expect(container.querySelector('b')).toBeNull();
  fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.keyDown(textarea, { key: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(submitPayload(onSubmit)).toEqual({ contentMd: '@<b>Engineer</b> @Zhang San', targetAgentIds: [12], targetHumanIds: [5] });
  await act(() => i18n.changeLanguage('zh-CN'));
});

resetAfterEach(async () => { await act(() => i18n.changeLanguage('zh-CN')); });
