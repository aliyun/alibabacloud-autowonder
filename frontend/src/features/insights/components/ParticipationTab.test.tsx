import { Modal, message } from 'antd';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { LocaleProvider } from '@/shared/i18n/LocaleProvider';
import { AppearanceProvider } from '@/shared/theme/AppearanceProvider';
import { i18n } from '@/shared/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ParticipationTab } from './ParticipationTab';
import { useForceRefreshParticipation, useHumanAgentParticipation, useHumanAgentSlowTail } from '../hooks';
import dayjs from 'dayjs';
vi.mock('../hooks', () => ({
  useHumanAgentParticipation: vi.fn(),
  useForceRefreshParticipation: vi.fn(() => ({ mutate: vi.fn() })),
  useHumanAgentSlowTail: vi.fn(() => ({ data: { items: [] }, isLoading: false })),
}));
it('keeps the date control available when data is empty or fails and omits granularity', async () => {
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data: { available: false }, isLoading: false } as ReturnType<typeof useHumanAgentParticipation>);
  const { container, rerender } = render(<ParticipationTab />);
  expect(screen.getAllByLabelText('Statistics date range')).toHaveLength(2);
  expect(useHumanAgentParticipation).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), 'ALL');
  expect(container.querySelector('.participation-controls .ant-segmented')).toBeNull();
  const refetch = vi.fn();
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ isError: true, refetch } as unknown as ReturnType<typeof useHumanAgentParticipation>);
  rerender(<ParticipationTab />);
  await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
  expect(refetch).toHaveBeenCalledOnce();
});

it('releases the end date bound to today so the realtime tail is selectable', async () => {
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data: { available: true, sampleSize: 1 }, isLoading: false } as ReturnType<typeof useHumanAgentParticipation>);
  render(<ParticipationTab />);

  await userEvent.click(screen.getAllByLabelText('Statistics date range')[0]);
  const today = dayjs().format('YYYY-MM-DD');
  const cell = await waitFor(() => {
    const found = document.querySelector(`.ant-picker-cell[title="${today}"]`) as HTMLElement | null;
    expect(found).not.toBeNull();
    return found!;
  });
  expect(cell.className).not.toContain('ant-picker-cell-disabled');
});

it('renders only completion stat cards, labels the slow tail as top 10 and exposes scope on demand', async () => {
  const data = { available: true, sampleSize: 2, medianTotalSeconds: 60, agentWorkitemCount: 1, identifiedCompletedCount: 3,
    exclusions: { MISSING_CREATE: 1 }, average: { totalDurationSeconds: 90, humanDurationSeconds: 30, agentDurationSeconds: 60 }, trend: [] };
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data, isLoading: false } as unknown as ReturnType<typeof useHumanAgentParticipation>);
  const { container } = render(<ParticipationTab />);
  expect(screen.getByText('50.0%')).toBeInTheDocument();
  expect(container.querySelectorAll('.participation-stat')).toHaveLength(4);
  expect(container.querySelector('.participation-stats')).not.toHaveTextContent('Agent average conversation execution duration');
  expect(screen.getByText('Top 10')).toBeInTheDocument();
  await userEvent.hover(screen.getByRole('button', { name: 'View Human–Agent participation methodology' }));
  const tooltip = await screen.findByRole('tooltip');
  expect(tooltip).toHaveTextContent('Same source as Average duration under Pipeline health on the realtime dashboard: a shared T+1 snapshot fact layer, with a live tail for today.');
  expect(tooltip).not.toHaveTextContent('Missing creation event');
});

beforeEach(async () => { await i18n.changeLanguage('zh-CN'); });
afterEach(async () => { act(() => { Modal.destroyAll(); message.destroy(); }); cleanup(); localStorage.clear(); vi.restoreAllMocks(); await i18n.changeLanguage('zh-CN'); });

