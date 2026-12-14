import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { MemoryListPage } from './MemoryListPage';

function renderPage(level: 'READ_ONLY' | 'READ_WRITE' | 'ADMIN' = 'ADMIN') {
  useAuthStore.setState({ accessLevel: level });
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><MemoryListPage /></MemoryRouter>
  </QueryClientProvider>);
}

function handlers(permission: 'READ' | 'WRITE' | 'ADMIN' = 'ADMIN') {
  server.use(
    http.get('/api/memory-stores/directory', () => HttpResponse.json({ success: true, data: { owners: [
      { scope: 'AGENT', ownerRef: 42, name: 'Community release engineer', squadNames: ['Community release squad'], storeId: 11, permission, currentRevision: 8, canCreate: permission !== 'READ' },
      { scope: 'AGENT', ownerRef: 43, name: 'Unexecuted QA engineer', squadNames: ['Community release squad'], canCreate: permission === 'ADMIN' },
      { scope: 'ORG', ownerRef: 0, name: 'Organization shared memory', squadNames: [], canCreate: permission === 'ADMIN' },
    ], migration: { migrated: 3, pending: 0 } } })),
    http.get('/api/memory-stores', () => HttpResponse.json({ success: true, data: [{ id: 11, scope: 'AGENT', ownerRef: 42, name: 'Community release engineer', currentRevision: 8, version: 2, status: 'ACTIVE', permission }] })),
    http.get('/api/memory-stores/11/documents', () => HttpResponse.json({ success: true, data: [
      { id: 1, storeId: 11, path: 'MEMORY.md', contentMd: '- [Release](project_release.md) — Release rules', contentSha256: 'a', byteSize: 50, modifiedAt: '2026-09-17', version: 3 },
      { id: 2, storeId: 11, path: 'project_release.md', title: 'Community release check', memoryType: 'feedback', description: 'Reference for releases', body: 'E2E verification required', contentMd: 'E2E verification required', contentSha256: 'b', byteSize: 20, modifiedAt: '2026-09-17', version: 1 },
    ] })),
    http.get('/api/memory-stores/11/history', () => HttpResponse.json({ success: true, data: [] })),
    http.get('/api/memory-stores/11/acls', () => HttpResponse.json({ success: true, data: [] })),
    http.get('/api/memory-imports', () => HttpResponse.json({ success: true, data: [] })),
  );
}

