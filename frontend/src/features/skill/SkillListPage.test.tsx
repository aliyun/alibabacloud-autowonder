import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { server } from '@/test/mocks/server';
import { SkillListPage } from './SkillListPage';
import { useAuthStore } from '@/shared/auth/store';
import { message } from 'antd';
import { i18n } from '@/shared/i18n';
import type { ExecutorVO } from '@/features/executor/api';
import type { BatchSkillCategoryResult, Category, Skill, SkillPackageFileContent } from './api';

const clients: QueryClient[] = [];
const fixtureCleanups: Array<{ finish: () => Promise<void>; complete: () => Promise<void> }> = [];
let restoreAfterCompletion: (() => void | Promise<void>) | undefined;

function fixtureGate<T>(cleanupValue: T, complete: () => Promise<void>) {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  const completions: Array<Promise<PromiseSettledResult<unknown>[]>> = [];
  const release = (value: T = cleanupValue) => { resolve(value); };
  const finish = async () => {
    release();
    const results = (await Promise.all(completions)).flat();
    const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, 'Skill fixture completion failed');
  };
  fixtureCleanups.push({ finish, complete });
  return {
    promise, release, complete,
    track<R>(work: Promise<R>): Promise<R> {
      completions.push(Promise.allSettled([work]));
      return work;
    },
  };
}

async function cleanupSkillPage() {
  const fixtures = fixtureCleanups.splice(0);
  const ownedClients = clients.splice(0);
  const restore = restoreAfterCompletion;
  restoreAfterCompletion = undefined;
  const errors: unknown[] = [];
  try {
    try {
      await act(async () => {
        const results = await Promise.allSettled(fixtures.map(({ finish }) => finish()));
        errors.push(...results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []));
      });
    } catch (error) {
      errors.push(error);
    }
    try {
      // An MSW handler returning does not mean the response was consumed, nor that the mutation's onSuccess has completed.
      await waitFor(() => {
        for (const client of ownedClients) expect(client.isMutating()).toBe(0);
      });
    } catch (error) {
      errors.push(error);
    }
    // File reads, inspection and submit wrap-up also involve page state beyond mutations.
    const results = await Promise.allSettled(fixtures.map(({ complete }) => Promise.resolve().then(complete)));
    errors.push(...results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []));
  } finally {
    // Clean up item by item even if waiting failed; the file hooks report independently without wrapping or replacing the test body's original assertions.
    for (const dispose of [cleanup, ...ownedClients.map((client) => () => client.clear()), restore]) {
      try {
        await dispose?.();
      } catch (error) {
        errors.push(error);
      }
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Skill fixture cleanup failed');
}

async function pageDialog(container: HTMLElement, name: string) {
  return waitFor(() => {
    // Portal discovery can only happen while the original page is still mounted; later operations hold this dialog instead of re-querying the next page.
    expect(container).toBeInTheDocument();
    return screen.getByRole('dialog', { name });
  });
}

function renderPage(accessLevel: 'READ_ONLY' | 'READ_WRITE' = 'READ_WRITE') {
  useAuthStore.setState({ accessLevel });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(queryClient);
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SkillListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const onlineExecutor: ExecutorVO = {
  id: 7,
  agentId: 11,
  agentName: 'Regression engineer',
  name: 'Local Runtime',
  status: 'ONLINE',
  clientKind: 'qoder-cli',
  lastConnectIp: null,
  lastConnectHostname: null,
  lastHeartbeat: null,
  gmtCreate: '2026-07-01T10:00:00Z',
};

// Since "MCP runs locally on the selected Runtime", the connection test first opens a dialog to pick an online Runtime and only sends the request after confirmation.
// The Runtime list is an async query; do not rely on a preselected value, and do not treat the virtual listbox as a click target.
async function pickRuntimeAndConfirm(container: HTMLElement) {
  await userEvent.click(within(container).getByRole('button', { name: /Test connection/ }));
  const dialog = await pageDialog(container, 'Select a Runtime for testing');
  expect(dialog).toHaveTextContent('Select a Runtime for testing');
  expect(onlineExecutor.status).toBe('ONLINE');
  const input = within(dialog).getByRole('combobox');
  const select = input.closest('.ant-select') as HTMLElement;
  expect(select).not.toBeNull();
  await userEvent.click(select.querySelector('.ant-select-selector') as HTMLElement);

  const label = `${onlineExecutor.name} (${onlineExecutor.agentName} · #${onlineExecutor.id})`;
  const option = await waitFor(() => {
    expect(dialog).toBeInTheDocument();
    expect(dialog).toBeVisible();
    expect(select).toContainElement(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const controls = input.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    const associated = input.ownerDocument.getElementById(controls!);
    expect(associated).not.toBeNull();
    const dropdown = associated!.closest('.ant-select-dropdown') as HTMLElement;
    expect(dropdown).not.toBeNull();
    expect(dropdown).toBeVisible();
    const target = within(dropdown).getByText(label, { selector: '.ant-select-item-option-content' });
    expect(target).toBeVisible();
    expect(target.closest('.ant-select-item-option')).not.toHaveClass('ant-select-item-option-disabled');
    // Wait for the actual pointer state of the target and its ancestors; do not disable userEvent's pointer checks.
    for (let node: HTMLElement | null = target; node; node = node.parentElement) {
      expect(getComputedStyle(node).pointerEvents).not.toBe('none');
    }
    return target;
  }, { timeout: 3000 });
  await userEvent.click(option);
  expect(select.querySelector('.ant-select-selection-item')).toHaveTextContent(label);

  const confirm = within(dialog).getByRole('button', { name: 'OK' });
  expect(confirm).toBeEnabled();
  await userEvent.click(confirm);
}

describe('SkillListPage', () => {
  afterEach(cleanupSkillPage);

  it('renders consistent English copy for skill management', async () => {
    server.use(
      http.get('/api/skills', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [
              { id: 1, name: 'GitHub MCP', type: 'MCP', installSpec: 'npx @anthropic/mcp-server-github', description: 'GitHub integration', version: 1, gmtCreate: '2026-07-01' },
              { id: 2, name: 'Code Review', type: 'SKILL', installSpec: 'built-in', description: 'Automatic code review', version: 1, gmtCreate: '2026-07-01' },
            ],
            total: 2, pageNum: 1, pageSize: 20,
          },
        });
      }),
    );
    renderPage();
    expect(await screen.findByText('GitHub MCP')).toBeInTheDocument();
    expect(screen.getByText('Code Review')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Capabilities' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add capability/ })).toBeInTheDocument();
    expect(screen.getByText('All')).toBeInTheDocument();
    expect(screen.getAllByText('MCP service').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Skill').length).toBeGreaterThanOrEqual(1);
    // The access method / updated at / updated by / version columns were removed from the list (too many columns caused horizontal scrolling); the detail modal still shows them
    expect(within(screen.getByRole('table')).queryByText('Access method')).toBeNull();
    expect(within(screen.getByRole('table')).queryByText('Updated at')).toBeNull();
    expect(within(screen.getByRole('table')).queryByText('Updated by')).toBeNull();
    expect(within(screen.getByRole('table')).queryByText('Version')).toBeNull();
    expect(screen.getAllByText('Details').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Delete')[0].closest('.aw-skill-ops')).toBeInTheDocument();
    expect(screen.queryByText('npx @anthropic/mcp-server-github')).not.toBeInTheDocument();
    expect(screen.queryByText('built-in')).not.toBeInTheDocument();
  });

  it('drives table pagination from the backend total, not the current page length', async () => {
    const requestedPages: number[] = [];
    server.use(
      http.get('/api/skills', ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1');
        requestedPages.push(page);
        // The backend returns the real total 45 but the current page carries only 2 rows: pagination must be computed from 45, not the current page's 2 rows
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [
              { id: 1, name: 'Skill One', type: 'SKILL', installSpec: 'built-in', description: 'One', version: 1, gmtCreate: '2026-07-01' },
              { id: 2, name: 'Skill Two', type: 'SKILL', installSpec: 'built-in', description: 'Two', version: 1, gmtCreate: '2026-07-01' },
            ],
            total: 45, pageNum: page, pageSize: 20,
          },
        });
      }),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );

    renderPage();
    await screen.findByText('Skill One');

    // The total comes from the backend total (45): showTotal and the page count both render from it, not the current page's 2 rows
    expect(screen.getByText('45 capabilities')).toBeInTheDocument();
    expect(document.querySelector('.ant-pagination-item-3')).not.toBeNull();

    // Navigating to page 2 re-requests with page=2
    await userEvent.click(document.querySelector('.ant-pagination-item-2 a') as HTMLElement);
    await waitFor(() => expect(requestedPages).toContain(2));
  });

  it('opens a detail modal with description and install spec', async () => {
    server.use(
      http.get('/api/skills', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [
              {
                id: 1,
                name: 'GitHub MCP',
                type: 'MCP',
                installSpec: 'npx @anthropic/mcp-server-github',
                description: 'GitHub integration',
                sourceType: 'INSTALL_SPEC',
                version: 1,
                gmtCreate: '2026-07-01T10:00:00Z',
                gmtModified: '2026-07-12T12:30:00Z',
                modifierName: 'Cai He',
              },
            ],
            total: 1, pageNum: 1, pageSize: 20,
          },
        });
      }),
    );

    renderPage();
    await screen.findByText('GitHub MCP');
    await userEvent.click(screen.getByRole('button', { name: /Details/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Capability details');
    expect(dialog).toHaveTextContent('GitHub integration');
    expect(dialog).toHaveTextContent('npx @anthropic/mcp-server-github');
    expect(dialog).toHaveTextContent('Cai He');
    expect(dialog).not.toHaveTextContent('Package contents');
    expect(dialog).not.toHaveTextContent('Download skill package');
  });

  it('tests MCP connection and renders success feedback with latency', async () => {
    let tests = 0;
    server.use(
      http.get('/api/skills', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [
              { id: 1, name: 'GitHub MCP', type: 'MCP', installSpec: '{"transport":"http","url":"https://example.com/mcp"}', description: 'GitHub integration', version: 1, gmtCreate: '2026-07-01' },
              { id: 2, name: 'Code Review', type: 'SKILL', installSpec: 'built-in', description: 'Automatic code review', version: 1, gmtCreate: '2026-07-01' },
            ],
            total: 2, pageNum: 1, pageSize: 20,
          },
        });
      }),
      http.get('/api/executors', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [onlineExecutor],
        });
      }),
      http.post('/api/skills/1/connection-test', ({ request }) => {
        tests += 1;
        // The MCP connection test must carry the selected Runtime
        expect(new URL(request.url).searchParams.get('executorId')).toBe(String(onlineExecutor.id));
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { success: true, message: 'Connection successful', durationMs: 42 },
        });
      }),
    );

    const { container } = renderPage();
    await within(container).findByText('GitHub MCP');
    expect(within(container).getAllByRole('button', { name: /Test connection/ })).toHaveLength(1);

    await pickRuntimeAndConfirm(container);

    // The connection result shares the name's row: only the de-emphasized tool count stays inline; the full result goes into title
    const suffix = await within(container).findByText('0 tools', { selector: '.aw-skill-conn' });
    expect(suffix).toHaveAttribute('title', 'Connected (42 ms) · View 0 tools');
    expect(tests).toBe(1);
  });

  it('tests MCP connection and renders backend failure reason', async () => {
    let tests = 0;
    server.use(
      http.get('/api/skills', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: {
            list: [
              { id: 1, name: 'Broken MCP', type: 'MCP', installSpec: '{"transport":"http","url":"https://example.com/mcp"}', description: 'Broken integration', version: 1, gmtCreate: '2026-07-01' },
            ],
            total: 1, pageNum: 1, pageSize: 20,
          },
        });
      }),
      http.get('/api/executors', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: [onlineExecutor],
        });
      }),
      http.post('/api/skills/1/connection-test', ({ request }) => {
        tests += 1;
        expect(new URL(request.url).searchParams.get('executorId')).toBe(String(onlineExecutor.id));
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { success: false, message: 'HTTP 401 Unauthorized', durationMs: 18 },
        });
      }),
    );

    const { container } = renderPage();
    await within(container).findByText('Broken MCP');

    await pickRuntimeAndConfirm(container);

    const suffix = await within(container).findByText('Connection failed', { selector: '.aw-skill-conn' });
    expect(suffix).toHaveAttribute('title', 'Connection failed: HTTP 401 Unauthorized');
    expect(tests).toBe(1);
  });

  it('does not warn when the create modal form is closed', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    server.use(
      http.get('/api/skills', () => {
        return HttpResponse.json({
          success: true, code: '0', message: '', traceId: null,
          data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
        });
      }),
    );

    renderPage();
    expect(await screen.findByRole('button', { name: /Add capability/ })).toBeInTheDocument();
    expect(errorSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('Instance created by `useForm` is not connected to any Form element'),
    );
    errorSpy.mockRestore();
  });

  it('keeps create visible but denies opening it for read-only members', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    server.use(
      http.get('/api/skills', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
      })),
    );

    renderPage('READ_ONLY');
    const createButton = await screen.findByRole('button', { name: /Add capability/ });
    await userEvent.click(createButton);

    expect(errorSpy).toHaveBeenCalledWith('Current access: Read-only access. Add capability requires Read and write access.');
    expect(screen.queryByRole('dialog', { name: /Add capability/ })).not.toBeInTheDocument();
    errorSpy.mockRestore();
  });

  it('filter tab does not show PLUGIN option', async () => {
    server.use(
      http.get('/api/skills', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );

    renderPage();
    await screen.findByText('All');
    expect(screen.getByText('All')).toBeInTheDocument();
    expect(screen.getAllByText('Skill').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('MCP service').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('Plugin')).not.toBeInTheDocument();
  });

  it('create modal type dropdown does not show PLUGIN option', async () => {
    server.use(
      http.get('/api/skills', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
      })),
      http.get('/api/executors', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: [],
      })),
    );

    renderPage();
    const createButton = await screen.findByRole('button', { name: /Add capability/ });
    await userEvent.click(createButton);

    const dialog = await screen.findByRole('dialog', { name: /Add capability/ });
    expect(dialog).toBeInTheDocument();

    const typeSelect = dialog.querySelector('.ant-select-selector') as HTMLElement;
    await userEvent.click(typeSelect);

    await vi.waitFor(() => {
      const options = document.querySelectorAll('.ant-select-item-option-content');
      expect(options.length).toBeGreaterThan(0);
    });

    const dropdownOptions = document.querySelectorAll('.ant-select-item-option-content');
    const optionTexts = Array.from(dropdownOptions).map((el) => el.textContent);
    expect(optionTexts).toContain('Skill');
    expect(optionTexts).toContain('MCP service');
    expect(optionTexts).not.toContain('Plugin');
  });
});

