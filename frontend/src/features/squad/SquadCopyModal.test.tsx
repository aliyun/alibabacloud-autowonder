import { i18n } from '@/shared/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { SquadCopyModal } from './SquadCopyModal';
import type { Squad, SquadCopyTargetResult } from './api';

const SQUAD: Squad = {
  id: 5,
  name: 'Development squad',
  description: 'Responsible for development',
  memberCount: 2,
  gmtCreate: '2026-10-01',
};

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

function fail(message: string, code = '35010') {
  return HttpResponse.json(
    { success: false, code, message, traceId: null, data: null },
    { status: 200 },
  );
}

function renderModal(onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ConfigProvider locale={zhCN}>
        <SquadCopyModal squad={SQUAD} onClose={onClose} />
      </ConfigProvider>
    </QueryClientProvider>,
  );
  return { ...view, onClose };
}

function stubCheck(
  eligible: boolean,
  missing: { agentId: number; agentName: string }[] = [],
  dependencies: string[] = [],
) {
  server.use(http.get('/api/squads/5/copy-check', () => ok({
    eligible,
    missingOnlineVersions: missing,
    missingDependencies: dependencies,
  })));
}

/** Target list stub: records each request's query string; returns the name + description fields by default. */
function targetStub(responder: (keyword: string, page: number) => { list: unknown[]; total: number }) {
  const calls: { keyword: string; page: number }[] = [];
  server.use(http.get('/api/squads/5/copy-targets', ({ request }) => {
    const url = new URL(request.url);
    const keyword = url.searchParams.get('keyword') ?? '';
    const page = Number(url.searchParams.get('page') ?? '1');
    calls.push({ keyword, page });
    return ok({ ...responder(keyword, page), pageNum: page, pageSize: 10 });
  }));
  return calls;
}

function resultRow(workspaceId: number) {
  return screen.getByTestId(`copy-result-${workspaceId}`);
}

async function findDialogByTitle(title: string): Promise<HTMLElement> {
  const titleNode = await screen.findByText(title, { selector: '.ant-modal-title' });
  const modal = titleNode.closest('[role="dialog"]');
  expect(modal).not.toBeNull();
  const wrap = (modal as HTMLElement).closest('.ant-modal-wrap') as HTMLElement;
  await waitFor(() => { expect(wrap.style.display).not.toBe('none'); });
  return modal as HTMLElement;
}