describe('MemoryListPage', () => {
  it('preserves master pagination for semantic topics and history', async () => {
    handlers();
    server.use(
      http.get('/api/memory-stores/11/documents', () => HttpResponse.json({ success: true, data:
        Array.from({ length: 11 }, (_, i) => ({ id: i + 1, storeId: 11, path: `topic_${String(i).padStart(2, '0')}.md`, title: `Paginated topic ${i}`, contentMd: 'Body', byteSize: 6, version: 1 })) })),
      http.get('/api/memory-stores/11/history', () => HttpResponse.json({ success: true, data:
        Array.from({ length: 11 }, (_, i) => ({ id: i + 1, operation: 'UPDATE', path: `history_${i}.md`, storeRevision: i + 1 })) })),
    );
    renderPage();
    expect(await screen.findByRole('button', { name: 'Paginated topic 0' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paginated topic 10' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByTitle('2'));
    expect(await screen.findByRole('button', { name: 'Paginated topic 10' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(await screen.findByText('history_0.md')).toBeInTheDocument();
    expect(screen.queryByText('history_10.md')).not.toBeInTheDocument();
  });

  it('keeps the access dialog open when required fields are invalid', async () => {
    handlers(); renderPage();
    await screen.findByText('Community release engineer');
    await userEvent.click(screen.getByRole('tab', { name: 'Access control' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add access permission' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('dialog', { name: 'Add access permission' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('Subject ID')).toHaveAttribute('aria-invalid', 'true'));
  });

  it('switches workspace without retaining the previous memory body or open viewer', async () => {
    handlers();
    useAuthStore.setState({ currentWorkspace: { id: 10, name: 'Workspace One', description: '' } });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Community release check' }));
    expect(screen.getByText('E2E verification required')).toBeInTheDocument();
    server.use(http.get('/api/memory-stores/directory', () => HttpResponse.json({ success: true, data: {
      owners: [{ scope: 'AGENT', ownerRef: 60, name: 'Second workspace engineer', squadNames: [], canCreate: true }],
    } })));
    act(() => useAuthStore.setState({ currentWorkspace: { id: 20, name: 'Workspace Two', description: '' } }));
    expect(await screen.findByText('Second workspace engineer')).toBeInTheDocument();
    expect(screen.queryByText('Community release engineer')).not.toBeInTheDocument();
    expect(screen.queryByText('E2E verification required')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('browses a server-backed store and its index-first documents without review concepts', async () => {
    handlers(); renderPage();
    expect(await screen.findByText('Community release engineer')).toBeInTheDocument();
    expect(await screen.findByText('MEMORY.md')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Community release check' })).toBeInTheDocument();
    expect(screen.getByText('Current revision 8')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Topics/ })).toBeInTheDocument();
    expect(screen.queryByText(/Claude Code compatible/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pending review|Adopt|Review desk/)).not.toBeInTheDocument();
  });

  it('opens the document editor with line and byte measurements', async () => {
    handlers(); renderPage();
    await screen.findByText('MEMORY.md');
    await userEvent.click(screen.getAllByRole('button', { name: /Edit/ })[0]);
    expect(await screen.findByRole('dialog', { name: 'Edit memory document' })).toBeInTheDocument();
    expect(screen.getByText(/1 line/)).toBeInTheDocument();
  });

  it('keeps shared read-only documents visible and disables destructive mutation', async () => {
    handlers('READ'); renderPage('READ_WRITE');
    await screen.findByText('MEMORY.md');
    expect(screen.getAllByRole('button', { name: /Delete/ })[0]).toBeDisabled();
  });

  it('provides ACL maintenance and import lifecycle controls to administrators', async () => {
    let requestedStatus = '';
    handlers();
    server.use(
      http.get('/api/memory-stores/11/acls', () => HttpResponse.json({ success: true, data: [{ id: 5, subjectType: 'AGENT', subjectRef: '42', permission: 'WRITE' }] })),
      http.get('/api/memory-imports', () => HttpResponse.json({ success: true, data: [{ id: 21, agentId: 42, targetStoreId: 11, providerFamily: 'qoder', logicalPath: 'MEMORY.md', installationFingerprint: 'host-a', status: 'ACTIVE', version: 3 }] })),
      http.get('/api/memory-imports/21/receipts', () => HttpResponse.json({ success: true, data: [{ id: 31, sourceId: 21, sanitizedContentSha256: 'a', outcome: 'SUCCEEDED', redactionCount: 0, gmtCreate: '2026-09-17' }] })),
      http.put('/api/memory-imports/21/status', async ({ request }) => { requestedStatus = ((await request.json()) as { status: string }).status; return HttpResponse.json({ success: true, data: null }); }),
    );
    renderPage();
    await screen.findByText('Community release engineer');
    await userEvent.click(screen.getByRole('tab', { name: 'Access control' }));
    expect(await screen.findByRole('button', { name: 'Add access permission' })).toBeInTheDocument();
    expect(await screen.findByText('Agent')).toBeInTheDocument();
    expect(screen.getByText('#42')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Import sources' }));
    expect(await screen.findByText('qoder · MEMORY.md')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(requestedStatus).toBe('PAUSED'));
  });

  it('shows owners without stores and allows creating memory without manual file paths', async () => {
    handlers(); renderPage();
    await userEvent.click(await screen.findByText('Unexecuted QA engineer'));
    expect(screen.getByText('No memory yet. Use “New memory” to create one.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /New memory/ }));
    expect(await screen.findByLabelText('Owner scope')).toBeInTheDocument();
    expect(screen.getByLabelText('Memory type')).toBeInTheDocument();
    expect(screen.queryByLabelText('Path')).not.toBeInTheDocument();
  });

  it('opens topic body as readable content rather than requiring edit', async () => {
    handlers(); renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Community release check' }));
    expect(await screen.findByRole('dialog', { name: /^Community release check/ })).toBeInTheDocument();
    expect(screen.getByText('E2E verification required')).toBeInTheDocument();
  });

  it('filters local sources to selected agent and explains missing files', async () => {
    handlers();
    server.use(http.get('/api/memory-imports', () => HttpResponse.json({ success: true, data: [
      { id: 21, agentId: 42, targetStoreId: 11, providerFamily: 'qoder', logicalPath: 'MEMORY.md', status: 'MISSING', version: 1 },
      { id: 22, agentId: 99, targetStoreId: 22, providerFamily: 'qoder', logicalPath: 'other-agent.md', status: 'ACTIVE', version: 1 },
    ] })));
    renderPage(); await screen.findByText('Community release engineer');
    await userEvent.click(screen.getByRole('tab', { name: 'Import sources' }));
    expect(await screen.findByText(/a missing local file does not mean platform memory was lost/)).toBeInTheDocument();
    expect(screen.queryByText('qoder · other-agent.md')).not.toBeInTheDocument();
    await userEvent.click(screen.getByText(/Local files not found \(1\)/));
    expect(await screen.findByText('qoder · MEMORY.md')).toBeInTheDocument();
  });

  it('disables every editing entry for a member with read-only store access while content stays readable', async () => {
    handlers('READ'); renderPage('READ_WRITE');
    expect(await screen.findByText('Community release engineer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New memory/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit index' })).toBeDisabled();
    for (const button of screen.getAllByRole('button', { name: /Edit/ })) {
      expect(button).toBeDisabled();
    }
    expect(screen.getAllByRole('button', { name: /Delete/ })[0]).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Community release check' }));
    expect(await screen.findByText('E2E verification required')).toBeInTheDocument();
  });

  it('disables every editing entry for a read-only workspace member regardless of store permission', async () => {
    handlers('ADMIN'); renderPage('READ_ONLY');
    expect(await screen.findByText('MEMORY.md')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New memory/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit index' })).toBeDisabled();
    for (const button of screen.getAllByRole('button', { name: /Edit/ })) {
      expect(button).toBeDisabled();
    }
  });

  it('opens MEMORY.md relative links in the same viewer and degrades unresolved ones to plain text', async () => {
    handlers();
    server.use(
      http.get('/api/memory-stores/11/documents', () => HttpResponse.json({ success: true, data: [
        { id: 1, storeId: 11, path: 'MEMORY.md', contentMd: '- [Release rules](project_release.md)\n- [Missing memory](missing_note.md)\n- [External spec](https://example.com/spec)', contentSha256: 'a', byteSize: 90, modifiedAt: '2026-09-17', version: 3 },
        { id: 2, storeId: 11, path: 'project_release.md', title: 'Release check rules', memoryType: 'feedback', description: 'Reference for releases', body: 'E2E verification required', contentMd: 'E2E verification required', contentSha256: 'b', byteSize: 20, modifiedAt: '2026-09-17', version: 1 },
      ] })),
    );
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'MEMORY.md' }));
    const viewer = await screen.findByRole('dialog');
    const relative = within(viewer).getByRole('button', { name: 'Release rules' });
    expect(relative).toHaveClass('aw-markdown-relative-link');
    const unresolved = within(viewer).getByText('Missing memory');
    expect(unresolved).toHaveClass('aw-markdown-unresolved-link');
    expect(within(viewer).queryByRole('link', { name: 'Missing memory' })).not.toBeInTheDocument();
    expect(within(viewer).getByRole('link', { name: 'External spec' }))
      .toHaveAttribute('href', 'https://example.com/spec');
    await userEvent.click(relative);
    await waitFor(() => expect(within(viewer).getByText('E2E verification required')).toBeInTheDocument());
    expect(within(viewer).getByText('Release check rules')).toBeInTheDocument();
  });

  it('collapses owner groups and forces them open while filtering', async () => {
    handlers(); renderPage();
    await screen.findByText('Community release engineer');
    const agentGroupHead = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.mem-owner-group-head'))
      .find((node) => node.textContent?.includes('Agent memory'))!;
    expect(agentGroupHead()).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(agentGroupHead());
    await waitFor(() => expect(agentGroupHead()).toHaveAttribute('aria-expanded', 'false'));
    expect(screen.queryByText('Community release engineer')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Filter owners'), 'Unexecuted');
    await waitFor(() => expect(agentGroupHead()).toHaveAttribute('aria-expanded', 'true'));
    expect(await screen.findByText('Unexecuted QA engineer')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Filter owners'));
    await waitFor(() => expect(agentGroupHead()).toHaveAttribute('aria-expanded', 'false'));
    expect(screen.queryByText('Unexecuted QA engineer')).not.toBeInTheDocument();
  });
});