it('switches a cached participation tab without changing its date-only payload and uses completion-time feedback', async () => {
  const mutate = vi.fn();
  vi.mocked(useForceRefreshParticipation).mockReturnValue({ mutate } as unknown as ReturnType<typeof useForceRefreshParticipation>);
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data: { available: false }, isLoading: false } as ReturnType<typeof useHumanAgentParticipation>);
  const confirm = vi.spyOn(Modal, 'confirm').mockReturnValue({ destroy: vi.fn(), update: vi.fn() });
  const success = vi.spyOn(message, 'success');
  const error = vi.spyOn(message, 'error');
  const router = createMemoryRouter([{ path: '/', element: <ParticipationTab /> }]);
  render(<RouterProvider router={router} />);
  const dates = screen.getAllByLabelText('Statistics date range');
  const payload = vi.mocked(useHumanAgentParticipation).mock.calls.slice(-1)[0];
  expect(payload).toHaveLength(3);
  await userEvent.click(screen.getByRole('button', { name: /Force refresh/ }));
  confirm.mock.calls.slice(-1)[0]?.[0].onOk?.();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(screen.getAllByLabelText('Statistics date range')[0]).toBe(dates[0]);
  expect(vi.mocked(useHumanAgentParticipation).mock.calls.slice(-1)[0]).toEqual(payload);
  expect(screen.getByRole('button', { name: 'Force refresh' })).toBeInTheDocument();
  mutate.mock.calls.slice(-1)[0]?.[1].onSuccess();
  expect(success).toHaveBeenCalledWith('Refresh requested. Data will update in a few minutes.');
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
  mutate.mock.calls.slice(-1)[0]?.[1].onError();
  expect(error).toHaveBeenCalledWith('The refresh request failed. Try again later.');
});

it('updates the actual held static confirmation in place and retains its refresh callback', async () => {
  const confirm = vi.spyOn(Modal, 'confirm');
  const subscribe = vi.spyOn(i18n, 'on');
  const unsubscribe = vi.spyOn(i18n, 'off');
  localStorage.setItem('aw.locale', 'zh-CN');
  const mutate = vi.fn();
  vi.mocked(useForceRefreshParticipation).mockReturnValue({ mutate } as unknown as ReturnType<typeof useForceRefreshParticipation>);
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data: { available: false }, isLoading: false } as ReturnType<typeof useHumanAgentParticipation>);
  render(<LocaleProvider><AppearanceProvider accent="#f97316"><ParticipationTab /></AppearanceProvider></LocaleProvider>);
  await userEvent.click(screen.getByRole('button', { name: /Force refresh/ }));
  const dialog = await screen.findByRole('dialog');
  const update = vi.spyOn(confirm.mock.results.at(-1)!.value, 'update');
  const listener = subscribe.mock.calls.filter(([event]) => event === 'languageChanged').at(-1)![1];
  expect(within(dialog).getByText(i18n.t('insights:participation.refreshContent'))).toBeInTheDocument();
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ title: i18n.t('insights:participation.refreshTitle') }));
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(await within(dialog).findAllByText(i18n.t('insights:participation.refreshTitle'))).toHaveLength(2);
  expect(within(dialog).getByText(i18n.t('insights:participation.refreshContent'))).toBeInTheDocument();
  expect(within(dialog).queryByRole('img')).not.toBeInTheDocument();
  expect(mutate).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole('button', { name: i18n.t('insights:participation.confirmRefresh') }));
  expect(mutate).toHaveBeenCalledTimes(1);
  expect(mutate).toHaveBeenCalledWith(undefined, expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(unsubscribe).toHaveBeenCalledWith('languageChanged', listener);
});