const PACKAGE_SKILL: Skill = {
  id: 1,
  name: 'custom-skill',
  type: 'SKILL',
  installSpec: '{"source":"OSS_ZIP"}',
  description: 'Uploaded skill package',
  sourceType: 'OSS_ZIP',
  packageOssRef: 'skills/10002/custom-skill.zip',
  packageFileName: 'custom-skill.zip',
  packageSize: 2048,
  version: 1,
  gmtCreate: '2026-07-01T10:00:00Z',
};

// The scripts directory intentionally has no explicit DIR record, to verify the frontend can infer the hierarchy from flat paths.
const PACKAGE_FILES = [
  { path: 'references', name: 'references', dir: true, size: 0, kind: 'DIR' },
  { path: 'assets', name: 'assets', dir: true, size: 0, kind: 'DIR' },
  { path: 'bin', name: 'bin', dir: true, size: 0, kind: 'DIR' },
  { path: 'SKILL.md', name: 'SKILL.md', dir: false, size: 2048, kind: 'TEXT' },
  { path: 'references/guide.md', name: 'guide.md', dir: false, size: 2048, kind: 'TEXT' },
  { path: 'scripts/run.sh', name: 'run.sh', dir: false, size: 1024, kind: 'TEXT' },
  { path: 'assets/logo.png', name: 'logo.png', dir: false, size: 2048, kind: 'IMAGE' },
  { path: 'bin/tool', name: 'tool', dir: false, size: 1024, kind: 'BINARY' },
];

const FILE_CONTENTS: Record<string, SkillPackageFileContent> = {
  'SKILL.md': {
    path: 'SKILL.md',
    fileName: 'SKILL.md',
    content: '# Skill notes\n\nThis is a Markdown file inside the package.',
    binary: false,
  },
  'references/guide.md': {
    path: 'references/guide.md',
    fileName: 'guide.md',
    content: '# Reference document',
    binary: false,
  },
  'scripts/run.sh': {
    path: 'scripts/run.sh',
    fileName: 'run.sh',
    content: '#!/bin/sh\necho run',
    binary: false,
  },
};

interface PackageHandlerOptions {
  skill?: Record<string, unknown>;
  filesBody?: Record<string, unknown>;
  onFileRequest?: (path: string | null) => void;
}

function packageHandlers(options: PackageHandlerOptions = {}) {
  return [
    http.get('/api/skills', () => HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { list: [options.skill ?? PACKAGE_SKILL], total: 1, pageNum: 1, pageSize: 20 },
    })),
    http.get('/api/skills/1/package/files', () => HttpResponse.json(options.filesBody ?? {
      success: true, code: '0', message: '', traceId: null,
      data: { files: PACKAGE_FILES, format: 'zip' },
    })),
    http.get('/api/skills/1/package/file', ({ request }) => {
      const path = new URL(request.url).searchParams.get('path');
      options.onFileRequest?.(path);
      const content = FILE_CONTENTS[path ?? ''];
      return HttpResponse.json(content
        ? { success: true, code: '0', message: '', traceId: null, data: content }
        : { success: false, code: '10404', message: 'The package does not contain this file', traceId: null });
    }),
  ];
}

function packageTreeTitles(scope: HTMLElement = document.body): string[] {
  const tree = within(scope).getByTestId('skill-package-tree');
  return Array.from(tree.querySelectorAll<HTMLElement>('.ant-tree-title'))
    .map((node) => node.textContent ?? '');
}

async function clickPackageNode(label: RegExp, scope: HTMLElement = document.body) {
  const tree = within(scope).getByTestId('skill-package-tree');
  const target = Array.from(tree.querySelectorAll<HTMLElement>('.ant-tree-title'))
    .find((node) => label.test(node.textContent ?? ''));
  if (!target) {
    throw new Error(`Node not found in the skill package tree: ${label}`);
  }
  await userEvent.click(target);
}

function packagePreview(scope: HTMLElement = document.body): HTMLElement {
  return within(scope).getByTestId('skill-package-preview');
}

// While click is replaced with a no-op the link is still attached to body (remove happens after click), so retrieve it from the DOM to assert.
// Do not use spy.mock.instances — vitest 0.34 types it by the return value, and click returning void would not compile.
function spyAnchorClick() {
  let captured: HTMLAnchorElement | null = null;
  const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
    captured = document.querySelector<HTMLAnchorElement>('a[download]');
  });
  return { spy, anchor: () => captured };
}

