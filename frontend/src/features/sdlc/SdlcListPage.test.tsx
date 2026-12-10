import { i18n } from '@/shared/i18n';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { message } from 'antd';
import { createMemoryRouter, RouterProvider, MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { useAuthStore } from '@/shared/auth/store';
import { SdlcListPage } from './SdlcListPage';

function sdlcPageResponse(body: { data: unknown[]; [key: string]: unknown }) {
  return HttpResponse.json({ ...body, data: {
    list: body.data, total: body.data.length, pageNum: 1, pageSize: 10,
  } });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><SdlcListPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

function useSquadsAndSdlcs(sdlcs: unknown[]) {
  server.use(
    http.get('/api/squads', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { list: [{ id: 7, name: 'Squad A' }, { id: 8, name: 'Squad B' }], total: 2, pageNum: 1, pageSize: 100 },
    })),
    http.get('/api/sdlcs/page', () => sdlcPageResponse({
      success: true, code: '0', message: '', traceId: null, data: sdlcs,
    })),
    http.get('/api/squad-templates', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null, data: [],
    })),
  );
}

function sdlcRow(id: number | string, name: string, squadIds?: number[] | null, squadNames?: string[] | null,
                 overrides: Record<string, unknown> = {}) {
  return {
    id, name, description: '', status: 'ENABLED', workType: 'REQ', isDefault: 0,
    entryStepId: null, version: 1, gmtCreate: '2026-07-01', steps: [], squadIds, squadNames,
    ...overrides,
  };
}

function mockSquads(squads: { id: number; name: string }[]) {
  server.use(http.get('/api/squads', () => HttpResponse.json({
    success: true, code: '0', message: '', traceId: null,
    data: { list: squads, total: squads.length, pageNum: 1, pageSize: 100 },
  })));
}

function resetPageState() {
  useAuthStore.getState().clear();
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  window.localStorage.removeItem('autowonder.sdlcs.view');
  window.localStorage.removeItem('autowonder.sdlcs.pageSize');
  vi.restoreAllMocks();
}

