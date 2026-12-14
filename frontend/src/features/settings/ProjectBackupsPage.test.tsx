import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { ProjectBackupsPage } from './ProjectBackupsPage';
import { useAuthStore } from '@/shared/auth/store';

const ok = (data: unknown) => HttpResponse.json({ success: true, code: '0', data });
const backup = { id: 'backup-1', status: 'SUCCEEDED', createdAt: '2026-09-10 12:00:00', ossRef: 'bucket/project-backups/1/backup-1.zip', sizeBytes: 1024 };
function renderPage() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ProjectBackupsPage />
  </QueryClientProvider>);
}

describe('ProjectBackupsPage', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'project', description: '' }, 'ADMIN');
  });

  it('creates a backup and refreshes history', async () => {
    let created = false;
    server.use(
      http.get('/api/workspaces/current/backups', () => ok(created ? [backup] : [])),
      http.post('/api/workspaces/current/backups', () => { created = true; return ok(backup); }),
    );
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /Back up to cloud now/ }));
    expect(await screen.findByText(backup.ossRef)).toBeInTheDocument();
    expect(created).toBe(true);
    expect(screen.getByRole('button', { name: /Download/ })).toBeEnabled();
  });

  it('does not fetch backup history for non-admin members', async () => {
    const fetch = vi.fn(() => ok([]));
    server.use(http.get('/api/workspaces/current/backups', fetch));
    useAuthStore.getState().setAccessLevel('READ_ONLY');
    renderPage();
    expect(screen.getByText('Only project administrators can create, view and download backups.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back up to cloud/ })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows failed backups and prevents downloading them', async () => {
    server.use(http.get('/api/workspaces/current/backups', () => ok([
      { ...backup, status: 'FAILED', ossRef: null, errorMessage: 'The Skill package file is missing' },
    ])));
    renderPage();
    expect(await screen.findByText('The Skill package file is missing')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download/ })).toBeDisabled();
  });

  it('shows the page description, archive hint and empty state before any backup exists', async () => {
    server.use(http.get('/api/workspaces/current/backups', () => ok([])));
    renderPage();
    expect(screen.getByRole('heading', { name: 'Project configuration backups' })).toBeInTheDocument();
    expect(screen.getByText("Back up this project's configuration and knowledge and download a ZIP archive for safekeeping or migration. The list polls running tasks every 5 seconds.")).toBeInTheDocument();
    expect(screen.getByText('The ZIP contains configuration JSON, Skill packages and checksums. The uncompressed limit is 64 MiB; download links expire in 5 minutes.')).toBeInTheDocument();
    expect(await screen.findByText('No backups yet. Click "Back up to cloud now" in the top right to create the first archive.')).toBeInTheDocument();
    expect(document.querySelector('[data-glyph="backup"]')).not.toBeNull();
  });

  it('renders running backups with a disabled download and dim placeholders', async () => {
    server.use(http.get('/api/workspaces/current/backups', () => ok([
      { ...backup, id: 'running-1', status: 'RUNNING', ossRef: undefined, sizeBytes: undefined },
    ])));
    renderPage();
    expect(await screen.findByText('Backing up')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download/ })).toBeDisabled();
  });

  it('requests a fresh signed link only when downloading', async () => {
    const sign = vi.fn(() => ok({ url: 'https://example.com/backup.zip' }));
    server.use(
      http.get('/api/workspaces/current/backups', () => ok([backup])),
      http.get('/api/workspaces/current/backups/backup-1/download', sign),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage();
    await screen.findByText(backup.ossRef);
    expect(sign).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Download/ }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(sign).toHaveBeenCalledOnce();
    click.mockRestore();
  });
});
