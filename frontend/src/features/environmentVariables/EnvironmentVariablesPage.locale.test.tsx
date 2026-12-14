import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { message } from 'antd';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { i18n } from '@/shared/i18n';
import * as api from './api';
import { EnvironmentVariablesPage } from './EnvironmentVariablesPage';
const variable = { id: 11, name: 'API_TOKEN', value: '**', description: 'Deploy<img src=x>', gmtCreate: '2026-09-16T10:00:00Z', gmtModified: '2026-09-17T10:00:00Z', version: 0 } as const;
const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', data });
const language = (locale: string) => act(async () => { await i18n.changeLanguage(locale); });
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/settings/environment-variables', element: <EnvironmentVariablesPage /> }], { initialEntries: ['/settings/environment-variables?keep=raw'] });
  return { client, router, ...render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>) };
}
describe('environment variable locale boundary', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'raw', description: '' }, 'ADMIN');
    server.use(http.get('/api/environment-variables', () => ok([variable, { ...variable, id: 12, name: 'INVALID_DATE', gmtModified: 'raw-invalid-date' }])));
  });
  afterEach(async () => { vi.restoreAllMocks(); message.destroy(); await i18n.changeLanguage('zh-CN'); });
  it('updates actual loading and empty labels without a new request', async () => {
    let finish!: (value: never[]) => void;
    const pending = new Promise<never[]>(resolve => { finish = resolve; });
    const list = vi.spyOn(api, 'listEnvironmentVariables').mockImplementation(() => pending);
    mount(); await screen.findByText('Loading environment variables');
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    await language('en-US'); expect(screen.getByText('Loading environment variables')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
    await act(async () => { finish([]); }); await screen.findByText('No environment variables');
    expect(list).toHaveBeenCalledOnce();
    await language('zh-CN'); expect(screen.getByText('No environment variables')).toBeInTheDocument();
  });
  it('keeps cached route validation and replacement draft across switches', async () => {
    const list = vi.spyOn(api, 'listEnvironmentVariables');
    const update = vi.spyOn(api, 'updateEnvironmentVariable').mockResolvedValue(variable);
    const { client, router, container } = mount();
    const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Replace current value' }));
    const name = screen.getByLabelText('Name'), value = screen.getByLabelText('New value'), description = screen.getByLabelText('Description');
    await userEvent.clear(name); await userEvent.type(name, '9INVALID');
    await userEvent.type(value, 'replacement-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Use letters, digits and underscores; the name cannot start with a digit');
    const requests = list.mock.calls.length;
    for (const locale of ['en-US', 'zh-CN'] as const) {
      await language(locale);
      expect(screen.getByRole('dialog', { name: 'Edit environment variable' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
      expect(screen.getByLabelText('Name')).toBe(name); expect(name).toHaveValue('9INVALID');
      expect(screen.getByLabelText('New value')).toBe(value); expect(value).toHaveValue('replacement-secret');
      expect(description).toHaveValue('Deploy<img src=x>');
      expect(screen.getByRole('checkbox', { name: 'Replace current value' })).toBeChecked();
      await screen.findByText('Use letters, digits and underscores; the name cannot start with a digit');
      expect(within(row).getByText('**')).toBeInTheDocument();
      expect(within(row).getByText(new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false }).format(new Date(variable.gmtModified)))).toBeInTheDocument();
      expect(screen.getByText('raw-invalid-date')).toBeInTheDocument();
      expect(list).toHaveBeenCalledTimes(requests); expect(container.querySelector('img')).toBeNull();
    }
    screen.getByRole('button', { name: 'Show value' }).focus(); await userEvent.keyboard('{Enter}');
    expect(value).toHaveAttribute('type', 'text'); expect(screen.getByRole('button', { name: 'Hide value' })).toBeInTheDocument();
    await language('en-US'); expect(screen.getByRole('button', { name: 'Hide value' })).toBeInTheDocument();
    await userEvent.clear(name); await userEvent.type(name, 'RAW_KEY'); await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(11, { name: 'RAW_KEY', description: 'Deploy<img src=x>', updateValue: true, value: 'replacement-secret' }));
    expect(router.state.location.search).toBe('?keep=raw'); expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data))).not.toContain('replacement-secret');
  }, 20000);
  it('retranslates held own errors while preserving raw errors and create draft', async () => {
    // The raw Error message stays distinct from the owned fallback copy so raw passthrough remains observable.
    vi.spyOn(api, 'createEnvironmentVariable').mockRejectedValueOnce(null).mockRejectedValueOnce(new Error('Save failed, please retry'));
    mount(); await screen.findByText('API_TOKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    const name = screen.getByLabelText('Name'), value = screen.getByLabelText('Value');
    await userEvent.type(name, 'RAW_KEY'); await userEvent.type(value, 'raw-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Create' })); await screen.findByText('Save failed. Please try again');
    await language('en-US'); expect(screen.getByText('Save failed. Please try again')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBe(name); expect(value).toHaveValue('raw-secret');
    await language('zh-CN'); expect(screen.getByText('Save failed. Please try again')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create' })); await screen.findByText('Save failed, please retry');
    await language('en-US'); expect(screen.getByText('Save failed, please retry')).toBeInTheDocument();
  });
  it('keeps delayed delete fallback reactive', async () => {
    let reject!: (error: unknown) => void;
    const pending = new Promise<never>((_, fail) => { reject = fail; });
    vi.spyOn(api, 'deleteEnvironmentVariable').mockImplementation(() => pending);
    mount(); const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    await language('en-US'); await act(async () => { reject(null); });
    await screen.findByText('Delete failed. Please try again');
    await language('zh-CN'); expect(screen.getByText('Delete failed. Please try again')).toBeInTheDocument();
  });
  it.each(['create', 'update', 'delete'] as const)('uses completion locale for delayed %s', async operation => {
    let finish!: () => void; const pending = new Promise<void>(resolve => { finish = resolve; });
    const success = vi.spyOn(message, 'success');
    vi.spyOn(api, 'createEnvironmentVariable').mockImplementation(async () => { await pending; return variable; });
    vi.spyOn(api, 'updateEnvironmentVariable').mockImplementation(async () => { await pending; return variable; });
    vi.spyOn(api, 'deleteEnvironmentVariable').mockImplementation(() => pending);
    mount(); const row = await screen.findByRole('row', { name: /API_TOKEN/ });
    if (operation === 'delete') {
      await userEvent.click(within(row).getByRole('button', { name: 'Delete API_TOKEN' })); await userEvent.click(screen.getByRole('button', { name: 'Confirm deletion' }));
    } else {
      await userEvent.click(operation === 'create' ? screen.getByRole('button', { name: 'Add environment variable' }) : within(row).getByRole('button', { name: 'Edit API_TOKEN' }));
      if (operation === 'create') await userEvent.type(screen.getByLabelText('Name'), 'RAW_KEY');
      await userEvent.click(screen.getByRole('button', { name: operation === 'create' ? 'Create' : 'Save' }));
    }
    await language('en-US'); await act(async () => { finish(); });
    await waitFor(() => expect(success).toHaveBeenCalledWith({ create: 'Environment variable created', update: 'Environment variable updated', delete: 'Environment variable deleted' }[operation]));
  });
  it('translates the PAT preset and mount status labels', async () => {
    mount(); await screen.findByText('API_TOKEN');
    expect(screen.getByRole('columnheader', { name: 'Mount status' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    expect(screen.getByRole('button', { name: 'Switch back to custom' })).toBeInTheDocument();
    await language('en-US');
    expect(screen.getByRole('columnheader', { name: 'Mount status' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Qoder API key (PAT)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch back to custom' })).toBeInTheDocument();
    await language('zh-CN');
    expect(screen.getByRole('button', { name: 'Qoder API key (PAT)' })).toBeInTheDocument();
  });

  it('renders a preset description through its system label key', async () => {
    server.use(http.get('/api/environment-variables', () => ok([{
      ...variable,
      name: 'QODER_PERSONAL_ACCESS_TOKEN',
      descriptionLabelKey: 'envPreset.qoder',
    }])));
    mount();
    expect(await screen.findByText(/Qoder API key \(PAT\) used by executors to authenticate at startup/)).toBeInTheDocument();
    await language('en-US');
    expect(screen.getByText(/Qoder API key \(PAT\) used by executors/)).toBeInTheDocument();
  });

  it('declares the preset source only while the preset description is unchanged', async () => {
    const create = vi.spyOn(api, 'createEnvironmentVariable').mockResolvedValue(variable);
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.type(screen.getByLabelText('Value'), 'pat-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0][0]).toMatchObject({
      name: 'QODER_PERSONAL_ACCESS_TOKEN',
      presetKey: 'qoder',
    });
  });

  it('drops the preset source after the description is rewritten', async () => {
    const create = vi.spyOn(api, 'createEnvironmentVariable').mockResolvedValue(variable);
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'Add environment variable' }));
    await userEvent.click(screen.getByRole('button', { name: 'Qoder API key (PAT)' }));
    await userEvent.type(screen.getByLabelText('Value'), 'pat-secret');
    const description = screen.getByLabelText('Description');
    await userEvent.clear(description);
    await userEvent.type(description, 'Custom description');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create.mock.calls[0][0].presetKey).toBeUndefined();
  });
});
