import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { RepoDetailPage } from './RepoDetailPage';
import { useAuthStore } from '@/shared/auth/store';
import { message } from 'antd';

vi.mock('@/shared/realtime/useRealtime', () => ({
  useRealtime: () => undefined,
}));

function renderPage(initialEntry = '/repos/1', accessLevel: 'READ_ONLY' | 'READ_WRITE' = 'READ_WRITE') {
  useAuthStore.setState({ accessLevel });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes><Route path="/repos/:id" element={<RepoDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const mockRepo = {
  id: 1, name: 'auto-wonder', url: 'https://github.com/auto-wonder',
  defaultBranch: 'main', description: 'Main repository',
  scanStatus: 'CONCLUDED', version: 1, gmtCreate: '2026-07-01',
};

const mockConclusion = {
  id: 1, repoId: 1, purpose: 'Main platform repository', keyBusiness: 'Work item system',
  upstreams: null, downstreams: 'frontend', summaryMd: '# Summary',
  aiSessionId: null, version: 1, gmtCreate: '2026-07-01',
};

describe('RepoDetailPage', () => {
  it('renders only info and relation tabs with retired project and scan entries hidden', async () => {
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockConclusion,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
    );
    renderPage();
    expect(await screen.findByRole('tab', { name: 'Information' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Relationships' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Frontend sub-projects' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.queryByRole('tab', { name: 'Scan conclusion' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start scan/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Start scan/)).not.toBeInTheDocument();
    expect(screen.queryByText('Scan status')).not.toBeInTheDocument();
    expect(screen.queryByText('Last scan')).not.toBeInTheDocument();
    expect(screen.queryByText('Authentication method')).not.toBeInTheDocument();
  });

  it('exposes no reachable entry to start a repo scan session', async () => {
    let legacyScanCalled = false;
    let aiSessionCreated = false;

    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockConclusion,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.post('/api/repos/1/scan', () => {
        legacyScanCalled = true;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
      http.post('/api/ai/sessions', () => {
        aiSessionCreated = true;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 100 });
      }),
    );

    renderPage();
    await screen.findByRole('tab', { name: 'Information' });

    expect(screen.queryByRole('button', { name: /Start scan/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /AI repository scan/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(aiSessionCreated).toBe(false);
      expect(legacyScanCalled).toBe(false);
    });
  });

  it('keeps snowflake repo id precise when loading detail', async () => {
    const repoId = '334225079997042688';
    const repo = { ...mockRepo, id: repoId };
    let requestedDetailPath = '';

    server.use(
      http.get(`/api/repos/${repoId}`, ({ request }) => {
        requestedDetailPath = new URL(request.url).pathname;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null, data: repo,
        });
      }),
      http.get(`/api/repos/${repoId}/conclusion`, () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockConclusion,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [repo],
      })),
    );

    renderPage(`/repos/${repoId}`);

    expect(await screen.findByRole('tab', { name: 'Information' })).toBeInTheDocument();
    expect(requestedDetailPath).toBe(`/api/repos/${repoId}`);
  });

  it('shows numeric relation ids on string route repo id', async () => {
    const repo = { ...mockRepo, id: 10000 };
    const peerRepo = { ...mockRepo, id: 10001, name: 'client-runtime' };

    server.use(
      http.get('/api/repos/10000', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: repo,
      })),
      http.get('/api/repos/10000/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: [{
          id: 10000,
          fromRepoId: 10001,
          toRepoId: 10000,
          relationType: 'SERVICE',
          description: 'auto-wonder is the server-side platform for the entire SDLC',
          aiSessionId: null,
          gmtCreate: '2026-07-11T08:27:22.730+00:00',
        }],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [repo, peerRepo],
      })),
    );

    renderPage('/repos/10000');
    await userEvent.click(await screen.findByRole('tab', { name: 'Relationships' }));

    expect(await screen.findByText(/client-runtime/)).toBeInTheDocument();
    // Relationship type Tags share the graph edge color family (SERVICE)
    expect(screen.getByText('Service')).toHaveStyle({ color: '#006d75' });
  });

  it('locks the source repo to the current repo when adding a relation', async () => {
    const user = userEvent.setup();
    const peerRepo = { ...mockRepo, id: 2, name: 'aw-e2e-tests' };
    let postBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo, peerRepo],
      })),
      http.post('/api/repos/relations', async ({ request }) => {
        postBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            id: 9, fromRepoId: 1, toRepoId: 2, relationType: 'SERVICE',
            description: null, aiSessionId: null, gmtCreate: '2026-07-11T08:27:22.730+00:00',
          },
        });
      }),
    );

    renderPage('/repos/1');
    await user.click(await screen.findByRole('tab', { name: 'Relationships' }));
    await user.click(await screen.findByRole('button', { name: /New relationship/ }));

    const dialog = await screen.findByRole('dialog', { name: 'New repository relationship' });
    const sourceInput = dialog.querySelector('input[disabled]') as HTMLInputElement | null;
    expect(sourceInput?.value).toBe('auto-wonder');
    // The source repository is fixed to the current one; the modal only has the target repository / relationship type dropdowns.
    expect(dialog.querySelectorAll('.ant-select')).toHaveLength(2);

    const selects = within(dialog).getAllByRole('combobox');
    await user.click(selects[0].closest('.ant-select')!.querySelector('.ant-select-selector') as HTMLElement);
    await user.click(await screen.findByText('aw-e2e-tests', { selector: '.ant-select-item-option-content' }));
    await user.click(selects[1].closest('.ant-select')!.querySelector('.ant-select-selector') as HTMLElement);
    // Relationship type options have two lines (type name + direction description); match the short label by title.
    await user.click(await screen.findByTitle('Service'));
    expect(screen.getByTestId('relation-direction-hint')).toHaveTextContent(
      'auto-wonder calls the service provided by aw-e2e-tests',
    );
    // The test does not wrap antd's zh-CN ConfigProvider, so the modal's default button text is OK.
    await user.click(within(dialog).getByRole('button', { name: /确\s*定|OK/ }));

    await waitFor(() => {
      expect(postBody).toMatchObject({ fromRepoId: 1, toRepoId: 2, relationType: 'SERVICE' });
    });
  });

  it('hides the scan entry for read-only members without raising a permission error', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    let sessionRequests = 0;
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockConclusion,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.post('/api/ai/sessions', () => {
        sessionRequests += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: 100 });
      }),
    );

    renderPage('/repos/1', 'READ_ONLY');
    await screen.findByRole('tab', { name: 'Information' });

    expect(screen.queryByRole('button', { name: /Start scan/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /AI repository scan/ })).not.toBeInTheDocument();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(sessionRequests).toBe(0);
    errorSpy.mockRestore();
  });

  it('deletes the repo from detail page with confirmation', async () => {
    const user = userEvent.setup();
    let deleteCalled = false;
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.delete('/api/repos/1', () => {
        deleteCalled = true;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: null });
      }),
    );

    renderPage('/repos/1');
    await screen.findByRole('tab', { name: 'Information' });

    await user.click(screen.getByRole('button', { name: /^Delete$/ }));
    expect(await screen.findByText(/Delete repository/)).toBeInTheDocument();
    const confirmBtn = document.querySelector('.ant-popconfirm .ant-popconfirm-buttons button:last-child') as HTMLButtonElement;
    expect(confirmBtn).toBeTruthy();
    await user.click(confirmBtn);

    await waitFor(() => expect(deleteCalled).toBe(true));
    expect(successSpy).toHaveBeenCalledWith('Repository deleted');
    successSpy.mockRestore();
  });

  it('edits repo basic info and saves through PUT', async () => {
    const user = userEvent.setup();
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.put('/api/repos/1', async ({ request }) => {
        putBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { ...mockRepo, description: 'New background description' },
        });
      }),
    );

    renderPage('/repos/1');
    await screen.findByRole('tab', { name: 'Information' });

    await user.click(await screen.findByRole('button', { name: /Edit/ }));
    const descInput = await screen.findByLabelText('Description');
    await user.clear(descInput);
    await user.type(descInput, 'New background description');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(putBody).toEqual({
        name: 'auto-wonder',
        url: 'https://github.com/auto-wonder',
        defaultBranch: 'main',
        description: 'New background description',
      });
    });
  });

  it('sends explicit null when clearing the description during edit', async () => {
    const user = userEvent.setup();
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.put('/api/repos/1', async ({ request }) => {
        putBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { ...mockRepo, description: null },
        });
      }),
    );

    renderPage('/repos/1');
    await screen.findByRole('tab', { name: 'Information' });

    await user.click(await screen.findByRole('button', { name: /Edit/ }));
    const descInput = await screen.findByLabelText('Description');
    await user.clear(descInput);
    await user.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(putBody).toEqual({
        name: 'auto-wonder',
        url: 'https://github.com/auto-wonder',
        defaultBranch: 'main',
        description: null,
      });
    });
  });

  it('blocks saving the edit when the repo name contains a path separator', async () => {
    const user = userEvent.setup();
    let putRequests = 0;
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.put('/api/repos/1', () => {
        putRequests += 1;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: mockRepo });
      }),
    );

    renderPage('/repos/1');
    await screen.findByRole('tab', { name: 'Information' });

    await user.click(await screen.findByRole('button', { name: /Edit/ }));
    const nameInput = await screen.findByLabelText('Repository name');
    await user.clear(nameInput);
    await user.type(nameInput, 'api-tool-agent/terraform-provider-alicloud');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    expect(await screen.findByText(/Repository name must be a single directory segment/)).toBeInTheDocument();
    expect(screen.getByText(/namespace\/repo-name/)).toBeInTheDocument();
    await waitFor(() => expect(putRequests).toBe(0));
  });

  it('saves the edit when the name stays a legal single segment', async () => {
    const user = userEvent.setup();
    let putBody: Record<string, unknown> | null = null;
    server.use(
      http.get('/api/repos/1', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: mockRepo,
      })),
      http.get('/api/repos/1/conclusion', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: null,
      })),
      http.get('/api/repos/relations', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/repos', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [mockRepo],
      })),
      http.put('/api/repos/1', async ({ request }) => {
        putBody = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: mockRepo });
      }),
    );

    renderPage('/repos/1');
    await screen.findByRole('tab', { name: 'Information' });

    await user.click(await screen.findByRole('button', { name: /Edit/ }));
    const nameInput = await screen.findByLabelText('Repository name');
    await user.clear(nameInput);
    await user.type(nameInput, 'terraform-provider-alicloud');
    await user.click(screen.getByRole('button', { name: /Save/ }));

    await waitFor(() => {
      expect(putBody).toMatchObject({ name: 'terraform-provider-alicloud' });
    });
    expect(screen.queryByText(/Repository name must be a single directory segment/)).not.toBeInTheDocument();
  });
});