it('applies the work type filter to the whole tab and persists the selection', async () => {
  const data = { available: true, sampleSize: 1, medianTotalSeconds: 60, agentWorkitemCount: 1, identifiedCompletedCount: 1,
    average: { totalDurationSeconds: 90, humanDurationSeconds: 30, agentDurationSeconds: 60 }, trend: [] };
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data, isLoading: false } as unknown as ReturnType<typeof useHumanAgentParticipation>);
  const { container } = render(<ParticipationTab />);

  const select = screen.getByRole('combobox', { name: 'Workitem type filter' });
  expect(container.querySelector('.ant-select-selection-item')).toHaveTextContent('All workitems');
  expect(vi.mocked(useHumanAgentSlowTail).mock.calls.at(-1)).toEqual([expect.any(String), expect.any(String), 'ALL']);

  await userEvent.click(select);
  const labels = await waitFor(() => {
    const found = Array.from(document.querySelectorAll('.ant-select-item-option-content'));
    expect(found.length).toBeGreaterThanOrEqual(4);
    return found.map(node => node.textContent);
  });
  expect(labels).toEqual(expect.arrayContaining(['All workitems', 'Requirement', 'Bug', 'Task']));
  const bugOption = Array.from(document.querySelectorAll('.ant-select-item-option-content'))
    .find(node => node.textContent === 'Bug') as HTMLElement;
  await userEvent.click(bugOption);

  await waitFor(() => expect(vi.mocked(useHumanAgentParticipation).mock.calls.at(-1))
    .toEqual([expect.any(String), expect.any(String), 'BUG']));
  expect(vi.mocked(useHumanAgentSlowTail).mock.calls.at(-1)).toEqual([expect.any(String), expect.any(String), 'BUG']);
  const storedKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
    .find(key => key?.endsWith(':participation.workType'));
  expect(storedKey).toBeTruthy();
  expect(localStorage.getItem(storedKey!)).toBe(JSON.stringify('BUG'));
});

it('dims the stat and chart area while a new filter result is in flight', () => {
  const data = { available: true, sampleSize: 2, medianTotalSeconds: 60, agentWorkitemCount: 1, identifiedCompletedCount: 2,
    average: { totalDurationSeconds: 90, humanDurationSeconds: 30, agentDurationSeconds: 60 }, trend: [] };
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data, isLoading: false, isFetching: true } as unknown as ReturnType<typeof useHumanAgentParticipation>);
  const { container, rerender } = render(<ParticipationTab />);
  expect(container.querySelector('.ant-spin-spinning')).not.toBeNull();
  expect(container.querySelector('.participation-stats')).not.toBeNull();

  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data, isLoading: false, isFetching: false } as unknown as ReturnType<typeof useHumanAgentParticipation>);
  rerender(<ParticipationTab />);
  expect(container.querySelector('.ant-spin-spinning')).toBeNull();
});

it('shows the filtered empty state when the selected work type has no samples', () => {
  vi.mocked(useHumanAgentParticipation).mockReturnValue({
    data: { available: true, sampleSize: 0, trend: [] },
    isLoading: false,
    isFetching: false,
  } as unknown as ReturnType<typeof useHumanAgentParticipation>);
  const { container } = render(<ParticipationTab />);

  expect(screen.getByText('No completion samples for this workitem type and date range.')).toBeInTheDocument();
  expect(container.querySelector('.participation-stat')).toBeNull();
  expect(screen.queryByText('Slow-tail work items')).toBeNull();
});

it('maps busy refresh rejections to the retry-later message and keeps the generic failure otherwise', async () => {
  const mutate = vi.fn();
  vi.mocked(useForceRefreshParticipation).mockReturnValue({ mutate } as unknown as ReturnType<typeof useForceRefreshParticipation>);
  vi.mocked(useHumanAgentParticipation).mockReturnValue({ data: { available: false }, isLoading: false } as ReturnType<typeof useHumanAgentParticipation>);
  const confirm = vi.spyOn(Modal, 'confirm').mockReturnValue({ destroy: vi.fn(), update: vi.fn() });
  const error = vi.spyOn(message, 'error');
  render(<ParticipationTab />);

  await userEvent.click(screen.getByRole('button', { name: /Force refresh/ }));
  confirm.mock.calls.slice(-1)[0]?.[0].onOk?.();
  const handlers = mutate.mock.calls.slice(-1)[0]?.[1];

  handlers.onError({ code: '10430' });
  expect(error).toHaveBeenLastCalledWith('Data is refreshing. Try again later.');
  handlers.onError({ code: '10431' });
  expect(error).toHaveBeenLastCalledWith('Data is refreshing. Try again later.');
  handlers.onError({ code: '10000' });
  expect(error).toHaveBeenLastCalledWith('The refresh request failed. Try again later.');
});