describe('SkillListPage package content', () => {
  afterEach(cleanupSkillPage);

  beforeEach(() => {
    restoreAfterCompletion = () => {
      useAuthStore.getState().clear();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    };
    Object.defineProperty(URL, 'createObjectURL', {
      value: vi.fn(() => 'blob:skill-package'), configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
  });

  async function openPackageDetail() {
    const { container } = renderPage();
    await within(container).findByText('custom-skill');
    await userEvent.click(within(container).getByRole('button', { name: /Details/ }));
    const dialog = await pageDialog(container, 'Capability details');
    expect(dialog).toHaveTextContent('Capability details');
    await within(dialog).findByTestId('skill-package-tree');
    await waitFor(() => expect(packageTreeTitles(dialog).length).toBeGreaterThan(0));
    return dialog;
  }

  async function openPackageDetailWithListingFailure(failureMessage: string) {
    renderPage();
    await screen.findByText('custom-skill');
    await userEvent.click(screen.getByRole('button', { name: /Details/ }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toHaveTextContent(failureMessage));
    return dialog;
  }

  it('lists the package tree with implicit directories and a download button', async () => {
    server.use(...packageHandlers());

    const dialog = await openPackageDetail();

    expect(dialog).toHaveTextContent('Package contents');
    expect(dialog).toHaveTextContent('Download skill package');
    // Directories come first sorted by name, then root files; all nested nodes appearing proves the default expansion works
    expect(packageTreeTitles()).toEqual([
      'assets',
      'logo.png  2.0 KB',
      'bin',
      'tool  1.0 KB',
      'references',
      'guide.md  2.0 KB',
      'scripts',
      'run.sh  1.0 KB',
      'SKILL.md  2.0 KB',
    ]);
    expect(packagePreview()).toHaveTextContent('Select a file on the left to view its contents');
  });

  it('preserves the actual keyboard Tree and records its supported helper-label ceiling', async () => {
    server.use(...packageHandlers());
    const dialog = await openPackageDetail();
    const helper = within(screen.getByTestId('skill-package-tree')).getByRole('textbox', { name: 'for screen reader' });
    expect(helper).toBeEnabled();
    expect(helper).toHaveAttribute('tabindex', '0');
    await act(async () => { helper.focus(); });
    expect(helper).toHaveFocus();
    fireEvent.keyDown(helper, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 });
    fireEvent.keyDown(helper, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });
    expect(packagePreview()).toHaveTextContent('assets');
    await act(async () => { await i18n.changeLanguage('en-US'); });
    try {
      expect(screen.getByRole('dialog')).toBe(dialog);
      expect(within(screen.getByTestId('skill-package-tree')).getByRole('textbox', { name: 'for screen reader' })).toBe(helper);
      expect(helper).toBeEnabled();
      expect(packageTreeTitles()).toContain('SKILL.md  2.0 KB');
      fireEvent.keyDown(helper, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 });
    fireEvent.keyDown(helper, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });
      expect(packagePreview()).toHaveTextContent('logo.png');
    } finally { await act(async () => { await i18n.changeLanguage('zh-CN'); }); }
  });

  it('previews a markdown entry through the shared markdown renderer', async () => {
    server.use(...packageHandlers());
    await openPackageDetail();

    await clickPackageNode(/SKILL\.md/);

    await waitFor(() => expect(packagePreview().querySelector('h1')).not.toBeNull());
    expect(packagePreview().querySelector('h1') as HTMLElement).toHaveTextContent('Skill notes');
    expect(packagePreview()).toHaveTextContent('This is a Markdown file inside the package.');
    expect(packagePreview().querySelector('pre')).toBeNull();
  });

  it('previews a non-markdown text entry as wrapped plain text', async () => {
    server.use(...packageHandlers());
    await openPackageDetail();

    await clickPackageNode(/run\.sh/);

    await waitFor(() => expect(packagePreview().querySelector('pre')).not.toBeNull());
    const pre = packagePreview().querySelector('pre') as HTMLElement;
    expect(pre).toHaveTextContent('#!/bin/sh');
    expect(pre).toHaveTextContent('echo run');
    expect(pre.style.whiteSpace).toBe('pre-wrap');
    expect(packagePreview().querySelector('h1')).toBeNull();
  });

  it('shows metadata only for image and binary entries without fetching content', async () => {
    const onFileRequest = vi.fn();
    server.use(...packageHandlers({ onFileRequest }));
    await openPackageDetail();

    await clickPackageNode(/logo\.png/);
    await waitFor(() => expect(packagePreview()).toHaveTextContent('This file cannot be previewed online'));
    expect(packagePreview()).toHaveTextContent('Image');
    expect(packagePreview()).toHaveTextContent('2.0 KB');

    await clickPackageNode(/tool/);
    await waitFor(() => expect(packagePreview()).toHaveTextContent('Binary'));

    expect(onFileRequest).not.toHaveBeenCalled();
  });

  it('shows directory metadata without fetching content', async () => {
    const onFileRequest = vi.fn();
    server.use(...packageHandlers({ onFileRequest }));
    await openPackageDetail();

    await clickPackageNode(/^references$/);

    await waitFor(() => expect(packagePreview()).toHaveTextContent('Directory · 1 item'));
    expect(packagePreview()).toHaveTextContent('references');
    expect(onFileRequest).not.toHaveBeenCalled();
  });

  it('downloads the original package with the bearer token and stored file name', async () => {
    useAuthStore.getState().setTokens('access-token', 'refresh-token');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
      status: 200,
      headers: { 'Content-Type': 'application/zip' },
    })));
    const anchorClick = spyAnchorClick();
    server.use(...packageHandlers());
    await openPackageDetail();

    await userEvent.click(screen.getByRole('button', { name: /Download skill package/ }));

    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [input, init] = vi.mocked(fetch).mock.calls[0];
    expect(input).toBe('/api/skills/1/package/download');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer access-token');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(anchorClick.spy).toHaveBeenCalledTimes(1));
    const link = anchorClick.anchor();
    if (!link) {
      throw new Error('Download link was not captured');
    }
    expect(link.getAttribute('href')).toBe('blob:skill-package');
    expect(link.download).toBe('custom-skill.zip');
    // revoke is deferred to the next macrotask; wait for it to land before asserting, and avoid leaking the timer into later cases
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:skill-package'));
  });

  it('falls back to a generated file name when the package file name is missing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0x50, 0x4b]), { status: 200 })));
    const anchorClick = spyAnchorClick();
    server.use(...packageHandlers({ skill: { ...PACKAGE_SKILL, packageFileName: undefined } }));
    await openPackageDetail();

    await userEvent.click(screen.getByRole('button', { name: /Download skill package/ }));

    await waitFor(() => expect(anchorClick.spy).toHaveBeenCalledTimes(1));
    expect(anchorClick.anchor()?.download).toBe('skill-package-1');
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1));
  });

  it('surfaces the backend message when the download fails', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ success: false, code: '10404', message: 'This skill has no uploaded package' }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    )));
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    server.use(...packageHandlers());
    await openPackageDetail();

    await userEvent.click(screen.getByRole('button', { name: /Download skill package/ }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('This skill has no uploaded package'));
    expect(anchorClickSpy).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  });

  it('falls back to a status message when the download error body is not JSON', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gateway boom', { status: 502 })));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    server.use(...packageHandlers());
    await openPackageDetail();

    await userEvent.click(screen.getByRole('button', { name: /Download skill package/ }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Download failed (HTTP 502)'));
  });

  it('surfaces a listing failure as an alert and keeps the download button usable', async () => {
    server.use(...packageHandlers({
      filesBody: { success: false, code: '10404', message: 'Skill not found', traceId: null },
    }));

    const dialog = await openPackageDetailWithListingFailure('Skill not found');

    expect(dialog.querySelector('.ant-alert-error')).not.toBeNull();
    expect(screen.getByRole('button', { name: /Download skill package/ })).toBeEnabled();
    // On error do not also stack the empty state: it would be misread as "the package itself has no content". Wait for the listing request's spinner to stop before asserting.
    await waitFor(() => expect(dialog.querySelectorAll('.ant-spin-spinning')).toHaveLength(0));
    expect(screen.getByTestId('skill-package-tree')).not.toHaveTextContent('The skill package is empty');
    expect(packagePreview()).toHaveTextContent('Select a file on the left to view its contents');
  });

  it('shows an empty state only when the listing succeeds with no entries', async () => {
    server.use(...packageHandlers({
      filesBody: {
        success: true, code: '0', message: '', traceId: null,
        data: { files: [], format: 'zip' },
      },
    }));

    // Do not use openPackageDetail: it waits for "at least one tree node", which an empty listing never produces
    renderPage();
    await screen.findByText('custom-skill');
    await userEvent.click(screen.getByRole('button', { name: /Details/ }));
    await screen.findByRole('dialog');

    await waitFor(() => expect(screen.getByTestId('skill-package-tree')).toHaveTextContent('The skill package is empty'));
    expect(packagePreview()).toHaveTextContent('Select a file on the left to view its contents');
  });

  it('surfaces a single-file load failure without leaving the spinner running', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    const files = [...PACKAGE_FILES, {
      path: 'notes.txt', name: 'notes.txt', dir: false, size: 10, kind: 'TEXT',
    }];
    server.use(...packageHandlers({
      filesBody: {
        success: true, code: '0', message: '', traceId: null,
        data: { files, format: 'zip' },
      },
    }));
    await openPackageDetail();

    // notes.txt is not in FILE_CONTENTS, so the backend returns success=false
    await clickPackageNode(/notes\.txt/);

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('The package does not contain this file'));
    await waitFor(() => expect(packagePreview()).toHaveTextContent('Failed to load content'));
    expect(packagePreview().querySelector('.ant-spin')).toBeNull();
  });

  it('clears the package panel state when the detail modal is closed', async () => {
    server.use(...packageHandlers());
    await openPackageDetail();
    await clickPackageNode(/SKILL\.md/);
    await waitFor(() => expect(packagePreview().querySelector('h1')).not.toBeNull());

    // The modal's X and its footer button share the accessible name "Close"; click the footer button (ant-btn).
    await userEvent.click(screen.getAllByRole('button', { name: 'Close' }).find(button => button.classList.contains('ant-btn'))!);

    // destroyOnClose defaults to false: after closing, the modal content stays in the DOM as-is, so asserting node unmount would always fail.
    // Once the container is set to display:none the dialog is no longer accessible; use that to decide open has been reset.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Reopen: the preview must return to the placeholder copy, not keep the previous file body
    await userEvent.click(screen.getByRole('button', { name: /Details/ }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(packageTreeTitles().length).toBeGreaterThan(0));
    await waitFor(() => expect(packagePreview()).toHaveTextContent('Select a file on the left to view its contents'));
    expect(packagePreview().querySelector('h1')).toBeNull();
  });

  it('clears the preview and skips the request when the selected entry is deselected', async () => {
    const requested: Array<string | null> = [];
    server.use(...packageHandlers({ onFileRequest: (path) => { requested.push(path); } }));
    await openPackageDetail();
    await clickPackageNode(/SKILL\.md/);
    await waitFor(() => expect(packagePreview().querySelector('h1')).not.toBeNull());
    expect(requested).toEqual(['SKILL.md']);

    // In a single-select Tree, clicking the selected node again deselects it; onSelect receives empty keys
    await clickPackageNode(/SKILL\.md/);

    await waitFor(() => expect(packagePreview()).toHaveTextContent('Select a file on the left to view its contents'));
    expect(packagePreview().querySelector('h1')).toBeNull();
    // Deselecting must not send another single-file request: it would refill the panel that was just cleared
    expect(requested).toEqual(['SKILL.md']);
  });

  it('keeps the newer selection when an older single-file response arrives late', async () => {
    let completed = 0;
    let dialog: HTMLElement | undefined;
    const staleGate = fixtureGate<void>(undefined, async () => {
      if (dialog?.isConnected) {
        const preview = packagePreview(dialog);
        await waitFor(() => expect(preview.querySelector('.ant-spin')).toBeNull());
      }
    });
    server.use(
      http.get('/api/skills', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null, data: { list: [PACKAGE_SKILL], total: 1, pageNum: 1, pageSize: 20 },
      })),
      http.get('/api/skills/1/package/files', () => HttpResponse.json({
        success: true, code: '0', message: '', traceId: null,
        data: { files: PACKAGE_FILES, format: 'zip' },
      })),
      http.get('/api/skills/1/package/file', ({ request }) => staleGate.track((async () => {
        const path = new URL(request.url).searchParams.get('path');
        // SKILL.md is sent first but returns later: simulates a slow response landing after the new selection
        if (path === 'SKILL.md') {
          await staleGate.promise;
        }
        completed += 1;
        const content = FILE_CONTENTS[path ?? ''];
        return HttpResponse.json(content
          ? { success: true, code: '0', message: '', traceId: null, data: content }
          : { success: false, code: '10404', message: 'The package does not contain this file', traceId: null });
      })())),
    );
    try {
      dialog = await openPackageDetail();
      const preview = packagePreview(dialog);
      await clickPackageNode(/SKILL\.md/, dialog);
      await clickPackageNode(/guide\.md/, dialog);
      await waitFor(() => expect(preview).toHaveTextContent('Reference document'));

      staleGate.release();
      await waitFor(() => expect(completed).toBe(2));
      // Give the old response a chance to land: with the sequence guard in effect the preview must not be rewritten
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      expect(preview).toHaveTextContent('Reference document');
      expect(preview).not.toHaveTextContent('This is a Markdown file inside the package.');
    } finally {
      staleGate.release();
    }
    await staleGate.complete();
  });
});

// ---------------------------------------------------------------------------
// Project-level multi-level categories: grouped display, manage modal, tagging and batch tagging
// ---------------------------------------------------------------------------

function ok(data: unknown) {
  return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data });
}

function fail(message: string) {
  return HttpResponse.json({ success: false, code: '10404', message, traceId: null });
}

const CATEGORIES: Category[] = [
  { id: 1, parentId: null, name: 'Coding', description: null, path: 'Coding', version: 0, gmtCreate: '2026-09-16T10:00:00Z' },
  { id: 2, parentId: 1, name: 'Frontend', description: 'Web development', path: 'Coding → Frontend', version: 0, gmtCreate: '2026-09-16T10:00:00Z' },
  { id: 3, parentId: null, name: 'Office', description: null, path: 'Office', version: 0, gmtCreate: '2026-09-16T10:00:00Z' },
];

const CATEGORIZED_SKILL: Skill = {
  id: 101, name: 'Vue guide', type: 'SKILL', installSpec: 'built-in', description: 'Frontend component tips',
  categoryId: 2, categoryPath: 'Coding → Frontend', version: 1, gmtCreate: '2026-07-01',
};

const UNCATEGORIZED_SKILL: Skill = {
  id: 102, name: 'Data scraping', type: 'MCP', installSpec: 'npx fetch-mcp', description: '',
  categoryId: null, categoryPath: null, version: 1, gmtCreate: '2026-07-01',
};

// The category API's default fallback is an empty list; provide an in-memory store with data here, where writes mutate the store directly,
// so the refetch after create/delete/edit reads the latest tree from the same store.
function categoryFixtureStore(options: { onSkillList?: (size: string | null, type: string | null) => void } = {}) {
  const categories = CATEGORIES.map((category) => ({ ...category }));
  const skills = [CATEGORIZED_SKILL, UNCATEGORIZED_SKILL].map((skill) => ({ ...skill }));
  const handlers = [
    http.get('/api/categories', () => ok(categories)),
    http.get('/api/skills', ({ request }) => {
      const params = new URL(request.url).searchParams;
      options.onSkillList?.(params.get('size'), params.get('type'));
      const type = params.get('type');
      const filtered = type ? skills.filter((skill) => skill.type === type) : skills;
      return ok({ list: filtered, total: filtered.length, pageNum: 1, pageSize: 20 });
    }),
  ];
  return { categories, skills, handlers };
}