describe('SdlcListPage', () => {
  beforeEach(resetPageState);

  it('shows only the SDLC and squad workflow tabs', async () => {
    useSquadsAndSdlcs([sdlcRow(1, 'Example SDLC', [7], ['Squad A'])]);
    renderPage();

    expect(await screen.findByText('Example SDLC')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual([
      i18n.t('sdlc:list.templates'),
      i18n.t('sdlc:workflow.tab'),
    ]);
  });

  it('keeps invalid create confirmation inline with the raw description and no POST', async () => {
    let posts = 0;
    useSquadsAndSdlcs([]);
    server.use(http.post('/api/sdlcs', () => { posts++; return HttpResponse.json({ success: true, data: {} }); }));
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /New$/ }));
    expect(screen.getByRole('switch', { name: 'Record delivery stage timing' })).not.toBeChecked();
    await userEvent.type(screen.getByLabelText('Description'), '<raw text>');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /OK|确\s*定/ }));
    expect(await screen.findByText('Enter a name')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue('<raw text>');
    expect(screen.getByRole('dialog')).toBeInTheDocument(); expect(posts).toBe(0);
  });

  it('starts with timing off again after cancelling a new workflow', async () => {
    useSquadsAndSdlcs([]);
    renderPage();
    const create = screen.getByRole('button', { name: /New$/ });
    await userEvent.click(create);
    await userEvent.click(screen.getByRole('switch', { name: 'Record delivery stage timing' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Cancel|取\s*消/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(create);
    expect(screen.getByRole('switch', { name: 'Record delivery stage timing' })).not.toBeChecked();
  });

  it('renders SDLC template table with create button', async () => {
    server.use(
      http.get('/api/sdlcs/page', () => {
        return sdlcPageResponse({
          success: true, code: '0', message: '', traceId: null,
          data: [
            { id: '1', name: 'Standard development workflow', description: '4-step standard flow', status: 'ENABLED', workType: 'REQUIREMENT', isDefault: 0, entryStepId: null, version: 1, gmtCreate: '2026-07-01', steps: [] },
          ],
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('Standard development workflow')).toBeInTheDocument();
    expect(screen.getByText('Enabled')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
  });

  it('opens the squad workflow tab without leaving the SDLC page', async () => {
    useSquadsAndSdlcs([]);
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'Squad workflow' }));

    expect(await screen.findByTestId('squad-workflow-panel')).toBeInTheDocument();
    expect(screen.getByText('Select a squad to view the collaboration graph derived from its online configuration.')).toBeInTheDocument();
  });

  it('hides the AI generate entry', async () => {
    server.use(
      http.get('/api/sdlcs/page', () => sdlcPageResponse({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );
    renderPage();

    expect(await screen.findByRole('button', { name: /New$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate with AI' })).not.toBeInTheDocument();
  });

  it('keeps create visible but does not open the form for a read-only member', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
    server.use(
      http.get('/api/sdlcs/page', () => sdlcPageResponse({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: /New$/ }));

    expect(error).toHaveBeenCalledWith('Current access: Read-only access. New SDLC workflow requires Read and write access.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows backend error message with reference sources when delete fails', async () => {
    const error = vi.spyOn(message, 'error').mockImplementation(
      () => undefined as unknown as ReturnType<typeof message.error>,
    );
    const backendMessage = 'Cannot delete this workflow because it is in use. Work item references: 1 (#77); Agent references: 1 (Xiaoma(ID:5)). Remove these references before deleting.';
    server.use(
      http.get('/api/sdlcs/page', () => sdlcPageResponse({
        success: true, code: '0', message: '', traceId: null,
        data: [
          { id: '40098', name: 'Code review SDLC', description: '', status: 'DISABLED', workType: null, isDefault: 0, entryStepId: null, version: 1, gmtCreate: '2026-07-01', steps: [] },
        ],
      })),
      http.delete('/api/sdlcs/40098', () => HttpResponse.json({
        success: false, code: '16010', message: backendMessage, traceId: null, data: null,
      })),
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );
    renderPage();

    await screen.findByText('Code review SDLC');
    const deleteIcon = document.querySelector('.ant-table-row .aw-op-btn--del .aw-stroke-icon');
    expect(deleteIcon).toBeTruthy();
    await userEvent.click(deleteIcon!.closest('button')!);

    await screen.findByText('Delete this workflow?');
    await userEvent.click(screen.getByRole('button', { name: /^(OK|确\s*定)$/ }));

    await waitFor(() => expect(error).toHaveBeenCalledWith(backendMessage));
  });



  it('shows the owning squads in the Squad column', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    useSquadsAndSdlcs([
      sdlcRow(1, 'Full-stack delivery', [7, 8], ['Squad A', 'Squad B']),
      sdlcRow(2, 'General workflow', null, null),
    ]);

    renderPage();

    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();
    expect(screen.getByText('Squad')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Squad A' })).toHaveAttribute('href', '/squads?squadId=7');
    expect(screen.getByRole('link', { name: 'Squad B' })).toHaveAttribute('href', '/squads?squadId=8');
    expect(screen.getByText('Ungrouped')).toBeInTheDocument();
  });

  it('re-requests the flows with the selected squad ids comma joined', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    server.use(
      http.get('/api/squads', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { list: [{ id: 7, name: 'Squad A' }, { id: 8, name: 'Squad B' }], total: 2, pageNum: 1, pageSize: 100 },
      })),
      http.get('/api/sdlcs/page', ({ request }) => {
        seen.push(new URL(request.url).search);
        return sdlcPageResponse({
          success: true, code: '0', message: '', traceId: null,
          data: [sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])],
        });
      }),
      http.get('/api/squad-templates', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );

    renderPage();
    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
    await user.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(seen.some((query) => query.includes('squadIds=7'))).toBe(true));
    // axios' default array form (`squadIds[]=7`) is not bindable by Spring's @RequestParam List<Long>.
    expect(seen.some((query) => query.includes('squadIds%5B%5D'))).toBe(false);
  });

  it('opens grouped by default, renders one section per squad with the ungrouped bucket last', async () => {
    useSquadsAndSdlcs([
      sdlcRow(1, 'Full-stack delivery', [7], ['Squad A']),
      sdlcRow(2, 'Quality assurance', [8], ['Squad B']),
      sdlcRow(3, 'General workflow', [], []),
    ]);

    const { container } = renderPage();
    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();

    await waitFor(() => expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(3));
    const headers = [...container.querySelectorAll('.sdlc-squad-group-header')]
      .map((header) => header.textContent ?? '');
    expect(headers[0]).toContain('Squad A');
    expect(headers[1]).toContain('Squad B');
    expect(headers[2]).toContain('Ungrouped');
    expect(headers[2]).toContain('1 workflow');
    // Every flow stays reachable, including the one with no squad.
    expect(screen.getByText('General workflow')).toBeInTheDocument();
  });

  it('restores the stored flat list view and persists every toggle', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    useSquadsAndSdlcs([
      sdlcRow(1, 'Full-stack delivery', [7], ['Squad A']),
      sdlcRow(2, 'Quality assurance', [8], ['Squad B']),
      sdlcRow(3, 'General workflow', [], []),
    ]);

    const { container } = renderPage();
    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();
    expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(0);

    await user.click(screen.getByText('Group by Squad'));

    await waitFor(() => expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(3));
    expect(window.localStorage.getItem('autowonder.sdlcs.view')).toBe('grouped');

    await user.click(screen.getByText('List'));

    await waitFor(() => expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(0));
    expect(window.localStorage.getItem('autowonder.sdlcs.view')).toBe('list');
  });

  it('falls back to the grouped view when the stored view value is invalid', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'bogus');
    useSquadsAndSdlcs([sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])]);

    const { container } = renderPage();
    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();

    await waitFor(() => expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(2));
    expect(container.querySelector('.sdlc-squad-group-header')).toHaveTextContent('Squad A');
  });

  it('renders one group per squad with the empty prompt when there is no template', async () => {
    useSquadsAndSdlcs([]);

    const { container } = renderPage();

    await waitFor(() => expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(2));
    expect(screen.getAllByText('No SDLC workflows')).toHaveLength(2);
    expect(screen.getByText('0 workflows total')).toBeInTheDocument();
  });

  async function rowOf(name: string) {
    const row = (await screen.findByText(name)).closest('tr');
    expect(row).not.toBeNull();
    return within(row as HTMLElement);
  }

  it('renders the real step count from stepCount when the list response omits steps', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    // The list API does not return steps (instruction_md is MEDIUMTEXT); before the fix this column was always 0.
    useSquadsAndSdlcs([sdlcRow(42, 'Quick full-stack development', null, null, { steps: undefined, stepCount: 3 })]);

    renderPage();

    const row = await rowOf('Quick full-stack development');
    expect(row.getByText('3')).toBeInTheDocument();
  });

  it('prefers stepCount over the steps array length', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    useSquadsAndSdlcs([sdlcRow(42, 'Quick full-stack development', null, null, {
      steps: [{ id: 1 }, { id: 2 }], stepCount: 5,
    })]);

    renderPage();

    const row = await rowOf('Quick full-stack development');
    expect(row.getByText('5')).toBeInTheDocument();
    expect(row.queryByText('2')).not.toBeInTheDocument();
  });

  it('falls back to the steps length for a backend without stepCount', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    useSquadsAndSdlcs([sdlcRow(42, 'Quick full-stack development', null, null, { steps: [{ id: 1 }, { id: 2 }] })]);

    renderPage();

    expect((await rowOf('Quick full-stack development')).getByText('2')).toBeInTheDocument();
  });

  it('shows 0 only when neither stepCount nor steps is returned', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    useSquadsAndSdlcs([sdlcRow(42, 'Quick full-stack development', null, null, { steps: undefined })]);

    renderPage();

    expect((await rowOf('Quick full-stack development')).getByText('0')).toBeInTheDocument();
  });
});