describe('SquadCopyModal', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh-CN');
    vi.restoreAllMocks();
  });

  it('blocks the copy flow and lists agents without an online version', async () => {
    // Older server responses lack the missingDependencies field; the blocked section must still render instead of crashing.
    server.use(http.get('/api/squads/5/copy-check', () => ok({
      eligible: false,
      missingOnlineVersions: [{ agentId: 9, agentName: 'Backend agent' }, { agentId: 10, agentName: 'Frontend agent' }],
    })));
    let targetRequests = 0;
    server.use(http.get('/api/squads/5/copy-targets', () => {
      targetRequests += 1;
      return ok({ list: [], total: 0, pageNum: 1, pageSize: 10 });
    }));

    renderModal();

    expect(await screen.findByText('These Agents have no online version, so the squad cannot be copied')).toBeInTheDocument();
    const list = screen.getByTestId('copy-blocked-list');
    expect(within(list).getByText('Backend agent')).toBeInTheDocument();
    expect(within(list).getByText('Frontend agent')).toBeInTheDocument();
    expect(screen.queryByTestId('copy-blocked-dependencies')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Search workspace names' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm copy' })).not.toBeInTheDocument();
    expect(targetRequests).toBe(0);
  });

  it('blocks the copy flow and lists broken references with readable kinds', async () => {
    stubCheck(false, [], [
      'agent#40474',
      'skill#3',
      'plugin#legacy-tool',
      'environment_variable#7',
      'sdlc#30',
      'mystery#1',
    ]);
    let targetRequests = 0;
    server.use(http.get('/api/squads/5/copy-targets', () => {
      targetRequests += 1;
      return ok({ list: [], total: 0, pageNum: 1, pageSize: 10 });
    }));

    renderModal();

    expect(await screen.findByText('The squad has broken references and cannot be copied')).toBeInTheDocument();
    const list = screen.getByTestId('copy-blocked-dependencies-list');
    expect(within(list).getByText('Agent #40474')).toBeInTheDocument();
    expect(within(list).getByText('Capability #3')).toBeInTheDocument();
    expect(within(list).getByText('Plugin legacy-tool')).toBeInTheDocument();
    expect(within(list).getByText('Environment variable #7')).toBeInTheDocument();
    expect(within(list).getByText('SDLC workflow #30')).toBeInTheDocument();
    // Unknown kinds keep the server's raw reference instead of being silently dropped
    expect(within(list).getByText('mystery#1')).toBeInTheDocument();
    expect(screen.queryByTestId('copy-blocked-list')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm copy' })).not.toBeInTheDocument();
    expect(targetRequests).toBe(0);
  });

  it('lists both version blocks and broken references when both block the copy', async () => {
    stubCheck(false, [{ agentId: 9, agentName: 'Backend agent' }], ['agent#40474']);

    renderModal();

    expect(await screen.findByText('These Agents have no online version, so the squad cannot be copied')).toBeInTheDocument();
    expect(screen.getByTestId('copy-blocked-list')).toHaveTextContent('Backend agent');
    expect(screen.getByTestId('copy-blocked-dependencies-list')).toHaveTextContent('Agent #40474');
    expect(screen.queryByRole('button', { name: 'Confirm copy' })).not.toBeInTheDocument();
  });

  it('offers a re-check when the pre-check request fails', async () => {
    let attempt = 0;
    server.use(http.get('/api/squads/5/copy-check', () => {
      attempt += 1;
      return attempt === 1 ? fail('Check service temporarily unavailable') : ok({ eligible: true, missingOnlineVersions: [] });
    }));
    targetStub(() => ({ list: [{ id: 2, name: 'Target workspace', description: '' }], total: 1 }));

    renderModal();

    expect(await screen.findByText('The copy pre-check failed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));

    expect(await screen.findByText('Target workspace')).toBeInTheDocument();
  });

  it('keeps confirm disabled until a target is selected', async () => {
    stubCheck(true);
    targetStub(() => ({
      list: [
        { id: 2, name: 'Target workspace A', description: 'Description A' },
        { id: 3, name: 'Target workspace B', description: '' },
      ],
      total: 2,
    }));

    renderModal();

    expect(await screen.findByText('2 available workspaces')).toBeInTheDocument();
    expect(screen.getByText('Description A')).toBeInTheDocument();
    expect(screen.getByText('No description')).toBeInTheDocument();

    const confirm = screen.getByRole('button', { name: 'Confirm copy' });
    expect(confirm).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace A' }));
    expect(screen.getByRole('button', { name: 'Confirm copy' })).toBeEnabled();
    expect(screen.getByTestId('copy-selected-summary')).toHaveTextContent('1 targets selected');
  });

  it('keeps selections across pages and search, and lets tags remove them', async () => {
    stubCheck(true);
    const calls = targetStub((keyword, page) => {
      if (keyword) {
        return { list: [{ id: 9, name: 'Search hit', description: '' }], total: 1 };
      }
      return page === 1
        ? { list: [{ id: 2, name: 'Target workspace A', description: '' }], total: 11 }
        : { list: [{ id: 3, name: 'Target workspace B', description: '' }], total: 11 };
    });

    renderModal();

    expect(await screen.findByText('Target workspace A')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace A' }));

    await userEvent.click(screen.getByTitle('2'));
    expect(await screen.findByText('Target workspace B')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace B' }));
    expect(screen.getByTestId('copy-selected-summary')).toHaveTextContent('2 targets selected');

    // Changing the search returns to page one; selected targets are retained
    await userEvent.type(screen.getByRole('textbox', { name: 'Search workspace names' }), 'search');
    expect(await screen.findByText('Search hit')).toBeInTheDocument();
    await waitFor(() => { expect(calls.some((call) => call.keyword === 'search' && call.page === 1)).toBe(true); });
    expect(screen.getByTestId('copy-selected-summary')).toHaveTextContent('2 targets selected');

    // Deselect a single selected target
    const tag = within(screen.getByTestId('copy-selected-summary')).getByText('Target workspace A').closest('.ant-tag') as HTMLElement;
    await userEvent.click(tag.querySelector('.ant-tag-close-icon') as HTMLElement);
    expect(screen.getByTestId('copy-selected-summary')).toHaveTextContent('1 targets selected');
  });

  it('shows the empty hint when a keyword matches nothing', async () => {
    stubCheck(true);
    targetStub((keyword) => (keyword
      ? { list: [], total: 0 }
      : { list: [{ id: 2, name: 'Target workspace A', description: '' }], total: 1 }));

    renderModal();
    await screen.findByText('Target workspace A');

    await userEvent.type(screen.getByRole('textbox', { name: 'Search workspace names' }), 'nonexistent workspace');
    expect(await screen.findByText('No workspace name matches “nonexistent workspace”')).toBeInTheDocument();
  });

  it('cancelling the confirmation dialog has no side effect', async () => {
    stubCheck(true);
    targetStub(() => ({ list: [{ id: 2, name: 'Target workspace A', description: '' }], total: 1 }));
    let copyCalls = 0;
    server.use(http.post('/api/squads/5/copy', () => {
      copyCalls += 1;
      return ok({ requestId: 'r1', results: [] });
    }));

    renderModal();
    await screen.findByText('Target workspace A');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace A' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm copy' }));

    const confirm = await findDialogByTitle('Confirm copying to workspaces');
    expect(within(confirm).getByText('Source squad')).toBeInTheDocument();
    expect(within(confirm).getByText('Development squad')).toBeInTheDocument();
    expect(within(confirm).getByText('Target workspace A')).toBeInTheDocument();
    expect(within(confirm).getByText('Repository bindings are not copied; copied Agents start with no repository permissions')).toBeInTheDocument();
    expect(within(confirm).getByText('Copied Agents go online immediately')).toBeInTheDocument();
    expect(within(confirm).getByText('Executors start offline with fresh credentials and must be restarted in the target environment')).toBeInTheDocument();

    await userEvent.click(within(confirm).getByRole('button', { name: /Cancel/ }));

    await waitFor(() => {
      const wrap = confirm.closest('.ant-modal-wrap') as HTMLElement;
      expect(wrap.style.display).toBe('none');
    });
    expect(copyCalls).toBe(0);
    expect(screen.getByTestId('copy-selected-summary')).toHaveTextContent('1 targets selected');
  });

  it('submits the selected targets and shows per-target results with links and reasons', async () => {
    stubCheck(true);
    targetStub(() => ({
      list: [
        { id: 2, name: 'Target workspace A', description: '' },
        { id: 3, name: 'Target workspace B', description: '' },
      ],
      total: 2,
    }));
    const bodies: { requestId: string; targetWorkspaceIds: number[] }[] = [];
    server.use(http.post('/api/squads/5/copy', async ({ request }) => {
      const body = await request.json() as { requestId: string; targetWorkspaceIds: number[] };
      bodies.push(body);
      const results: SquadCopyTargetResult[] = body.targetWorkspaceIds.map((id) => (id === 2
        ? { workspaceId: 2, workspaceName: 'Target workspace A', success: true, squadId: 15, errorCode: null, message: null }
        : { workspaceId: 3, workspaceName: 'Target workspace B', success: false, squadId: null, errorCode: '35006', message: 'A copy dependency cannot be resolved: skill#3' }));
      return ok({ requestId: body.requestId, results });
    }));

    renderModal();
    await screen.findByText('Target workspace A');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace A' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace B' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm copy' }));
    const confirm = await findDialogByTitle('Confirm copying to workspaces');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Confirm copy' }));

    expect(await screen.findByText('Copy results')).toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    expect(bodies[0].targetWorkspaceIds.sort()).toEqual([2, 3]);
    expect(bodies[0].requestId).toBeTruthy();

    const successRow = resultRow(2);
    expect(within(successRow).getByText('Copied')).toBeInTheDocument();
    expect(within(successRow).getByRole('link', { name: 'View squad #15' }))
      .toHaveAttribute('href', '/squads?squadId=15&workspaceId=2');

    const failedRow = resultRow(3);
    expect(within(failedRow).getByText('Failed')).toBeInTheDocument();
    expect(within(failedRow).getByText('A copy dependency cannot be resolved: skill#3')).toBeInTheDocument();
    expect(screen.getByText('Only the selected failed targets are retried; successful copies are never duplicated')).toBeInTheDocument();
  });

  it('retries only the selected failed targets and merges the new results', async () => {
    stubCheck(true);
    targetStub(() => ({
      list: [
        { id: 2, name: 'Target workspace A', description: '' },
        { id: 3, name: 'Target workspace B', description: '' },
        { id: 4, name: 'Target workspace C', description: '' },
      ],
      total: 3,
    }));
    const bodies: { requestId: string; targetWorkspaceIds: number[] }[] = [];
    server.use(http.post('/api/squads/5/copy', async ({ request }) => {
      const body = await request.json() as { requestId: string; targetWorkspaceIds: number[] };
      bodies.push(body);
      if (bodies.length === 1) {
        return ok({
          requestId: body.requestId,
          results: body.targetWorkspaceIds.map((id) => (id === 2
            ? { workspaceId: 2, workspaceName: 'Target workspace A', success: true, squadId: 15, errorCode: null, message: null }
            : {
              workspaceId: id,
              workspaceName: id === 3 ? 'Target workspace B' : 'Target workspace C',
              success: false,
              squadId: null,
              errorCode: '35006',
              message: id === 3 ? 'A copy dependency cannot be resolved: skill#3' : 'A copy dependency cannot be resolved: env#7',
            })) as SquadCopyTargetResult[],
        });
      }
      return ok({
        requestId: body.requestId,
        results: body.targetWorkspaceIds.map((id) => ({
          workspaceId: id,
          workspaceName: 'Target workspace B',
          success: true,
          squadId: 33,
          errorCode: null,
          message: null,
        })),
      });
    }));

    renderModal();
    await screen.findByText('Target workspace A');
    for (const name of ['Target workspace A', 'Target workspace B', 'Target workspace C']) {
      await userEvent.click(screen.getByRole('checkbox', { name }));
    }
    await userEvent.click(screen.getByRole('button', { name: 'Confirm copy' }));
    const firstConfirm = await findDialogByTitle('Confirm copying to workspaces');
    await userEvent.click(within(firstConfirm).getByRole('button', { name: 'Confirm copy' }));
    await screen.findByText('Copy results');

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Target workspace B for retry' }));
    await userEvent.click(screen.getByRole('button', { name: /Retry selected/ }));

    const retryConfirm = await findDialogByTitle('Confirm copying to workspaces');
    expect(within(retryConfirm).getByText('Target workspace B')).toBeInTheDocument();
    expect(within(retryConfirm).queryByText('Target workspace A')).not.toBeInTheDocument();
    await userEvent.click(within(retryConfirm).getByRole('button', { name: 'Confirm copy' }));

    await waitFor(() => { expect(bodies).toHaveLength(2); });
    expect(bodies[1].targetWorkspaceIds).toEqual([3]);
    expect(bodies[1].requestId).not.toBe(bodies[0].requestId);
    expect(bodies.some((body) => body.targetWorkspaceIds.includes(2))).toBe(true);
    expect(bodies[1].targetWorkspaceIds).not.toContain(2);

    await waitFor(() => {
      expect(within(resultRow(3)).getByText('Copied')).toBeInTheDocument();
    });
    expect(within(resultRow(2)).getByText('Copied')).toBeInTheDocument();
    expect(within(resultRow(4)).getByText('Failed')).toBeInTheDocument();
  });

  it('keeps the same request id when the same confirmation is resubmitted after a failure', async () => {
    stubCheck(true);
    targetStub(() => ({ list: [{ id: 2, name: 'Target workspace A', description: '' }], total: 1 }));
    const bodies: { requestId: string }[] = [];
    server.use(http.post('/api/squads/5/copy', async ({ request }) => {
      const body = await request.json() as { requestId: string };
      bodies.push(body);
      if (bodies.length === 1) {
        return fail('Copy request temporarily unavailable');
      }
      return ok({
        requestId: body.requestId,
        results: [{ workspaceId: 2, workspaceName: 'Target workspace A', success: true, squadId: 15, errorCode: null, message: null }],
      });
    }));

    renderModal();
    await screen.findByText('Target workspace A');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace A' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm copy' }));
    const confirm = await findDialogByTitle('Confirm copying to workspaces');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Confirm copy' }));

    expect(await within(confirm).findByText('Copy request temporarily unavailable')).toBeInTheDocument();

    await userEvent.click(within(confirm).getByRole('button', { name: 'Confirm copy' }));
    await screen.findByText('Copy results');
    expect(bodies).toHaveLength(2);
    expect(bodies[1].requestId).toBe(bodies[0].requestId);
  });

  it('disables the confirmation dialog while the copy is running', async () => {
    stubCheck(true);
    targetStub(() => ({ list: [{ id: 2, name: 'Target workspace A', description: '' }], total: 1 }));
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    server.use(http.post('/api/squads/5/copy', async () => {
      await gate;
      return ok({
        requestId: 'r1',
        results: [{ workspaceId: 2, workspaceName: 'Target workspace A', success: true, squadId: 15, errorCode: null, message: null }],
      });
    }));

    renderModal();
    await screen.findByText('Target workspace A');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Target workspace A' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm copy' }));
    const confirm = await findDialogByTitle('Confirm copying to workspaces');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Confirm copy' }));

    expect(await within(confirm).findByLabelText('Copying, please keep this dialog open')).toBeInTheDocument();
    expect(within(confirm).getByRole('button', { name: /Cancel/ })).toBeDisabled();

    await act(async () => { release?.(); });
    expect(await screen.findByText('Copy results')).toBeInTheDocument();
  });
});