function renderCategoryPage(accessLevel: 'READ_ONLY' | 'READ_WRITE' | 'ADMIN' = 'ADMIN') {
  useAuthStore.setState({
    accessLevel,
    user: { id: 7, username: 'alice', nickname: 'Alice', email: 'alice@example.com' },
    currentWorkspace: { id: 10002, name: 'Verification project', description: '' },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(queryClient);
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SkillListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function rowCheckboxes(scope: ParentNode = document): HTMLElement[] {
  // A scroll.x table renders a hidden .ant-table-measure-row (a header-width measurement clone with a select-all option and pointer-events: none);
  // only the checkboxes on data rows are truly interactive
  return Array.from(scope.querySelectorAll<HTMLElement>(
    '.ant-table-tbody tr:not(.ant-table-measure-row) .ant-checkbox-input',
  ));
}

// antd Segmented's native radio is hidden with pointer-events: none; clicking its visible label triggers the switch.
async function clickViewOption(label: 'Grouped' | 'List') {
  await userEvent.click(screen.getByText(label, { selector: '.ant-segmented-item-label' }));
}

async function clickManageTreeNode(label: string) {
  const dialog = screen.getByRole('dialog');
  const target = Array.from(dialog.querySelectorAll<HTMLElement>('.ant-tree-title'))
    .find((node) => node.textContent === label);
  if (!target) {
    throw new Error(`Node not found in the category tree: ${label}`);
  }
  await userEvent.click(target);
}

async function pickSelectOption(selector: HTMLElement, optionText: string) {
  await userEvent.click(selector);
  const option = await screen.findByText(optionText, { selector: '.ant-select-item-option-content' });
  await userEvent.click(option);
}

describe('SkillListPage categories', () => {
  afterEach(cleanupSkillPage);

  beforeEach(() => {
    restoreAfterCompletion = () => {
      useAuthStore.getState().clear();
      window.localStorage.clear();
      vi.restoreAllMocks();
    };
  });

  it('renders category text without a dropdown until clicked', async () => {
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');

    expect(screen.getByTitle('Coding → Frontend')).toBeInTheDocument();
    expect(screen.getByText('Vue guide').closest('tr')?.querySelector('button[aria-label]')).toHaveTextContent('Coding → Frontend');
    // Untagged capabilities show the empty-value placeholder
    expect(screen.getByText('Data scraping').closest('td')).not.toHaveTextContent('Coding → Frontend');
    expect(screen.getByText('Data scraping').closest('tr')?.querySelector('button[aria-label]')).toHaveTextContent('—');
  });

  it('shows the category row in the detail modal', async () => {
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(within(screen.getByText('Vue guide').closest('tr') as HTMLElement)
      .getByRole('button', { name: /Details/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Coding → Frontend');

    // The modal's X and its footer button share the accessible name "Close"; click the footer button (ant-btn).
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Close' }).find(button => button.classList.contains('ant-btn'))!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(within(screen.getByText('Data scraping').closest('tr') as HTMLElement)
      .getByRole('button', { name: /Details/ }));
    const reopened = await screen.findByRole('dialog');
    expect(reopened).toHaveTextContent('Uncategorized');
  });

  it('groups skills by category when the display switch is on', async () => {
    const requestedSizes: Array<string | null> = [];
    server.use(...categoryFixtureStore({ onSkillList: (size) => requestedSizes.push(size) }).handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');
    expect(screen.getByText('2 capabilities')).toBeInTheDocument();

    await clickViewOption('Grouped');

    await screen.findByText(/Grouped by category; the type filter still applies/);
    // The hidden DOM of the two forceRender modals pollutes global text queries; assert against the page container / collapse headers here.
    // Top-level group order: Coding (with descendant groups) → Uncategorized last; categories without capabilities are pruned entirely
    const card = screen.getByRole('button', { name: /Add capability/ }).closest('.aw-skill-page') as HTMLElement;
    const headers = Array.from(card.querySelectorAll<HTMLElement>('.aw-skill-group-header'));
    expect(headers).toHaveLength(3);
    expect(headers[0]).toHaveTextContent('Coding');
    expect(headers[0]).toHaveTextContent('1 item');
    expect(headers[1]).toHaveTextContent('Frontend');
    expect(headers[1]).toHaveTextContent('1 item');
    expect(headers[2]).toHaveTextContent('Uncategorized');
    expect(within(card).queryByText('Office')).not.toBeInTheDocument();
    expect(within(card).getByText('Data scraping')).toBeInTheDocument();
    expect(screen.getByText(/2 capabilities/)).toBeInTheDocument();
    // The grouped view no longer renders the flat pagination
    expect(within(card).queryByText('2 capabilities')).not.toBeInTheDocument();
    // The grouped view pages through everything with size=100 instead of taking only the current page
    expect(requestedSizes).toContain('100');
  });

  it('keeps the type filter active in the grouped view', async () => {
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await clickViewOption('Grouped');
    await screen.findByText(/Grouped by category; the type filter still applies/);

    await userEvent.click(screen.getByText('Skill', { selector: '.ant-segmented-item-label' }));

    await waitFor(() => expect(screen.queryByText('Data scraping')).not.toBeInTheDocument());
    expect(screen.getByText('Vue guide')).toBeInTheDocument();
    expect(screen.getByText(/1 capabilities/)).toBeInTheDocument();
  });

  it('restores the grouping preference per user and workspace', async () => {
    server.use(...categoryFixtureStore().handlers);
    window.localStorage.setItem('autowonder.skills.groupByCategory.10002.7', 'on');

    const { unmount } = renderCategoryPage();
    // Preference preset to on: grouped on mount instead of the default flat view
    await screen.findByText(/Grouped by category; the type filter still applies/);

    // After switching accounts, fall back to that user's own preference (off by default)
    useAuthStore.setState({ user: { id: 8, username: 'bob', nickname: 'Bob', email: 'bob@example.com' } });
    await screen.findByText('2 capabilities');
    expect(screen.queryByText(/Grouped by category; the type filter still applies/)).not.toBeInTheDocument();

    // Switching back to the original account restores grouping
    useAuthStore.setState({ user: { id: 7, username: 'alice', nickname: 'Alice', email: 'alice@example.com' } });
    await screen.findByText(/Grouped by category; the type filter still applies/);

    // Turning it off writes back off; a remount stays flat
    await clickViewOption('List');
    await waitFor(() => expect(window.localStorage.getItem('autowonder.skills.groupByCategory.10002.7')).toBe('off'));
    await screen.findByText('2 capabilities');
    unmount();

    renderCategoryPage();
    await screen.findByText('2 capabilities');
    expect(screen.queryByText(/Grouped by category; the type filter still applies/)).not.toBeInTheDocument();
  });

  it('clears row selection when toggling the grouping switch', async () => {
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(rowCheckboxes()[0]);
    expect(await screen.findByText('1 selected')).toBeInTheDocument();

    await clickViewOption('Grouped');
    await screen.findByText(/Grouped by category; the type filter still applies/);
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();

    await clickViewOption('List');
    await screen.findByText('2 capabilities');
    // After switching back to flat, the selection has been cleared, not restored
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
    expect((rowCheckboxes()[0] as HTMLInputElement).checked).toBe(false);
  });

  it.each(['READ_ONLY', 'READ_WRITE'] as const)('denies opening category management for %s members', async (accessLevel) => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage(accessLevel);
    await screen.findByText('Vue guide');

    await userEvent.click(screen.getByRole('button', { name: /Manage categories/ }));
    expect(errorSpy).toHaveBeenCalledWith(`Current access: ${accessLevel === 'READ_ONLY' ? 'Read-only access' : 'Read and write access'}. Manage categories requires Administrator access.`);
    expect(screen.queryByRole('dialog')).toBeNull();
    errorSpy.mockRestore();
  });

  it('denies batch tagging for read-only members', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage('READ_ONLY');
    await screen.findByText('Vue guide');
    await userEvent.click(rowCheckboxes()[0]);

    await userEvent.click(screen.getByRole('button', { name: /Set categories/ }));
    expect(errorSpy).toHaveBeenCalledWith('Current access: Read-only access. Set categories for selected capabilities requires Read and write access.');
    expect(screen.queryByRole('dialog')).toBeNull();
    errorSpy.mockRestore();
  });

  it('creates a category from the manage modal and refreshes the tree', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const createBodies: Array<Record<string, unknown>> = [];
    const store = categoryFixtureStore();
    server.use(
      ...store.handlers,
      http.post('/api/categories', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        createBodies.push(body);
        const created: Category = {
          id: 9,
          parentId: (body.parentId as number | null) ?? null,
          name: body.name as string,
          description: (body.description as string | null) ?? null,
          path: `Coding → Frontend → ${body.name as string}`,
          version: 0,
          gmtCreate: '2026-09-16T10:00:00Z',
        };
        store.categories.push(created);
        return ok(created);
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Manage categories/ }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Manage categories');
    expect(dialog).toHaveTextContent('Category directory');
    expect(dialog).toHaveTextContent('Uncategorized is a system view, rather than a category node.');

    // With no node selected, creating defaults to a top-level category.
    expect(dialog.querySelector('.ant-select-selection-item')?.textContent).toBe('None (top-level category)');
    await clickManageTreeNode('Frontend');
    await userEvent.click(within(dialog).getByRole('button', { name: /Add category/ }));
    // Creating clears the name, uses the selected node as the parent, and submits a POST instead of modifying the original node.
    expect(within(dialog).getByPlaceholderText('e.g. Vue')).toHaveValue('');
    expect(dialog.querySelector('.ant-select-selection-item')?.textContent).toBe('Coding → Frontend');
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. Vue'), 'React');
    await userEvent.click(within(dialog).getByRole('button', { name: /Save category/ }));

    await waitFor(() => expect(createBodies).toEqual([{ name: 'React', parentId: 2, description: null }]));
    expect(successSpy).toHaveBeenCalledWith('Category created');
    // After saving, the directory refreshes and expands by default: the new node appears under the tree
    await waitFor(() => expect(within(dialog).getAllByText('React').length).toBeGreaterThan(0));
    successSpy.mockRestore();
  });

  it('requires a name before saving a category', async () => {
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Manage categories/ }));

    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Save category/ }));

    expect(await within(dialog).findByText('Enter a category name')).toBeInTheDocument();
  });

  it('edits a category from the tree with a prefilled form', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const updateBodies: Array<{ id: number; body: Record<string, unknown> }> = [];
    const store = categoryFixtureStore();
    server.use(
      ...store.handlers,
      http.put('/api/categories/:id', async ({ params, request }) => {
        const body = await request.json() as Record<string, unknown>;
        updateBodies.push({ id: Number(params.id), body });
        return ok({ ...store.categories.find((category) => category.id === 2)!, name: body.name as string });
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Manage categories/ }));
    const dialog = await screen.findByRole('dialog');

    await clickManageTreeNode('Frontend');
    const nameInput = within(dialog).getByPlaceholderText('e.g. Vue') as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe('Frontend'));
    // The form is prefilled with the category's current values: the parent category shows Coding
    expect(dialog.querySelector('.ant-select-selection-item')?.textContent).toBe('Coding');

    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Frontend engineering');
    await userEvent.click(within(dialog).getByRole('button', { name: /Save category/ }));

    await waitFor(() => expect(updateBodies).toEqual([{
      id: 2,
      body: { name: 'Frontend engineering', parentId: 1, description: 'Web development' },
    }]));
    expect(successSpy).toHaveBeenCalledWith('Category saved');
    successSpy.mockRestore();
  });

  it('excludes the editing category and its descendants from parent options', async () => {
    server.use(...categoryFixtureStore().handlers);

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Manage categories/ }));
    const dialog = await screen.findByRole('dialog');

    await clickManageTreeNode('Coding');
    await waitFor(() => expect((within(dialog).getByPlaceholderText('e.g. Vue') as HTMLInputElement).value).toBe('Coding'));

    await userEvent.click(dialog.querySelector('.ant-select-selector') as HTMLElement);
    const optionTexts = await vi.waitFor(() => {
      const texts = Array.from(document.querySelectorAll<HTMLElement>('.ant-select-tree-title'))
        .map((element) => element.textContent ?? '');
      expect(texts.length).toBeGreaterThan(0);
      return texts;
    });
    expect(optionTexts).toContain('None (top-level category)');
    expect(optionTexts).toContain('Office');
    // Itself and its descendants cannot be the parent, preventing a move under its own subtree that would form a cycle
    expect(optionTexts).not.toContain('Coding');
    expect(optionTexts).not.toContain('Frontend');
  });

  it('shows delete only on the selected tree row and confirms before deleting', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const deletedIds: number[] = [];
    const store = categoryFixtureStore();
    server.use(
      ...store.handlers,
      http.delete('/api/categories/:id', ({ params }) => {
        const id = Number(params.id);
        deletedIds.push(id);
        const index = store.categories.findIndex((category) => category.id === id);
        if (index >= 0) store.categories.splice(index, 1);
        return ok(null);
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Manage categories/ }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).queryByRole('button', { name: /Delete category/ })).not.toBeInTheDocument();
    // The delete entry appears only on the selected row and follows the selected node
    await clickManageTreeNode('Coding');
    expect(within(dialog).getByRole('button', { name: 'Delete category “Coding”' }).closest('.ant-tree-treenode')).toHaveTextContent('Coding');
    await clickManageTreeNode('Office');
    expect(within(dialog).queryByRole('button', { name: 'Delete category “Coding”' })).not.toBeInTheDocument();
    const deleteButton = within(dialog).getByRole('button', { name: 'Delete category “Office”' });
    expect(deleteButton.closest('.ant-tree-treenode')).toHaveTextContent('Office');
    await userEvent.click(deleteButton);
    // The Popconfirm overlay hangs under a body portal, not inside the modal DOM
    expect(screen.getByText('Delete category “Office”?')).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('tooltip')).getByRole('button', { name: /^Delete$/ }));

    await waitFor(() => expect(deletedIds).toEqual([3]));
    expect(successSpy).toHaveBeenCalledWith('Category deleted');
    await waitFor(() => expect(within(dialog).queryByText('Office')).not.toBeInTheDocument());
    successSpy.mockRestore();
  });

  it('changes and clears category directly in the list without editing the skill', async () => {
    const store = categoryFixtureStore();
    const calls: unknown[] = [];
    server.use(...store.handlers, http.put('/api/skills/:id/category', async ({ request }) => {
      const body = await request.json() as { categoryId: number | null };
      calls.push(body);
      store.skills[0].categoryId = body.categoryId;
      store.skills[0].categoryPath = body.categoryId == null ? null : 'Office';
      return ok(null);
    }));
    renderCategoryPage('READ_WRITE');
    await screen.findByText('Vue guide');
    const row = screen.getByText('Vue guide').closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Change category for Vue guide' }));
    const parentTitle = await screen.findByText('Coding', { selector: '.ant-select-tree-title' });
    const parentNode = parentTitle.closest('.ant-select-tree-treenode')!;
    expect(parentNode).toHaveClass('ant-select-tree-treenode-switcher-open');
    expect(screen.getByText('Frontend', { selector: '.ant-select-tree-title' })).toBeInTheDocument();
    await userEvent.click(parentNode.querySelector('.ant-select-tree-switcher')!);
    await waitFor(() => expect(parentNode).toHaveClass('ant-select-tree-treenode-switcher-close'));
    expect(calls).toEqual([]);
    await userEvent.click(parentNode.querySelector('.ant-select-tree-switcher')!);
    await waitFor(() => expect(parentNode).toHaveClass('ant-select-tree-treenode-switcher-open'));
    await userEvent.click(await screen.findByText('Office', { selector: '.ant-select-tree-title' }));
    await waitFor(() => expect(calls).toEqual([{ categoryId: 3 }]));
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Change category for Vue guide' })).toHaveTextContent('Office'));
    await userEvent.click(within(row).getByRole('button', { name: 'Change category for Vue guide' }));
    expect(screen.queryByText('Uncategorized', { selector: '.ant-select-tree-title' })).not.toBeInTheDocument();
    await userEvent.click(row.querySelector('.ant-select-clear')!);
    await waitFor(() => expect(calls).toEqual([{ categoryId: 3 }, { categoryId: null }]));
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Change category for Vue guide' })).toHaveTextContent('—'));
    await userEvent.click(within(row).getByRole('button', { name: 'Change category for Vue guide' }));
    expect(within(row).getByText('Select a category')).toBeInTheDocument();
    expect(screen.queryByText('Uncategorized', { selector: '.ant-select-tree-title' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('preserves the original category when inline saving fails', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    server.use(...categoryFixtureStore().handlers, http.put('/api/skills/:id/category', () => fail('Category not found')));
    renderCategoryPage();
    await screen.findByText('Vue guide');
    const row = screen.getByText('Vue guide').closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Change category for Vue guide' }));
    await userEvent.click(await screen.findByText('Office', { selector: '.ant-select-tree-title' }));
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Category not found'));
    expect(within(row).getByRole('button', { name: 'Change category for Vue guide' })).toHaveTextContent('Coding → Frontend');
    errorSpy.mockRestore();
  });

  it('tags a new skill through the dedicated endpoint after creation', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const createBodies: Array<Record<string, unknown>> = [];
    const tagCalls: Array<{ id: number; body: Record<string, unknown> }> = [];
    server.use(
      ...categoryFixtureStore().handlers,
      http.post('/api/skills', async ({ request }) => {
        createBodies.push(await request.json() as Record<string, unknown>);
        return ok({ id: 201, name: 'New skill', type: 'SKILL', installSpec: 'built-in', description: '', version: 1, gmtCreate: '2026-09-16T10:00:00Z' });
      }),
      http.put('/api/skills/:id/category', async ({ params, request }) => {
        tagCalls.push({ id: Number(params.id), body: await request.json() as Record<string, unknown> });
        return ok(null);
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.type(within(dialog).getByPlaceholderText('e.g. code-review-mcp'), 'New skill');
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. npx @anthropic/mcp-server-github'), 'npm i new-skill');
    // The category tag selects an existing category (the second dropdown in the form; the first is the type)
    const selectors = dialog.querySelectorAll('.ant-select-selector');
    await pickSelectOption(selectors[selectors.length - 1] as HTMLElement, 'Coding → Frontend');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(tagCalls).toEqual([{ id: 201, body: { categoryId: 2 } }]));
    expect(createBodies).toHaveLength(1);
    expect(successSpy).toHaveBeenCalledWith('Created');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    successSpy.mockRestore();
  });

  it('skips the tagging call when a new skill stays uncategorized', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const tagCalls: Array<{ id: number; body: Record<string, unknown> }> = [];
    server.use(
      ...categoryFixtureStore().handlers,
      http.post('/api/skills', () => ok({ id: 201, name: 'New skill', type: 'SKILL', installSpec: 'built-in', description: '', version: 1, gmtCreate: '2026-09-16T10:00:00Z' })),
      http.put('/api/skills/:id/category', async ({ params, request }) => {
        tagCalls.push({ id: Number(params.id), body: await request.json() as Record<string, unknown> });
        return ok(null);
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const dialog = await screen.findByRole('dialog');

    // The category stays at the default "Uncategorized": creating needs no extra uncategorize request
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. code-review-mcp'), 'New skill');
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. npx @anthropic/mcp-server-github'), 'npm i new-skill');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Created'));
    expect(tagCalls).toHaveLength(0);
    successSpy.mockRestore();
  });

  it('retags an existing skill from the edit form without touching the update payload', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const updateBodies: Array<{ id: number; body: Record<string, unknown> }> = [];
    const tagCalls: Array<{ id: number; body: Record<string, unknown> }> = [];
    server.use(
      ...categoryFixtureStore().handlers,
      http.put('/api/skills/:id', async ({ params, request }) => {
        const body = await request.json() as Record<string, unknown>;
        updateBodies.push({ id: Number(params.id), body });
        return ok({ ...CATEGORIZED_SKILL, name: body.name as string });
      }),
      http.put('/api/skills/:id/category', async ({ params, request }) => {
        tagCalls.push({ id: Number(params.id), body: await request.json() as Record<string, unknown> });
        return ok(null);
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(within(screen.getByText('Vue guide').closest('tr') as HTMLElement)
      .getByRole('button', { name: /Edit/ }));
    const dialog = await screen.findByRole('dialog');

    // The edit form is prefilled with the current category (the second dropdown in the skill form is the category tag)
    await waitFor(() => {
      const selections = dialog.querySelectorAll('.ant-select-selection-item');
      expect(selections[selections.length - 1]?.textContent).toBe('Coding → Frontend');
    });

    const nameInput = within(dialog).getByPlaceholderText('e.g. code-review-mcp') as HTMLInputElement;
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Vue guide v2');
    const selectors = dialog.querySelectorAll('.ant-select-selector');
    await pickSelectOption(selectors[selectors.length - 1] as HTMLElement, 'Office');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    // Capability content goes through the update API without a category field; the category only goes through the dedicated tagging API
    await waitFor(() => expect(updateBodies).toHaveLength(1));
    expect(updateBodies[0].id).toBe(101);
    expect(updateBodies[0].body).not.toHaveProperty('categoryId');
    await waitFor(() => expect(tagCalls).toEqual([{ id: 101, body: { categoryId: 3 } }]));
    expect(successSpy).toHaveBeenCalledWith('Saved');
    successSpy.mockRestore();
  });

  it('keeps the saved skill but warns when the tagging call fails', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    server.use(
      ...categoryFixtureStore().handlers,
      http.post('/api/skills', () => ok({ id: 201, name: 'New skill', type: 'SKILL', installSpec: 'built-in', description: '', version: 1, gmtCreate: '2026-09-16T10:00:00Z' })),
      http.put('/api/skills/:id/category', () => fail('Category not found')),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const dialog = await screen.findByRole('dialog');

    await userEvent.type(within(dialog).getByPlaceholderText('e.g. code-review-mcp'), 'New skill');
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. npx @anthropic/mcp-server-github'), 'npm i new-skill');
    const selectors = dialog.querySelectorAll('.ant-select-selector');
    await pickSelectOption(selectors[selectors.length - 1] as HTMLElement, 'Coding → Frontend');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Capability saved, but its category could not be set: Category not found'));
    // A tagging failure does not roll back the capability save
    expect(successSpy).toHaveBeenCalledWith('Created');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    errorSpy.mockRestore();
    successSpy.mockRestore();
  });

  it('applies batch tagging to the selected rows', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const batchBodies: Array<Record<string, unknown>> = [];
    server.use(
      ...categoryFixtureStore().handlers,
      http.post('/api/skills/category/batch', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        batchBodies.push(body);
        return ok((body.skillIds as number[]).map((skillId) => ({ skillId, success: true })));
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(rowCheckboxes()[0]);
    await userEvent.click(rowCheckboxes()[1]);
    expect(await screen.findByText('2 selected')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Set categories/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Set the category for 2 selected capabilities');
    await pickSelectOption(dialog.querySelector('.ant-select-selector') as HTMLElement, 'Coding → Frontend');
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => expect(batchBodies).toEqual([{ skillIds: [101, 102], categoryId: 2 }]));
    expect(successSpy).toHaveBeenCalledWith('Category set for 2 capabilities');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Clear the selection after applying
    expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
    expect((rowCheckboxes()[0] as HTMLInputElement).checked).toBe(false);
    successSpy.mockRestore();
  });

  it('reports partial failures from batch tagging', async () => {
    const warningSpy = vi.spyOn(message, 'warning').mockImplementation(() => undefined as never);
    const batchBodies: Array<Record<string, unknown>> = [];
    const results: BatchSkillCategoryResult[] = [
      { skillId: 101, success: true },
      { skillId: 102, success: false, message: 'Capability not found' },
    ];
    server.use(
      ...categoryFixtureStore().handlers,
      http.post('/api/skills/category/batch', async ({ request }) => {
        batchBodies.push(await request.json() as Record<string, unknown>);
        return ok(results);
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await userEvent.click(rowCheckboxes()[0]);
    await userEvent.click(rowCheckboxes()[1]);
    await userEvent.click(screen.getByRole('button', { name: /Set categories/ }));
    const dialog = await screen.findByRole('dialog');

    // The target category stays "Uncategorized": batch uncategorization must submit null explicitly
    await userEvent.click(within(dialog).getByRole('button', { name: /Apply/ }));

    await waitFor(() => expect(batchBodies).toEqual([{ skillIds: [101, 102], categoryId: null }]));
    await waitFor(() => expect(warningSpy).toHaveBeenCalledWith('Succeeded: 1; failed: 1. #102 Capability not found'));
    warningSpy.mockRestore();
  });
});

describe('SkillListPage package upload', () => {
  afterEach(cleanupSkillPage);

  beforeEach(() => { restoreAfterCompletion = () => { vi.restoreAllMocks(); }; });

  it('shows Hook setup guidance and documentation links without replacing entered fields on a language switch', async () => {
    server.use(...packageHandlers());
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('How do I configure a Runtime Hook?')).not.toBeInTheDocument();
    await pickSelectOption(dialog.querySelector('.ant-select-selector') as HTMLElement, 'Runtime Hook');
    expect(within(dialog).getByText('How do I configure a Runtime Hook?')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'View both templates and setup steps' })).toHaveAttribute('href', '/help?chapter=runtime-hooks');
    const officialDocs = within(dialog).getByRole('link', { name: 'Qoder CLI Hooks documentation' });
    expect(officialDocs).toHaveAttribute('href', 'https://docs.qoder.com/cli/hooks');
    expect(officialDocs).toHaveAttribute('target', '_blank');
    expect(officialDocs).toHaveAttribute('rel', 'noopener noreferrer');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'my-runtime-hook');
    try {
      await act(() => i18n.changeLanguage('en-US'));
      expect(within(dialog).getByText('How do I configure a Runtime Hook?')).toBeInTheDocument();
      expect(within(dialog).getByLabelText('Name')).toHaveValue('my-runtime-hook');
    } finally {
      await act(() => i18n.changeLanguage('zh-CN'));
    }
  });

  it.each([
    ['ZIP', false], ['folder', false], ['ZIP', true], ['folder', true],
  ] as const)('supports %s for package upload (editing=%s)', async (source, editing) => {
    const api = await import('./api');
    server.use(...packageHandlers());
    const inspect = vi.spyOn(api, 'inspectSkillPackage').mockResolvedValue({
      name: 'uploaded-skill', description: 'Uploaded description', fileName: 'uploaded-skill.zip', packageSize: 100,
    });
    const create = vi.spyOn(api, 'createSkillFromPackage').mockResolvedValue(PACKAGE_SKILL);
    const update = vi.spyOn(api, 'updateSkillPackage').mockResolvedValue(PACKAGE_SKILL);
    renderPage();
    await screen.findByText(PACKAGE_SKILL.name);
    await userEvent.click(screen.getByRole('button', { name: editing ? /Edit/ : /Add capability/ }));
    const dialog = await screen.findByRole('dialog');
    if (!editing) await userEvent.click(within(dialog).getByText('Upload a folder / ZIP'));
    const file = new File([source === 'ZIP' ? 'archive bytes' : '---\nname: uploaded-skill\ndescription: Uploaded description\n---\n'],
      source === 'ZIP' ? 'uploaded-skill.zip' : 'SKILL.md', { type: source === 'ZIP' ? 'application/zip' : 'text/plain' });
    if (source === 'folder') Object.defineProperty(file, 'webkitRelativePath', { value: 'uploaded-skill/SKILL.md' });
    await userEvent.upload(within(dialog).getByLabelText(`Select a capability${source === 'ZIP' ? ' ZIP' : ' folder'}`), file);
    await waitFor(() => expect(within(dialog).getByLabelText('Name')).toHaveValue('uploaded-skill'));
    expect(inspect).toHaveBeenCalledOnce();
    expect(inspect.mock.calls[0][0].name).toBe('uploaded-skill.zip');
    expect(inspect.mock.calls[0][0].size).toBeGreaterThan(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(editing ? update : create).toHaveBeenCalledOnce());
    const metadata = { type: 'SKILL', name: 'uploaded-skill', description: 'Uploaded description', providers: undefined };
    if (editing) expect(update).toHaveBeenCalledWith(PACKAGE_SKILL.id, inspect.mock.calls[0][0], metadata);
    else expect(create).toHaveBeenCalledWith(inspect.mock.calls[0][0], metadata);
  });

  it('clears the previous ZIP when replacement inspection fails', async () => {
    const api = await import('./api');
    server.use(...packageHandlers());
    vi.spyOn(api, 'inspectSkillPackage')
      .mockResolvedValueOnce({ name: 'valid', description: 'Valid', fileName: 'valid.zip', packageSize: 1 })
      .mockRejectedValueOnce(new Error('Invalid archive'));
    const update = vi.spyOn(api, 'updateSkillPackage').mockResolvedValue(PACKAGE_SKILL);
    const error = vi.spyOn(message, 'error').mockImplementation(() => (() => undefined) as ReturnType<typeof message.error>);
    renderPage();
    await screen.findByText(PACKAGE_SKILL.name);
    await userEvent.click(screen.getByRole('button', { name: /Edit/ }));
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText('Select a capability ZIP');
    await userEvent.upload(input, new File(['valid'], 'valid.zip', { type: 'application/zip' }));
    await waitFor(() => expect(within(dialog).getByLabelText('Name')).toHaveValue('valid'));
    await userEvent.upload(input, new File(['bad'], 'bad.zip', { type: 'application/zip' }));
    await waitFor(() => expect(error).toHaveBeenCalledWith('Invalid archive'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    expect(update).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('Select a folder or ZIP and wait for inspection to finish');
  });
});


describe('SkillListPage live locale', () => {
  afterEach(cleanupSkillPage);

  beforeEach(async () => {
    restoreAfterCompletion = async () => {
      vi.restoreAllMocks();
      useAuthStore.getState().clear();
      window.localStorage.clear();
      await i18n.changeLanguage('zh-CN');
    };
    await i18n.changeLanguage('zh-CN');
  });

  function routed() {
    useAuthStore.setState({ accessLevel: 'ADMIN' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    clients.push(client);
    const router = createMemoryRouter([{ path: '/skills', element: <SkillListPage /> }], { initialEntries: ['/skills'] });
    return render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  }
  async function language(locale: 'en-US' | 'zh-CN') { await act(async () => { await i18n.changeLanguage(locale); }); }

  it('updates routed labels and existing category errors without clearing authored drafts or selection', async () => {
    let listCalls = 0;
    server.use(...categoryFixtureStore({ onSkillList: () => { listCalls += 1; } }).handlers);
    routed();
    await screen.findByText('Vue guide');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select capability Vue guide' }));
    expect(screen.getByRole('checkbox', { name: 'Select all capabilities on this page' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Manage categories' }));
    const dialog = screen.getByRole('dialog');
    const name = within(dialog).getByLabelText('Category name');
    const description = within(dialog).getByPlaceholderText('Describe the scope and exclusions for this category');
    await userEvent.type(description, '<b>Uncategorized</b>');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save category' }));
    await within(dialog).findByText('Enter a category name');
    await language('en-US');
    expect(await within(dialog).findByText('Enter a category name')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Category name')).toBe(name);
    expect(description).toHaveValue('<b>Uncategorized</b>');
    expect(dialog).toHaveTextContent('None (top-level category)');
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select capability Vue guide' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Select all capabilities on this page' })).toBeInTheDocument();
    expect(listCalls).toBe(1);
    await language('zh-CN');
    expect(await within(dialog).findByText('Enter a category name')).toBeInTheDocument();
    expect(description).toHaveValue('<b>Uncategorized</b>');
  });

  it.each([['http', false], ['http', true], ['stdio', false], ['stdio', true]] as const)('keeps %s secret state and exact payload through a pending save (replacement=%s)', async (transport, replacement) => {
    const config = transport === 'http'
      ? { transport, url: 'https://example.com/mcp', headers: { Authorization: { kind: 'secretRef', ref: 'never-show' }, Public: 'raw text' }, timeoutSeconds: 60 }
      : { transport, command: 'npx', args: ['--server-url'], env: { TOKEN: { kind: 'secretRef', ref: 'never-show' }, PUBLIC: 'raw text' } };
    const skill = { ...UNCATEGORIZED_SKILL, name: '<b>Uncategorized</b>', installSpec: JSON.stringify(config) };
    let body: Record<string, unknown> | undefined;
    let dialog: HTMLElement | undefined;
    let confirm: HTMLElement | undefined;
    const success = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const gate = fixtureGate<void>(undefined, async () => {
      if (body && confirm?.isConnected) {
        await waitFor(() => {
          expect(success).toHaveBeenCalled();
          expect(confirm).not.toHaveClass('ant-btn-loading');
        });
      }
    });
    server.use(
      http.get('/api/skills', () => ok({ list: [skill], total: 1 })),
      http.put('/api/skills/:id', ({ request }) => gate.track((async () => {
        body = await request.json() as Record<string, unknown>;
        await gate.promise;
        return ok(skill);
      })())),
    );
    const { container } = routed();
    try {
      await within(container).findByText(skill.name);
      await userEvent.click(within(container).getByRole('button', { name: 'Edit' }));
      dialog = await pageDialog(container, 'Edit capability');
      const name = within(dialog).getByLabelText('Name');
      const mask = within(dialog).getByDisplayValue('********');
      expect(dialog).not.toHaveTextContent('never-show');
      await language('en-US');
      expect(within(dialog).getByLabelText('Name')).toBe(name);
      expect(name).toHaveValue(skill.name);
      expect(mask).toHaveValue('********');
      expect(within(dialog).getAllByRole('textbox', { name: transport === 'http' ? 'Header value' : 'Variable value' })).toContain(mask);
      expect(dialog).not.toHaveTextContent('never-show');
      expect(dialog).toHaveTextContent(transport === 'http' ? 'Streamable HTTP' : 'Local command (STDIO)');
      if (replacement) {
        await userEvent.click(mask);
        expect(mask).toHaveValue('');
        await userEvent.type(mask, 'new <secret>');
        await language('zh-CN');
        expect(mask).toHaveValue('new <secret>');
      }
      confirm = within(dialog).getByRole('button', { name: 'OK' });
      await userEvent.click(confirm);
      await waitFor(() => expect(body).toBeDefined());
      const submitted = JSON.parse(body!.installSpec as string);
      expect(submitted).toEqual(transport === 'http'
        ? { transport, url: 'https://example.com/mcp', headers: { Authorization: { secret: true, value: replacement ? 'new <secret>' : '' }, Public: 'raw text' }, timeoutSeconds: 60 }
        : { transport, command: 'npx', args: ['--server-url'], env: { TOKEN: { secret: true, value: replacement ? 'new <secret>' : '' }, PUBLIC: 'raw text' } });
      await language('zh-CN');
      expect(dialog).not.toHaveTextContent('never-show');
    } finally {
      gate.release();
    }
    await waitFor(() => expect(success).toHaveBeenCalledWith('Saved'));
    await gate.complete();
  });

  it.each([
    [{ success: false, message: 'Raw failure', ownedFailureCode: 'RUNTIME_WAIT_TIMEOUT', ownedFailureArgs: { seconds: 90 } }, 'Connection failed: Runtime did not respond within 90 seconds; confirm it is online and updated', 'Connection failed: Runtime did not respond within 90 seconds; confirm it is online and updated'],
    [{ success: false, message: 'MCP configuration is empty' }, 'Connection failed: MCP configuration is empty', 'Connection failed: MCP configuration is empty'],
    [{ success: false, message: 'MCP configuration is empty', ownedFailureCode: 'constructor' }, 'Connection failed: MCP configuration is empty', 'Connection failed: MCP configuration is empty'],
    [{ success: true, message: 'SDK raw text', tools: [] }, 'Connected', 'Connected'],
  ])('rerenders held connection data without retesting and keeps raw unknown origins', async (result, english, chinese) => {
    let tests = 0;
    server.use(
      http.get('/api/skills', () => ok({ list: [UNCATEGORIZED_SKILL], total: 1 })),
      http.get('/api/executors', () => ok([onlineExecutor])),
      http.post('/api/skills/:id/connection-test', ({ request }) => {
        tests += 1;
        expect(new URL(request.url).searchParams.get('executorId')).toBe(String(onlineExecutor.id));
        return ok(result);
      }),
    );
    const { container } = routed();
    await within(container).findByText('Data scraping');
    await pickRuntimeAndConfirm(container);
    if (result.success) {
      const suffix = await within(container).findByText('0 tools', { selector: '.aw-skill-conn' });
      expect(suffix).toHaveAttribute('title', 'Connected · View 0 tools');
      await language('en-US');
      const enSuffix = within(container).getByText('0 tools', { selector: '.aw-skill-conn' });
      expect(enSuffix).toHaveAttribute('title', 'Connected · View 0 tools');
      expect(tests).toBe(1);
      // The tool count itself is the entry to the tool list
      await userEvent.click(enSuffix);
      const dialog = await pageDialog(container, 'MCP tools (0)');
      expect(dialog).toHaveTextContent('MCP tools (0)');
      expect(dialog).toHaveTextContent('This MCP returned no tools.');
    } else {
      // Only "Connection failed" stays inline; the full reason goes into title, and raw unknown origins are not rewritten either
      expect(await within(container).findByText('Connection failed', { selector: '.aw-skill-conn' })).toHaveAttribute('title', chinese);
      await language('en-US');
      expect(within(container).getByText('Connection failed', { selector: '.aw-skill-conn' })).toHaveAttribute('title', english);
    }
    await language('zh-CN');
    expect(within(container).getByText(result.success ? '0 tools' : 'Connection failed', { selector: '.aw-skill-conn' })).toBeInTheDocument();
    expect(tests).toBe(1);
  });

  it.each([['USER_ID_FALLBACK', 'User #7'], [undefined, 'User #7'], ['constructor', 'User #7']])('uses explicit modifier provenance and preserves same-looking authored names', async (kind, displayed) => {
    server.use(...packageHandlers({ skill: { ...PACKAGE_SKILL, modifierId: 7, modifierName: 'User #7', modifierNameKind: kind } }));
    routed();
    await screen.findByText('custom-skill');
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    await language('en-US');
    expect(screen.getByRole('dialog')).toHaveTextContent(displayed!);
  });

  it('keeps raw package metadata and bytes through a pending inspection without inspecting again', async () => {
    const api = await import('./api');
    const zip = new File(['raw ZIP bytes'], 'user-file.zip', { type: 'application/zip' });
    let dialog: HTMLElement | undefined;
    let name: HTMLElement | undefined;
    let confirm: HTMLElement | undefined;
    const gate = fixtureGate<Awaited<ReturnType<typeof api.inspectSkillPackage>>>({
      name: '<b>Skill</b>', description: 'user frontmatter raw text', fileName: zip.name, packageSize: zip.size,
    }, async () => {
      if (inspect.mock.calls.length && !create.mock.calls.length && name?.isConnected) {
        await waitFor(() => expect(name).toHaveValue('<b>Skill</b>'));
      }
      if (confirm?.isConnected) {
        await waitFor(() => expect(confirm).not.toHaveClass('ant-btn-loading'));
      }
      if (create.mock.calls.length && dialog?.isConnected) {
        await waitFor(() => expect(dialog).not.toBeVisible());
      }
    });
    const inspect = vi.spyOn(api, 'inspectSkillPackage').mockImplementation(() => gate.track(gate.promise));
    const create = vi.spyOn(api, 'createSkillFromPackage').mockResolvedValue(PACKAGE_SKILL);
    server.use(...packageHandlers());
    const { container } = routed();
    try {
      await within(container).findByText('custom-skill');
      await userEvent.click(within(container).getByRole('button', { name: 'Add capability' }));
      dialog = await pageDialog(container, 'Add capability');
      await userEvent.click(within(dialog).getByText('Upload a folder / ZIP'));
      const input = within(dialog).getByLabelText('Select a capability ZIP');
      name = within(dialog).getByLabelText('Name');
      confirm = within(dialog).getByRole('button', { name: 'OK' });
      await userEvent.upload(input, zip);
      await language('en-US');
      expect(within(dialog).getByLabelText('Select a capability ZIP')).toBe(input);
      await act(async () => { gate.release(); });
      await waitFor(() => expect(within(dialog!).getByLabelText('Name')).toHaveValue('<b>Skill</b>'));
      expect(within(dialog).getByLabelText('Description')).toHaveValue('user frontmatter raw text');
      expect(dialog).toHaveTextContent('Selected user-file.zip');
      expect(inspect).toHaveBeenCalledTimes(1);
      await userEvent.click(confirm);
      await waitFor(() => expect(create).toHaveBeenCalledWith(zip, { type: 'SKILL', name: '<b>Skill</b>', description: 'user frontmatter raw text', providers: undefined }));
    } finally {
      gate.release();
    }
    await gate.complete();
  });

  it('keeps newer file selection after locale switch and a late older response', async () => {
    const requested: string[] = [];
    let listings = 0;
    let completed = 0;
    let dialog: HTMLElement | undefined;
    const gate = fixtureGate<void>(undefined, async () => {
      if (dialog?.isConnected) {
        const preview = packagePreview(dialog);
        await waitFor(() => expect(preview.querySelector('.ant-spin')).toBeNull());
      }
    });
    server.use(
      http.get('/api/skills/1/package/files', () => { listings += 1; return ok({ files: PACKAGE_FILES, format: 'zip' }); }),
      http.get('/api/skills/1/package/file', ({ request }) => gate.track((async () => {
        const path = new URL(request.url).searchParams.get('path')!;
        requested.push(path);
        if (path === 'SKILL.md') await gate.promise;
        completed += 1;
        return ok(FILE_CONTENTS[path]);
      })())),
      ...packageHandlers(),
    );
    const { container } = routed();
    try {
      await within(container).findByText('custom-skill');
      await userEvent.click(within(container).getByRole('button', { name: 'Details' }));
      dialog = await pageDialog(container, 'Capability details');
      const tree = within(dialog).getByTestId('skill-package-tree');
      const preview = packagePreview(dialog);
      await waitFor(() => expect(tree.querySelectorAll('.ant-tree-title').length).toBeGreaterThan(0));
      await clickPackageNode(/SKILL\.md/, dialog);
      await waitFor(() => expect(requested).toEqual(['SKILL.md']));
      await language('en-US');
      await clickPackageNode(/guide\.md/, dialog);
      await waitFor(() => expect(preview).toHaveTextContent('Reference document'));
      await act(async () => { gate.release(); await gate.promise; });
      await waitFor(() => expect(completed).toBe(2));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(preview.querySelector('.ant-spin')).toBeNull();
      expect(preview).toHaveTextContent('Reference document');
      expect(preview).not.toHaveTextContent('This is a Markdown file inside the package.');
      expect(requested).toEqual(['SKILL.md', 'references/guide.md']);
      expect(listings).toBe(1);
      await language('zh-CN');
      expect(preview).toHaveTextContent('Reference document');
    } finally {
      gate.release();
    }
    await gate.complete();
  });

  it.each([undefined, new Error('Operation failed')])('rerenders owned package fallback but preserves a same-looking external error', async (error) => {
    const api = await import('./api');
    const listing = vi.spyOn(api, 'getSkillPackageFiles').mockRejectedValue(error);
    server.use(...packageHandlers());
    routed();
    await screen.findByText('custom-skill');
    await userEvent.click(screen.getByRole('button', { name: 'Details' }));
    await waitFor(() => expect(screen.getByRole('dialog').querySelector('.ant-alert-error')).toHaveTextContent('Operation failed'));
    await language('en-US');
    expect(screen.getByRole('dialog').querySelector('.ant-alert-error')).toHaveTextContent(error ? 'Operation failed' : 'Operation failed');
    expect(listing).toHaveBeenCalledTimes(1);
  });

  it('updates shown capability errors and keeps pristine MCP controls and authored name', async () => {
    server.use(...packageHandlers());
    routed();
    await screen.findByText('custom-skill');
    await userEvent.click(screen.getByRole('button', { name: 'Add capability' }));
    const dialog = screen.getByRole('dialog');
    const name = within(dialog).getByLabelText('Name');
    await userEvent.type(name, '<b>Skill</b>');
    // A supplied name leaves only the installation field errored.
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));
    await within(dialog).findByText('Enter installation instructions');
    await language('en-US');
    expect(await within(dialog).findByText('Enter installation instructions')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Name')).toBe(name);
    expect(name).toHaveValue('<b>Skill</b>');
    expect(within(dialog).queryByText('Enter a capability name')).toBeNull();
    await language('zh-CN');
    expect(await within(dialog).findByText('Enter installation instructions')).toBeInTheDocument();
  });

  it('uses completion locale for partial batch failure and preserves raw reasons and null category', async () => {
    let body: unknown;
    let dialog: HTMLElement | undefined;
    const warning = vi.spyOn(message, 'warning').mockImplementation(() => undefined as never);
    const gate = fixtureGate<void>(undefined, async () => {
      if (body && dialog?.isConnected) {
        await waitFor(() => {
          expect(warning).toHaveBeenCalled();
          expect(dialog).not.toBeVisible();
          expect(container).toBeInTheDocument();
          expect(within(container).queryByRole('button', { name: i18n.t('skill:category.batch') })).not.toBeInTheDocument();
          for (const checkbox of rowCheckboxes(container)) expect(checkbox).not.toBeChecked();
        });
      }
    });
    server.use(
      ...categoryFixtureStore().handlers,
      http.post('/api/skills/category/batch', ({ request }) => gate.track((async () => {
        body = await request.json();
        await gate.promise;
        return ok([{ skillId: 101, success: true }, { skillId: 102, success: false, message: '<b>Capability not found</b>' }]);
      })())),
    );
    const { container } = routed();
    try {
      await within(container).findByText('Vue guide');
      const checkboxes = rowCheckboxes(container);
      await userEvent.click(checkboxes[0]);
      await userEvent.click(checkboxes[1]);
      await userEvent.click(within(container).getByRole('button', { name: 'Set categories' }));
      dialog = await pageDialog(container, 'Set categories');
      const apply = within(dialog).getByRole('button', { name: /^Apply$/ });
      await userEvent.click(apply);
      await waitFor(() => expect(body).toEqual({ skillIds: [101, 102], categoryId: null }));
      await language('en-US');
      await act(async () => { gate.release(); await gate.promise; });
    } finally {
      gate.release();
    }
    await waitFor(() => expect(warning).toHaveBeenCalledWith('Succeeded: 1; failed: 1. #102 <b>Capability not found</b>'));
    await gate.complete();
  });

  it('renders unknown prototype-like type values literally and preserves raw secret config in detail', async () => {
    server.use(http.get('/api/skills', () => ok({ list: [{ ...UNCATEGORIZED_SKILL, type: 'constructor' }, { ...CATEGORIZED_SKILL, type: 'MCP', installSpec: JSON.stringify({ transport: 'stdio', command: 'npx', env: { TOKEN: { kind: 'secretRef', ref: 'hidden-env' } }, headers: { Authorization: { secret: true, value: 'hidden-header' } } }) }], total: 2 })));
    routed();
    await screen.findByText('constructor', { selector: '.ant-tag' });
    await userEvent.click(within(screen.getByText('Vue guide').closest('tr')!).getByRole('button', { name: 'Details' }));
    await language('en-US');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('********');
    expect(dialog).toHaveTextContent('"transport": "stdio"');
    expect(dialog).not.toHaveTextContent('hidden-env');
    expect(dialog).not.toHaveTextContent('hidden-header');
    expect(screen.getByText('constructor', { selector: '.ant-tag' })).toBeInTheDocument();
  });


  it('localizes the actual parent close button in the owned modal', async () => {
    server.use(...packageHandlers());
    routed();
    await screen.findByText('custom-skill');
    await userEvent.click(screen.getByRole('button', { name: 'Add capability' }));
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('ant-modal-close');
    await language('en-US');
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBe(close);
    await userEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

});

// ---------------------------------------------------------------------------
// The capability list must refresh after saving: otherwise editing again reads a stale row and new capabilities do not appear
// ---------------------------------------------------------------------------

// A mutable list store consistent with the real backend: write APIs mutate the store directly so the refreshed GET returns the new values.
function skillListStore(initial: Skill[]) {
  const skills = initial.map((skill) => ({ ...skill }));
  let calls = 0;
  const handlers = [
    http.get('/api/skills', ({ request }) => {
      calls += 1;
      const params = new URL(request.url).searchParams;
      const page = Number(params.get('page') ?? '1');
      const size = Number(params.get('size') ?? '10');
      const type = params.get('type');
      const filtered = type ? skills.filter((skill) => skill.type === type) : skills;
      const start = (page - 1) * size;
      return ok({
        list: filtered.slice(start, start + size),
        total: filtered.length,
        pageNum: page,
        pageSize: size,
      });
    }),
  ];
  return { skills, handlers, listCalls: () => calls };
}

async function openEditModal(name: string, scope: HTMLElement = document.body) {
  const row = within(scope).getByText(name).closest('tr') as HTMLElement;
  await userEvent.click(within(row).getByRole('button', { name: /Edit/ }));
  return screen.findByRole('dialog');
}

describe('SkillListPage refresh after save', () => {
  afterEach(cleanupSkillPage);

  beforeEach(() => {
    restoreAfterCompletion = () => {
      useAuthStore.getState().clear();
      window.localStorage.clear();
      vi.restoreAllMocks();
    };
    useAuthStore.getState().clear();
    window.localStorage.clear();
  });

  it('re-displays a stdio MCP env after saving without reloading the page', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const updateBodies: Array<Record<string, unknown>> = [];
    const store = skillListStore([{
      id: 7, name: 'stdio-mcp', type: 'MCP', description: '', categoryId: null, categoryPath: null,
      installSpec: JSON.stringify({ transport: 'stdio', command: 'npx', args: ['-y', 'demo'], env: {} }),
      version: 1, gmtCreate: '2026-07-01',
    }]);
    server.use(
      ...store.handlers,
      http.put('/api/skills/:id', async ({ params, request }) => {
        const body = await request.json() as Record<string, unknown>;
        updateBodies.push(body);
        const target = store.skills.find((skill) => skill.id === Number(params.id))!;
        target.installSpec = body.installSpec as string;
        return ok({ ...target });
      }),
    );

    renderPage();
    await screen.findByText('stdio-mcp');
    let dialog = await openEditModal('stdio-mcp');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add environment variable' }));
    await userEvent.type(within(dialog).getByLabelText('Variable name'), 'E2E_TOKEN');
    await userEvent.type(within(dialog).getByLabelText('Variable value'), 'abc');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Private' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Saved'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.listCalls()).toBeGreaterThanOrEqual(2);
    const savedConfig = JSON.parse(updateBodies[0].installSpec as string) as { env: Record<string, unknown> };
    expect(savedConfig.env).toEqual({ E2E_TOKEN: { secret: true, value: 'abc' } });

    // Edit again without reloading the page: the just-saved Env must be echoed back (secret items masked + Private checked)
    dialog = await openEditModal('stdio-mcp');
    expect(within(dialog).getByLabelText('Variable name')).toHaveValue('E2E_TOKEN');
    expect(within(dialog).getByLabelText('Variable value')).toHaveValue('********');
    expect(within(dialog).getByRole('checkbox', { name: 'Private' })).toBeChecked();
    successSpy.mockRestore();
  });

  it('re-displays HTTP MCP headers and timeout after saving without reloading the page', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const updateBodies: Array<Record<string, unknown>> = [];
    const store = skillListStore([{
      id: 8, name: 'http-mcp', type: 'MCP', description: '', categoryId: null, categoryPath: null,
      installSpec: JSON.stringify({ transport: 'http', url: 'https://example.com/mcp', headers: {}, timeoutSeconds: 60 }),
      version: 1, gmtCreate: '2026-07-01',
    }]);
    server.use(
      ...store.handlers,
      http.put('/api/skills/:id', async ({ params, request }) => {
        const body = await request.json() as Record<string, unknown>;
        updateBodies.push(body);
        const target = store.skills.find((skill) => skill.id === Number(params.id))!;
        target.installSpec = body.installSpec as string;
        return ok({ ...target });
      }),
    );

    renderPage();
    await screen.findByText('http-mcp');
    let dialog = await openEditModal('http-mcp');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add header' }));
    await userEvent.type(within(dialog).getByLabelText('Header name'), 'X-Trace');
    await userEvent.type(within(dialog).getByLabelText('Header value'), 'abc');
    const timeoutInput = dialog.querySelector('.ant-input-number-input') as HTMLElement;
    await userEvent.clear(timeoutInput);
    await userEvent.type(timeoutInput, '120');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Saved'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(store.listCalls()).toBeGreaterThanOrEqual(2);
    const savedConfig = JSON.parse(updateBodies[0].installSpec as string) as {
      headers: Record<string, unknown>;
      timeoutSeconds: number;
    };
    expect(savedConfig.headers).toEqual({ 'X-Trace': 'abc' });
    expect(savedConfig.timeoutSeconds).toBe(120);

    dialog = await openEditModal('http-mcp');
    expect(within(dialog).getByLabelText('Header name')).toHaveValue('X-Trace');
    expect(within(dialog).getByLabelText('Header value')).toHaveValue('abc');
    expect(dialog.querySelector('.ant-input-number-input')).toHaveValue('120');
    successSpy.mockRestore();
  });

  it('shows a newly created skill in the list immediately', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const store = skillListStore([]);
    server.use(
      ...store.handlers,
      http.post('/api/skills', async ({ request }) => {
        const body = await request.json() as Record<string, unknown>;
        const created: Skill = {
          id: 201, name: body.name as string, type: 'SKILL', installSpec: body.installSpec as string,
          description: '', categoryId: null, categoryPath: null, version: 1, gmtCreate: '2026-09-16T10:00:00Z',
        };
        store.skills.push(created);
        return ok(created);
      }),
    );

    renderPage();
    await screen.findByRole('button', { name: /Add capability/ });
    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. code-review-mcp'), 'New skill');
    await userEvent.type(within(dialog).getByPlaceholderText('e.g. npx @anthropic/mcp-server-github'), 'npm i new-skill');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Created'));
    // Without reloading the page: the new capability appears directly in the table
    expect(await screen.findByText('New skill')).toBeInTheDocument();
    expect(store.listCalls()).toBeGreaterThanOrEqual(2);
    successSpy.mockRestore();
  });

  it('updates the edited name and description in the list immediately', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const updateBodies: Array<Record<string, unknown>> = [];
    const store = skillListStore([{ ...CATEGORIZED_SKILL }]);
    server.use(
      ...store.handlers,
      http.put('/api/skills/:id', async ({ params, request }) => {
        const body = await request.json() as Record<string, unknown>;
        updateBodies.push(body);
        const target = store.skills.find((skill) => skill.id === Number(params.id))!;
        target.name = body.name as string;
        target.description = body.description as string;
        return ok({ ...target });
      }),
    );

    renderPage();
    await screen.findByText('Vue guide');
    const dialog = await openEditModal('Vue guide');
    const nameInput = within(dialog).getByPlaceholderText('e.g. code-review-mcp');
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Vue guide v2');
    const descriptionInput = within(dialog).getByLabelText('Description');
    await userEvent.clear(descriptionInput);
    await userEvent.type(descriptionInput, 'Updated description');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Saved'));
    expect(updateBodies[0]).toMatchObject({ name: 'Vue guide v2', description: 'Updated description' });
    expect(updateBodies[0]).not.toHaveProperty('categoryId');
    await waitFor(() => expect(screen.getByText('Vue guide v2')).toBeInTheDocument());
    expect(screen.queryByText('Vue guide')).not.toBeInTheDocument();
    successSpy.mockRestore();
  });

  it('shows a package-created skill in the list immediately', async () => {
    const api = await import('./api');
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const store = skillListStore([]);
    server.use(...store.handlers);
    vi.spyOn(api, 'inspectSkillPackage').mockResolvedValue({
      name: 'uploaded-skill', description: 'Uploaded description', fileName: 'uploaded-skill.zip', packageSize: 100,
    });
    const created: Skill = {
      id: 301, name: 'uploaded-skill', type: 'SKILL', installSpec: '{"source":"OSS_ZIP"}', description: 'Uploaded description',
      sourceType: 'OSS_ZIP', packageFileName: 'uploaded-skill.zip', categoryId: null, categoryPath: null,
      version: 1, gmtCreate: '2026-07-01T10:00:00Z',
    };
    vi.spyOn(api, 'createSkillFromPackage').mockImplementation(async () => {
      store.skills.push(created);
      return created;
    });

    renderPage();
    await screen.findByRole('button', { name: /Add capability/ });
    await userEvent.click(screen.getByRole('button', { name: /Add capability/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByText('Upload a folder / ZIP'));
    await userEvent.upload(
      within(dialog).getByLabelText('Select a capability ZIP'),
      new File(['archive bytes'], 'uploaded-skill.zip', { type: 'application/zip' }),
    );
    await waitFor(() => expect(within(dialog).getByLabelText('Name')).toHaveValue('uploaded-skill'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Upload complete'));
    expect(await screen.findByText('uploaded-skill')).toBeInTheDocument();
    expect(store.listCalls()).toBeGreaterThanOrEqual(2);
    successSpy.mockRestore();
  });

  it('shows a replaced package in the list immediately', async () => {
    const api = await import('./api');
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const store = skillListStore([{ ...PACKAGE_SKILL }]);
    server.use(...store.handlers);
    vi.spyOn(api, 'inspectSkillPackage').mockResolvedValue({
      name: 'custom-skill-v2', description: 'Replaced description', fileName: 'custom-skill-v2.zip', packageSize: 120,
    });
    const updated: Skill = { ...PACKAGE_SKILL, name: 'custom-skill-v2', description: 'Replaced description' };
    vi.spyOn(api, 'updateSkillPackage').mockImplementation(async () => {
      store.skills[0] = { ...updated };
      return updated;
    });

    renderPage();
    await screen.findByText('custom-skill');
    const dialog = await openEditModal('custom-skill');
    await userEvent.upload(
      within(dialog).getByLabelText('Select a capability ZIP'),
      new File(['replacement bytes'], 'custom-skill-v2.zip', { type: 'application/zip' }),
    );
    await waitFor(() => expect(within(dialog).getByLabelText('Name')).toHaveValue('custom-skill-v2'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Package replaced'));
    await waitFor(() => expect(screen.getByText('custom-skill-v2')).toBeInTheDocument());
    expect(screen.queryByText('custom-skill')).not.toBeInTheDocument();
    expect(store.listCalls()).toBeGreaterThanOrEqual(2);
    successSpy.mockRestore();
  });

  it('refreshes the grouped view after saving an edit', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => undefined as never);
    const store = skillListStore([{ ...CATEGORIZED_SKILL }, { ...UNCATEGORIZED_SKILL }]);
    server.use(
      http.get('/api/categories', () => ok(CATEGORIES)),
      ...store.handlers,
      http.put('/api/skills/:id', async ({ params, request }) => {
        const body = await request.json() as Record<string, unknown>;
        const target = store.skills.find((skill) => skill.id === Number(params.id))!;
        target.name = body.name as string;
        return ok({ ...target });
      }),
    );

    renderCategoryPage();
    await screen.findByText('Vue guide');
    await clickViewOption('Grouped');
    await screen.findByText(/Grouped by category; the type filter still applies/);
    const card = screen.getByRole('button', { name: /Add capability/ }).closest('.aw-skill-page') as HTMLElement;

    const dialog = await openEditModal('Vue guide', card);
    const nameInput = within(dialog).getByPlaceholderText('e.g. code-review-mcp');
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Vue guide v2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('Saved'));
    await waitFor(() => expect(within(card).getByText('Vue guide v2')).toBeInTheDocument());
    expect(within(card).queryByText('Vue guide')).not.toBeInTheDocument();
    successSpy.mockRestore();
  });

  it('keeps the form open and skips the refresh when saving fails', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as never);
    const store = skillListStore([{ ...CATEGORIZED_SKILL }]);
    server.use(
      ...store.handlers,
      http.put('/api/skills/:id', () => fail('Save failed')),
    );

    renderPage();
    await screen.findByText('Vue guide');
    const listCallsBefore = store.listCalls();
    const dialog = await openEditModal('Vue guide');
    const nameInput = within(dialog).getByPlaceholderText('e.g. code-review-mcp');
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, 'Vue guide v2');
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }));

    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Save failed'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // A failed save must not refresh the list; the table keeps the pre-save data
    expect(store.listCalls()).toBe(listCallsBefore);
    expect(screen.getByText('Vue guide')).toBeInTheDocument();
    errorSpy.mockRestore();
  });
});