describe('SDLC server pagination', () => {
  it('recovers when the last page disappears in list view', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    window.localStorage.removeItem('autowonder.sdlcs.pageSize');
    let shrunk = false;
    const seen: number[] = [];
    server.use(http.get('/api/sdlcs/page', ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get('page'));
      seen.push(page);
      if (page === 2) shrunk = true;
      const list = page === 1 ? Array.from({ length: 10 }, (_, i) => ({
        id: i + 1, name: `remaining-${i}`, status: 'DRAFT', squadIds: [],
      })) : [];
      return HttpResponse.json({ success: true, code: '0', data: {
        list, total: shrunk ? 10 : 11, pageNum: page, pageSize: 10,
      } });
    }));
    renderPage();
    await screen.findByText('remaining-0');
    await userEvent.click(screen.getByTitle('2'));
    await waitFor(() => expect(seen).toEqual([1, 2, 1]));
    expect(await screen.findByText('remaining-0')).toBeInTheDocument();
    expect(screen.getByText('10 workflows total')).toBeInTheDocument();
  });

  it('reaches the eleventh flow through the pager in list view', async () => {
    window.localStorage.setItem('autowonder.sdlcs.view', 'list');
    window.localStorage.removeItem('autowonder.sdlcs.pageSize');
    const rows = Array.from({ length: 11 }, (_, index) => ({
      id: String(40024 - index), name: index === 10 ? 'AW Self-Iteration - Development SDLC' : `Workflow-${index}`,
      description: '', status: 'ENABLED', stepCount: 4, squadIds: [], squadNames: [],
    }));
    const pages: number[] = [];
    server.use(http.get('/api/sdlcs/page', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const page = Number(params.get('page') || 1);
      const size = Number(params.get('size') || 10);
      pages.push(page);
      return HttpResponse.json({ success: true, code: '0', data: {
        list: rows.slice((page - 1) * size, page * size), total: rows.length, pageNum: page, pageSize: size,
      } });
    }));
    renderPage();
    await screen.findByText('Workflow-0');
    expect(screen.getByText('11 workflows total')).toBeInTheDocument();
    await userEvent.click(screen.getByTitle('2'));
    expect(await screen.findByText('AW Self-Iteration - Development SDLC')).toBeInTheDocument();
    expect(pages).toContain(2);
    await userEvent.click(screen.getByTitle('1'));
    expect(await screen.findByText('Workflow-0')).toBeInTheDocument();
  });
});

describe('grouped squad view', () => {
  beforeEach(resetPageState);

  it('loads every page into one squad group and renders no pager', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }]);
    const rows = Array.from({ length: 11 }, (_, index) => sdlcRow(40024 - index, `Workflow-${index}`, [7], ['Squad A']));
    const pages: number[] = [];
    server.use(http.get('/api/sdlcs/page', ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get('page') || 1);
      pages.push(page);
      // Simulates a server that returns fewer rows than the requested page size.
      return HttpResponse.json({ success: true, code: '0', data: {
        list: page === 1 ? rows.slice(0, 10) : rows.slice(10),
        total: rows.length, pageNum: page, pageSize: 100,
      } });
    }));

    const { container } = renderPage();

    expect(await screen.findByText('Workflow-10')).toBeInTheDocument();
    expect(pages).toEqual([1, 2]);
    expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(1);
    expect(container.querySelector('.sdlc-squad-group-header')).toHaveTextContent('Squad A');
    expect(screen.getByText('11 workflows total')).toBeInTheDocument();
    expect(screen.queryByTitle('2')).not.toBeInTheDocument();
  });

  it('requests one wide page for the grouped view', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }]);
    const sizes: number[] = [];
    server.use(http.get('/api/sdlcs/page', ({ request }) => {
      sizes.push(Number(new URL(request.url).searchParams.get('size')));
      return sdlcPageResponse({
        success: true, code: '0', message: '', traceId: null,
        data: [sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])],
      });
    }));

    renderPage();

    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();
    expect(sizes).toEqual([100]);
  });

  it('repeats a multi-squad workflow in each group and keeps the total deduplicated', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }, { id: 8, name: 'Squad B' }]);
    server.use(http.get('/api/sdlcs/page', () => sdlcPageResponse({
      success: true, code: '0', message: '', traceId: null,
      data: [sdlcRow(1, 'Shared workflow', [7, 8], ['Squad A', 'Squad B'])],
    })));

    const { container } = renderPage();

    expect(await screen.findAllByText('Shared workflow')).toHaveLength(2);
    expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(2);
    // The total counts deduplicated workflows, not rendered rows.
    expect(screen.getByText('1 workflows total')).toBeInTheDocument();
  });

  it('omits the ungrouped bucket when every workflow belongs to a squad', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }]);
    server.use(http.get('/api/sdlcs/page', () => sdlcPageResponse({
      success: true, code: '0', message: '', traceId: null,
      data: [sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])],
    })));

    renderPage();

    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();
    expect(screen.queryByText('Ungrouped')).not.toBeInTheDocument();
  });

  it('orders groups by size, then name, and keeps ungrouped last', async () => {
    mockSquads([
      { id: 7, name: 'Alpha' },
      { id: 8, name: 'Beta' },
      { id: 9, name: 'Gamma' },
    ]);
    server.use(http.get('/api/sdlcs/page', () => sdlcPageResponse({
      success: true, code: '0', message: '', traceId: null,
      data: [
        sdlcRow(1, 'alpha-1', [7]),
        sdlcRow(2, 'beta-1', [8]),
        sdlcRow(3, 'beta-2', [8]),
        sdlcRow(4, 'loose', []),
      ],
    })));

    const { container } = renderPage();

    await screen.findByText('loose');
    const headers = [...container.querySelectorAll('.sdlc-squad-group-header')]
      .map((header) => header.textContent ?? '');
    expect(headers).toHaveLength(4);
    expect(headers[0]).toContain('Beta');
    expect(headers[1]).toContain('Alpha');
    expect(headers[2]).toContain('Gamma');
    expect(headers[3]).toContain('Ungrouped');
  });

  it('shows an empty group for a squad without workflows', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }, { id: 9, name: 'Empty Squad' }]);
    server.use(http.get('/api/sdlcs/page', () => sdlcPageResponse({
      success: true, code: '0', message: '', traceId: null,
      data: [sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])],
    })));

    const { container } = renderPage();

    await screen.findByText('Full-stack delivery');
    expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(2);
    expect(screen.getByText('Empty Squad')).toBeInTheDocument();
    expect(screen.getAllByText('No SDLC workflows')).toHaveLength(1);
  });

  it('collapses and expands a group from its keyboard-operable header', async () => {
    const user = userEvent.setup();
    mockSquads([{ id: 7, name: 'Squad A' }]);
    server.use(http.get('/api/sdlcs/page', () => sdlcPageResponse({
      success: true, code: '0', message: '', traceId: null,
      data: [sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])],
    })));

    renderPage();

    await screen.findByText('Full-stack delivery');
    const toggle = screen.getByRole('button', { name: 'Collapse group' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAttribute('aria-controls', 'sdlc-group-body-squad-7');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(screen.queryByText('Full-stack delivery')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Expand group' }));
    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();

    // The header row itself is clickable too, not only the toggle button.
    // zh-CN plural rules always select the "_other" form, so count=1 renders "1 workflows".
    await user.click(screen.getByText('1 workflows'));
    await waitFor(() => expect(screen.queryByText('Full-stack delivery')).not.toBeInTheDocument());
  });

  it('shows an error with a retry instead of a partial grouped view', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }]);
    let fail = true;
    server.use(http.get('/api/sdlcs/page', () => (fail
      ? HttpResponse.json(
        { success: false, code: '500', message: 'boom', traceId: null, data: null },
        { status: 500 },
      )
      : sdlcPageResponse({
        success: true, code: '0', message: '', traceId: null,
        data: [sdlcRow(1, 'Full-stack delivery', [7], ['Squad A'])],
      }))));

    renderPage();

    expect(await screen.findByText('Could not load')).toBeInTheDocument();
    expect(screen.queryByText('Full-stack delivery')).not.toBeInTheDocument();

    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again later' }));

    expect(await screen.findByText('Full-stack delivery')).toBeInTheDocument();
  });

  it('shows only the selected squad group when filtering', async () => {
    mockSquads([{ id: 7, name: 'Squad A' }, { id: 8, name: 'Squad B' }]);
    const rows = [
      sdlcRow(1, 'Shared workflow', [7, 8]),
      sdlcRow(2, 'B-only workflow', [8]),
      sdlcRow(3, 'Unassigned workflow', []),
    ];
    server.use(http.get('/api/sdlcs/page', ({ request }) => {
      const squadParam = new URL(request.url).searchParams.get('squadIds');
      const selectedIds = squadParam ? squadParam.split(',').map(Number) : null;
      const list = selectedIds
        ? rows.filter((row) => (row.squadIds ?? []).some((id) => selectedIds.includes(id)))
        : rows;
      return HttpResponse.json({ success: true, code: '0', data: {
        list, total: list.length, pageNum: 1, pageSize: 100,
      } });
    }));

    const { container } = renderPage();
    await screen.findByText('B-only workflow');

    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by squad' }));
    await userEvent.click(await screen.findByText('Squad A', { selector: '.ant-select-item-option-content' }));

    await waitFor(() => expect(container.querySelectorAll('.sdlc-squad-group-header')).toHaveLength(1));
    expect(container.querySelector('.sdlc-squad-group-header')).toHaveTextContent('Squad A');
    expect(screen.getAllByText('Shared workflow')).toHaveLength(1);
    expect(screen.queryByText('B-only workflow')).not.toBeInTheDocument();
    expect(screen.queryByText('Unassigned workflow')).not.toBeInTheDocument();
    expect(screen.getByText('1 workflows total')).toBeInTheDocument();
  });
});


describe('routed squad grouping localization', () => {
  it('refreshes group fallbacks and preserves authored labels without rebuilding group identity', async () => {
    await i18n.changeLanguage('zh-CN');
    useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
    localStorage.removeItem('autowonder.sdlcs.view');
    server.use(
      http.get('/api/squads', () => HttpResponse.json({ success: true, data: [{ id: 7, name: '<b>Custom squad</b>', memberAgentIds: [] }] })),
      http.get('/api/squads/7', () => HttpResponse.json({ success: true, data: { id: 7, name: '<b>Custom squad</b>', memberAgentIds: [] } })),
      http.get('/api/sdlcs/page', () => HttpResponse.json({ success: true, data: { list: [{ id: 1, name: '<b>Custom resource</b>', status: 'ENABLED', workType: 'REQ', squadIds: [], squadNames: [] }, { id: 2, name: 'Known', status: 'ENABLED', squadIds: [7], squadNames: ['<b>Custom squad</b>'] }, { id: 3, name: 'Missing', status: 'ENABLED', squadIds: [42] }], total: 3, pageNum: 1, pageSize: 10 } })),
    );
    const router = createMemoryRouter([{ path: '/', element: <SdlcListPage /> }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
    await screen.findByRole('combobox', { name: 'Filter by squad' });

    await screen.findAllByText('Ungrouped');
    const groupHeader = screen.getAllByText('Ungrouped')[0];
    await act(async () => { await i18n.changeLanguage('en-US'); });
    await screen.findAllByText('Ungrouped');
    expect(screen.getAllByText('Ungrouped')[0]).toBe(groupHeader);
    expect(screen.getAllByText('Squad #42').length).toBeGreaterThan(0);
    expect(screen.getAllByText('<b>Custom squad</b>').length).toBeGreaterThan(0);
    expect(screen.getByText('<b>Custom resource</b>')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by squad' })).toBeInTheDocument();
    await act(async () => { await i18n.changeLanguage('zh-CN'); });
  });
});

it('switches a cached SDLC route and open create errors while preserving draft and query identity', async () => {
  await i18n.changeLanguage('zh-CN');
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_WRITE');
  localStorage.setItem('autowonder.sdlcs.view', 'list');
  let requests = 0;
  server.use(http.get('/api/sdlcs/page', () => {
    requests++;
    return HttpResponse.json({ success: true, data: { list: [
      { id: '334208147726012416', name: '<b>My workflow</b>', status: 'DRAFT', workType: 'REQUIREMENT', steps: [] },
      { id: '2', name: 'unknown', status: 'constructor', workType: 'constructor', steps: [] },
    ], total: 2, pageNum: 1, pageSize: 10 } });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><RouterProvider router={createMemoryRouter([{ path: '/sdlcs', element: <SdlcListPage /> }], { initialEntries: ['/sdlcs'] })} /></QueryClientProvider>);
  await screen.findByText('<b>My workflow</b>');
  await userEvent.click(screen.getByRole('button', { name: /New$/ }));
  await userEvent.type(screen.getByLabelText('Description'), 'raw draft <i>content</i>');
  await userEvent.type(screen.getByLabelText('Workflow name'), 'x');
  await userEvent.clear(screen.getByLabelText('Workflow name'));
  await screen.findByText('Enter a name');
  await act(async () => { await i18n.changeLanguage('en-US'); });
  expect(await screen.findByText('Enter a name')).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'New SDLC workflow' })).toBeInTheDocument();
  expect(screen.getByLabelText('Description')).toHaveValue('raw draft <i>content</i>');
  expect(screen.getAllByRole('button', { name: 'Delete SDLC workflow' })[0]).toBeInTheDocument();
  expect(screen.getByText('Draft')).toBeInTheDocument();
  expect(screen.getByText('Requirement')).toBeInTheDocument();
  expect(screen.getAllByText('constructor')).toHaveLength(2);
  expect(screen.getByText('2 workflows total')).toBeInTheDocument();
  expect(requests).toBe(1);
  // Both the list and the grouped query are registered, but only the active view fetched.
  const loadedQueries = client.getQueryCache().findAll({ queryKey: ['sdlcs'] })
    .filter((query) => query.state.data !== undefined);
  expect(loadedQueries).toHaveLength(1);
  await act(async () => { await i18n.changeLanguage('zh-CN'); });
});

afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

it.each([[0, '0 workflows total'], [1, '1 workflow total'], [3, '3 workflows total']])('renders list total with the %s count and keeps the create command guarded', async (count, total) => {
  await i18n.changeLanguage('en-US');
  localStorage.setItem('autowonder.sdlcs.view', 'grouped');
  useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'O', description: '' }, 'READ_ONLY');
  server.use(http.get('/api/sdlcs/page', () => HttpResponse.json({ success: true, data: { list: [], total: count, pageNum: 1, pageSize: 10 } })));
  const error = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
  renderPage();
  await screen.findByText(total);
  await userEvent.click(screen.getByRole('button', { name: 'New' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(error).toHaveBeenCalledWith('Current access: Read-only access. New SDLC workflow requires Read and write access.');
  error.mockRestore();
});
