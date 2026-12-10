import { http, HttpResponse } from 'msw';

type StoredLaunchConfig = {
  modelUpgradePolicy?: import('@/features/executor/api').ModelUpgradePolicy | null;
  model: string | null;
  reasoningEffort: string | null;
  contextWindow: string | null;
  memoryMode: string | null;
  maxConcurrentDispatches?: number;
  runtimeVersion?: string | null;
  runtimeVersionPinned?: boolean | null;
  workspaceRoot?: string | null;
  daemonName?: string | null;
  debug?: boolean | null;
  version: number;
};

// The server-side launch config read/written by the page's "Launch command" dialog is backed by this in-memory store in tests;
// resetExecutorLaunchConfigStore() must be called before each test to clear it and avoid cross-test interference.
const executorLaunchConfigStore = new Map<number, StoredLaunchConfig>();

// Every PUT launch-config request body is recorded per executor id (including rejected attempts),
// so tests can assert the saved payload, e.g. the clientKind carried when recovering a legacy executor missing its type.
const executorLaunchConfigUpdates = new Map<number, Record<string, unknown>[]>();

export function launchConfigUpdatesFor(id: number): Record<string, unknown>[] {
  return executorLaunchConfigUpdates.get(id) ?? [];
}

type ExecutorFixture = { clientKind: string | null; token: string };

// Generating the command needs the executor's own type and token; neither belongs to the launch config, so they are provided separately via fixtures
const executorFixtures = new Map<number, ExecutorFixture>();

export function resetExecutorLaunchConfigStore(): void {
  executorLaunchConfigStore.clear();
  executorFixtures.clear();
  executorLaunchConfigUpdates.clear();
}

// After a successful recovery selection, the fixture's type is updated by the PUT handler; read endpoints such as the list should read
// the latest value here, not the stale value seeded by the test, otherwise "save then reopen the dialog" assertions would be inaccurate.
export function executorFixtureClientKind(id: number): string | null | undefined {
  return executorFixtures.get(id)?.clientKind;
}

export function setExecutorLaunchFixture(id: number, fixture: Partial<ExecutorFixture>): void {
  const current = executorFixtures.get(id);
  // null is an explicitly passed "missing type" (legacy data), different from "not passed"; do not fall back to a default type with ??
  executorFixtures.set(id, {
    clientKind: fixture.clientKind !== undefined ? fixture.clientKind : (current?.clientKind ?? 'QODER_CLI'),
    token: fixture.token ?? current?.token ?? `exec_token_${id}`,
  });
}

export type SeededLaunchConfig = {
  model?: string | null;
  reasoningEffort?: string | null;
  contextWindow?: string | null;
  memoryMode?: string | null;
  runtimeVersion?: string | null;
  runtimeVersionPinned?: boolean | null;
  workspaceRoot?: string | null;
  daemonName?: string | null;
  debug?: boolean | null;
  version?: number;
};

// When creating an executor the backend persists the launch config together with it; this seeder reproduces the same behavior in tests
export function setExecutorLaunchConfig(id: number, config: SeededLaunchConfig): void {
  const current = executorLaunchConfigStore.get(id) ?? emptyLaunchConfig();
  executorLaunchConfigStore.set(id, {
    ...current,
    ...config,
    model: config.model === undefined ? current.model : config.model,
    reasoningEffort: config.reasoningEffort === undefined ? current.reasoningEffort : config.reasoningEffort,
    contextWindow: config.contextWindow === undefined ? current.contextWindow : config.contextWindow,
    memoryMode: config.memoryMode === undefined ? current.memoryMode : config.memoryMode,
    version: config.version ?? current.version,
  });
}

function emptyLaunchConfig(): StoredLaunchConfig {
  return { model: null, reasoningEffort: null, contextWindow: null, memoryMode: null, version: 1 };
}

const MOCK_WS_URL = 'wss://community.example/ws/executor';
const MOCK_RUNTIME_VERSION = '0.3.48';
const MOCK_POWERSHELL_UTF8_PREAMBLE = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8; ';
const MOCK_PROVIDERS: Record<string, string> = {
  QODER_CN_CLI: 'qodercn',
  QODER_CLI: 'qoder',
  CLAUDE_CODE: 'claude',
  CODEX_CLI: 'codex',
  CURSOR_CLI: 'cursor',
};

function encodePowerShellCommand(script: string): string {
  const full = MOCK_POWERSHELL_UTF8_PREAMBLE + script;
  let binary = '';
  for (let index = 0; index < full.length; index += 1) {
    const code = full.charCodeAt(index);
    binary += String.fromCharCode(code & 0xff, code >> 8);
  }
  return `powershell -NoProfile -EncodedCommand ${btoa(binary)}`;
}

function mockProviderFor(clientKind: string | null): string {
  return (clientKind ? MOCK_PROVIDERS[clientKind] : undefined) ?? 'claude';
}

function isQoderProvider(provider: string): boolean {
  return provider === 'qoder' || provider === 'qodercn';
}

type LaunchCommandBody = {
  os?: string | null;
  debug?: boolean | null;
  shell?: string | null;
  model?: unknown;
  reasoningEffort?: unknown;
  contextWindow?: unknown;
  memoryMode?: unknown;
};

const LAUNCH_OVERRIDE_KEYS = ['model', 'reasoningEffort', 'contextWindow', 'memoryMode'] as const;

// Returns a description of the missing items, or null when the config is complete; Qoder providers require all four launch values, others only require memory mode
function incompleteConfigReason(stored: StoredLaunchConfig, provider: string): string | null {
  if (!stored.memoryMode) return 'Missing memory mode';
  if (isQoderProvider(provider) && (!stored.model || !stored.reasoningEffort || !stored.contextWindow)) {
    return 'Missing Qoder startup parameters';
  }
  return null;
}

// Consistent with ExecutorLaunchCommandService: launch values come only from the database config and the command is assembled server-side;
// only an explicitly saved new pinned version overrides the platform-recommended version; legacy leftover values do not participate.
function buildMockLaunchCommand(id: number, stored: StoredLaunchConfig, fixture: ExecutorFixture,
  os: string, debug: boolean, shell: string | null): Record<string, unknown> {
  const provider = mockProviderFor(fixture.clientKind);
  const isQoder = isQoderProvider(provider);
  const runtimeVersion = stored.runtimeVersionPinned && stored.runtimeVersion ? stored.runtimeVersion : MOCK_RUNTIME_VERSION;
  const [major, minor, patch] = runtimeVersion.split('.').map(Number);
  const packageName = major > 0 || minor > 3 || (minor === 3 && patch >= 33)
    ? '@alicloud/autowonder' : 'autowonder';
  const argv = [
    'npx', '-y', `${packageName}@${runtimeVersion}`, 'connect',
    '--ws-url', MOCK_WS_URL,
    '--token', fixture.token,
    '--executor-id', String(id),
    '--provider', provider,
    '--memory-mode', stored.memoryMode as string,
  ];
  if (isQoder) {
    argv.push('--model', stored.model as string,
      '--reasoning-effort', stored.reasoningEffort as string,
      '--context-window', stored.contextWindow as string,
      '--token-aware-enable');
  }
  if (stored.workspaceRoot) argv.push('--workspace-root', `'${stored.workspaceRoot.replace(/'/g, "'\\''")}'`);
  if (stored.daemonName) argv.push('--name', `'${stored.daemonName.replace(/'/g, "'\\''")}'`);
  if (stored.maxConcurrentDispatches !== undefined) argv.push('--max-tasks', String(stored.maxConcurrentDispatches));
  if (debug || stored.debug) argv.push('--debug');
  const powershellOutput = debug ? shell === 'powershell' : os === 'windows';
  const command = powershellOutput ? encodePowerShellCommand(argv.join(' ')) : argv.join(' ');
  return {
    executorId: id,
    clientKind: fixture.clientKind,
    provider,
    memoryMode: stored.memoryMode,
    model: isQoder ? stored.model : null,
    reasoningEffort: isQoder ? stored.reasoningEffort : null,
    contextWindow: isQoder ? stored.contextWindow : null,
    wsUrl: MOCK_WS_URL,
    runtimeVersion,
    workspaceRoot: stored.workspaceRoot ?? null,
    daemonName: stored.daemonName ?? null,
    os,
    debug,
    shell: debug ? shell : null,
    command,
  };
}

// When a test overrides this endpoint with a literal path, params has no id, so we can only fall back to parsing the URL;
// otherwise Number(undefined) = NaN would read an empty config and wrongly return 17007
function launchCommandExecutorId(
  params: Record<string, string | readonly string[]>,
  url: string,
): number {
  const fromParams = Array.isArray(params.id) ? params.id[0] : params.id;
  if (fromParams) return Number(fromParams);
  return Number(/\/api\/executors\/(\d+)\/launch-command/.exec(url)?.[1] ?? NaN);
}

// Exported so tests can reuse the same server behavior while asserting the request body (clone the request and hand it over)
export async function resolveLaunchCommand({ params, request }: {
  params: Record<string, string | readonly string[]>;
  request: Request;
}) {
  const id = launchCommandExecutorId(params, request.url);
  const body = await request.json() as LaunchCommandBody;
  const override = LAUNCH_OVERRIDE_KEYS.find((key) => body[key] != null);
  if (override) {
    return HttpResponse.json({
      success: false,
      code: '17008',
      message: `Startup parameter ${override} cannot be overridden temporarily. Modify and save the startup configuration first.`,
      data: null,
      traceId: null,
    });
  }
  const stored = executorLaunchConfigStore.get(id) ?? emptyLaunchConfig();
  const fixture = executorFixtures.get(id) ?? { clientKind: 'QODER_CLI', token: `exec_token_${id}` };
  const missing = incompleteConfigReason(stored, mockProviderFor(fixture.clientKind));
  if (missing) {
    return HttpResponse.json({
      success: false,
      code: '17007',
      message: `The startup configuration is incomplete (${missing}). Save it before generating a command.`,
      data: null,
      traceId: null,
    });
  }
  // Consistent with ExecutorLaunchCommandService: legacy executors missing a client type are no longer silently interpreted as claude but explicitly rejected
  if (fixture.clientKind == null || fixture.clientKind.trim() === '') {
    return HttpResponse.json({
      success: false,
      code: '17011',
      message: 'This Executor has no client type. A startup command cannot be generated.',
      data: null,
      traceId: null,
    });
  }
  const os = body.os === 'windows' ? 'windows' : 'posix';
  const debug = body.debug === true;
  const shell = debug
    ? (body.shell === 'bash' || body.shell === 'powershell'
      ? body.shell
      : (os === 'windows' ? 'powershell' : 'bash'))
    : null;
  return HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    data: buildMockLaunchCommand(id, stored, fixture, os, debug, shell),
    traceId: null,
  });
}

// User-level preferences (backend `user_setting` table) are backed by this in-memory store in tests: the requirement clarification panel
// reads the send-mode preference on mount; without a global handler, every test rendering the panel / RightPanel / work item detail page
// would hit unhandled. resetUserSettingStore() must be called before each test to clear it and avoid cross-test interference.
const userSettingStore = new Map<string, string | null>();

export function resetUserSettingStore(): void {
  userSettingStore.clear();
}

export function seedUserSetting(key: string, valueJson: string | null): void {
  userSettingStore.set(key, valueJson);
}

function userSettingPayload(key: string) {
  return { key, valueJson: userSettingStore.get(key) ?? null };
}

export function emptySummaryPage() {
  return {
    items: [], nextCursor: null, hasMore: false, preparationStatus: 'EMPTY',
    projectionVersion: 'v1', pendingCount: 0, failedCount: 0, retryAfterMs: null,
  };
}

export function emptyContentSegment() {
  return {
    eventId: 0, content: '', segmentIndex: 0, previousCursor: null, nextCursor: null,
    hasMore: false, projectionVersion: 'v1', state: 'READY', retryAfterMs: null,
  };
}

export function summaryPage(items: unknown[], over: Record<string, unknown> = {}) {
  return {
    items, nextCursor: 1, hasMore: false, preparationStatus: 'READY',
    projectionVersion: 'v1', pendingCount: 0, failedCount: 0, retryAfterMs: null,
    ...over,
  };
}

export const handlers = [
  http.get('/api/notifications/unread-count', () => HttpResponse.json({ success: true, code: '0', data: 0 })),
  http.get('/api/repos', () => HttpResponse.json({ success: true, code: '0', data: [] })),
  http.post('/api/repos/frontend-projects/discover', () => HttpResponse.json({ success: true, code: '0', data: [] })),
  http.get('/api/repos/:id/frontend-projects/latest', () => HttpResponse.json({ success: true, code: '0', data: null })),
  http.get('/api/repos/:id/frontend-projects', () => HttpResponse.json({ success: true, code: '0', data: [] })),
  http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/events', () =>
    HttpResponse.json({ success: true, code: '0', data: [] })),
  // Global fallback for the bounded summary/segment endpoints: pages without an explicit mock get an empty list instead of unhandled.
  http.get('/api/platform/conversations/:conversationId/turns/:turnId/event-summaries', () =>
    HttpResponse.json({ success: true, code: '0', data: emptySummaryPage() })),
  http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/event-summaries', () =>
    HttpResponse.json({ success: true, code: '0', data: emptySummaryPage() })),
  http.get('/api/workitems/:workitemId/prd/conversation/:conversationId/turns/:turnId/event-summaries', () =>
    HttpResponse.json({ success: true, code: '0', data: emptySummaryPage() })),
  http.get('/api/platform/conversations/:conversationId/turns/:turnId/event-summaries/:eventId/content', () =>
    HttpResponse.json({ success: true, code: '0', data: emptyContentSegment() })),
  http.get('/api/workitems/:workitemId/clarification-conversations/:conversationId/turns/:turnId/event-summaries/:eventId/content', () =>
    HttpResponse.json({ success: true, code: '0', data: emptyContentSegment() })),
  http.get('/api/workitems/:workitemId/prd/conversation/:conversationId/turns/:turnId/event-summaries/:eventId/content', () =>
    HttpResponse.json({ success: true, code: '0', data: emptyContentSegment() })),

  // Several pages (skills, executors, etc.) fetch the executor list unconditionally; the global fallback is an empty list,
  // so tests that do not mock it do not hit unhandled → the interceptor's 401 handling clearing the auth store.
  http.get('/api/executors', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: null,
    });
  }),
  // The capability library page fetches project categories on mount (shared by the tagging dropdown,
  // management dialog, and group view); the global fallback is an empty list, and tests override it with server.use as needed.
  http.get('/api/categories', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: null,
    });
  }),
  // The agent list's group view also fetches SDLC templates for group titles; the clarification panel header
  // fetches squad members to determine executor online status. Both are decorative page data that most tests
  // do not care about; the global fallback is an empty list, so late requests at test teardown do not fall into unhandled.
  http.get('/api/sdlcs', () => {
    return HttpResponse.json({ success: true, code: '0', message: '', data: [], traceId: null });
  }),
  http.get('/api/squads/:squadId/members', () => {
    return HttpResponse.json({ success: true, code: '0', message: '', data: [], traceId: null });
  }),
  // Trace window pagination for the execution detail turn; the fallback is an empty window, semantically equivalent to "no new events".
  http.get('/api/dispatches/:dispatchId/runtime-trace/events/window', ({ params }) => {
    return HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { dispatchId: Number(params.dispatchId), events: [], changed: false },
    });
  }),
  // The track's agent row / execution card reads the runtime trace and activity timeline as soon as it enters
  // the workbench; tests that only assert other endpoints used to fall through to these two endpoints. The global
  // fallback is an empty trace / empty activity, and tests override it with server.use as needed.
  http.get('/api/dispatches/:dispatchId/runtime-trace', ({ params }) => {
    return HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: {
        schemaVersion: 'autowonder.runtime-trace.v2',
        dispatchId: Number(params.dispatchId),
        changed: false,
        lastSeq: 0,
        tokenUsage: { available: false, inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 },
        events: [],
        sessions: [],
      },
    });
  }),
  http.get('/api/dispatches/:dispatchId/runtime-trace/activities', ({ params }) => {
    return HttpResponse.json({
      success: true, code: '0', message: '', traceId: null,
      data: { dispatchId: Number(params.dispatchId), activities: [] },
    });
  }),
  // After an administrator signs in, the Chief entry, the floater, and the executor page share this status query;
  // the global fallback reports everything OK, so tests that do not mock it do not fall into unhandled → the interceptor's 401 handling clearing the auth store.
  http.get('/api/platform-agent/status', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { state: 'OK', agentId: 1, executorCount: 1, onlineExecutorCount: 1 },
      traceId: 'trace-platform-agent-status',
    });
  }),
  // The Chief panel reads its setup state as soon as the standalone page mounts; the default is not ready, and specific tests override it with server.use as needed.
  http.get('/api/platform-agent/setup', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { agentId: null, executorId: null, agentConfigured: false, skillsConfigured: false,
        executorConfigured: false, launchConfigured: false, ready: false, missingSkills: [] },
      traceId: 'trace-platform-agent-setup',
    });
  }),
  // The executor list page reads the auto-upgrade switch on mount; msw is configured with onUnhandledRequest:'error',
  // so without a global fallback every existing test would fail outright. The default is off, read-only display; tests override it with server.use as needed.
  http.get('/api/platform/runtime-auto-update', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { executorAutoUpdateEnabled: false, targetVersion: '0.2.160' },
      traceId: null,
    });
  }),
  http.get('/api/executors/:id/model-upgrade-policy', ({ params }) => {
    return HttpResponse.json({ success: true, code: '0', message: '', traceId: null,
      data: { ...(executorLaunchConfigStore.get(Number(params.id)) ?? emptyLaunchConfig()) } });
  }),
  http.put('/api/executors/:id/model-upgrade-policy', async ({ params, request }) => {
    const id = Number(params.id);
    const body = await request.json() as Pick<StoredLaunchConfig, 'version' | 'modelUpgradePolicy'>;
    const current = executorLaunchConfigStore.get(id) ?? emptyLaunchConfig();
    if (body.version !== current.version) return HttpResponse.json({ success: false, code: '17005', message: 'Version conflict', data: null });
    const saved = { ...current, modelUpgradePolicy: body.modelUpgradePolicy, version: current.version + 1 };
    executorLaunchConfigStore.set(id, saved);
    return HttpResponse.json({ success: true, code: '0', message: '', traceId: null, data: saved });
  }),
  http.get('/api/executors/:id/launch-config', ({ params }) => {
    const id = Number(params.id);
    const stored = executorLaunchConfigStore.get(id) ?? emptyLaunchConfig();
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { ...stored },
      traceId: null,
    });
  }),
  http.put('/api/executors/:id/launch-config', async ({ params, request }) => {
    const id = Number(params.id);
    const body = await request.json() as Partial<StoredLaunchConfig> & { clientKind?: string | null };
    const recorded = executorLaunchConfigUpdates.get(id) ?? [];
    recorded.push(body as Record<string, unknown>);
    executorLaunchConfigUpdates.set(id, recorded);
    const current = executorLaunchConfigStore.get(id) ?? emptyLaunchConfig();
    const fixture = executorFixtures.get(id);
    // Consistent with the server-side recovery semantics: an executor missing its type must carry clientKind to fill it in;
    // an existing type only accepts the same value, rejects different values, and never rewrites a normal executor's type.
    let clientKind = body.clientKind ?? null;
    if (fixture) {
      const existingKind = fixture.clientKind ?? null;
      const existingMissing = existingKind == null || existingKind.trim() === '';
      if (!existingMissing) {
        if (clientKind != null && clientKind.trim() !== existingKind.trim()) {
          return HttpResponse.json({
            success: false,
            code: '10001',
            message: `The Executor already has client type ${existingKind}. It cannot be changed through startup configuration.`,
            data: null,
            traceId: null,
          });
        }
        clientKind = null;
      } else if (clientKind == null || clientKind.trim() === '') {
        return HttpResponse.json({
          success: false,
          code: '17011',
          message: 'This Executor has no client type. Select a client type when saving startup configuration.',
          data: null,
          traceId: null,
        });
      }
    }
    if (body.version == null || body.version !== current.version) {
      return HttpResponse.json({
        success: false,
        code: '17005',
        message: 'Launch configuration has changed. Refresh and try again',
        data: null,
        traceId: null,
      });
    }
    const next: StoredLaunchConfig = {
      ...current,
      model: body.model ?? null,
      reasoningEffort: body.reasoningEffort ?? null,
      contextWindow: body.contextWindow ?? null,
      memoryMode: body.memoryMode ?? null,
      version: current.version + 1,
    };
    executorLaunchConfigStore.set(id, next);
    if (clientKind && fixture) {
      executorFixtures.set(id, { ...fixture, clientKind });
    }
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { ...next },
      traceId: null,
    });
  }),
  // The command is assembled server-side: only output-format options are accepted; any launch-value override is rejected outright, never silently substituted.
  http.post('/api/executors/:id/launch-command', resolveLaunchCommand),
  http.post('/api/executors/:id/launch-command/preview', async ({ params, request }) => {
    const id = Number(params.id);
    const body = await request.json() as { os?: string; config: Partial<StoredLaunchConfig> };
    const stored = executorLaunchConfigStore.get(id) ?? emptyLaunchConfig();
    if (body.config.version !== stored.version) {
      return HttpResponse.json({ success: false, code: '17005', message: 'conflict' });
    }
    return HttpResponse.json({ success: true, data: buildMockLaunchCommand(id, { ...stored, ...body.config },
      executorFixtures.get(id) ?? { clientKind: 'QODER_CLI', token: `exec_token_${id}` },
      body.os ?? 'posix', false, null) });
  }),
  http.get('/api/executor-model-catalogs/qoder', () => HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    data: { provider: 'qoder', models: [], lastSuccessfulAt: null },
    traceId: null,
  })),
  http.get('/api/executor-model-catalogs/qodercn', () => HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    data: { provider: 'qodercn', models: [], lastSuccessfulAt: null },
    traceId: null,
  })),
  http.get('/api/capabilities/scheduled-task', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        available: true,
        mode: 'V037_READY',
        clusterReady: true,
        reason: null,
      },
      traceId: 'trace-scheduled-task-capability',
    });
  }),
  http.get('/api/platform/branding/public', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        platformName: 'AutoWonder',
        logoUrl: '/logo.svg',
        themeKey: 'aliyun-orange',
        primaryColor: '#f97316',
        domain: 'https://community.example',
        mcpBaseUrl: 'https://community.example/api/mcp',
        recommendedRuntimeVersion: MOCK_RUNTIME_VERSION,
        deploymentVersion: 'x.x.x',
        communityEdition: false,
        canManage: false,
      },
      traceId: 'trace-branding',
    });
  }),
  http.get('/api/platform/branding', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        platformName: 'AutoWonder',
        logoUrl: '/logo.svg',
        themeKey: 'aliyun-orange',
        primaryColor: '#f97316',
        domain: 'https://community.example',
        mcpBaseUrl: 'https://community.example/api/mcp',
        communityEdition: false,
        canManage: false,
      },
      traceId: 'trace-branding-admin',
    });
  }),
  http.get('/api/platform/branding/capability', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { canManage: false },
      traceId: 'trace-branding-capability',
    });
  }),
  http.get('/api/agents/reviews/count', () => HttpResponse.json({
    success: true, code: '0', message: '', data: 0, traceId: 'trace-agent-review-count',
  })),
  http.get('/api/memories/reviews/count', () => HttpResponse.json({
    success: true, code: '0', message: '', data: 0, traceId: 'trace-memory-review-count',
  })),
  // The "Platform administrators" tab of the platform configuration page fetches the administrator roster and candidates;
  // the global fallback is "no administrators and no manage permission", so tests that do not mock it do not fall into unhandled → the interceptor's 401 handling clearing the auth store.
  http.get('/api/platform/admins', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { admins: [], canManage: false },
      traceId: 'trace-platform-admins',
    });
  }),
  http.get('/api/platform/admins/candidates', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-platform-admin-candidates',
    });
  }),
  // The "User management" tab of the platform configuration page fetches the paginated user list; the global fallback is an empty list,
  // so tests that do not mock it do not fall into unhandled → the interceptor's 401 handling clearing the auth store.
  http.get('/api/platform/users', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { totalAll: 0, total: 0, pageNum: 1, pageSize: 20, list: [] },
      traceId: 'trace-platform-users',
    });
  }),
  // Workspace-selection endpoints (workspace permission selection in user management, workspace discovery) fall back to an empty list globally,
  // so tests that do not mock them do not fall into unhandled → the interceptor's 401 handling clearing the auth store.
  http.get('/api/workspaces/all', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { list: [], total: 0, pageNum: 1, pageSize: 20 },
      traceId: 'trace-workspaces-all',
    });
  }),
  http.post('/api/auth/login', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        userId: 1,
        accessToken: 'test-access',
        refreshToken: 'test-refresh',
        user: {
          id: 1,
          username: 'test-user',
          nickname: 'Test user',
          email: 'test@example.com',
        },
      },
      traceId: 'trace-1',
    });
  }),
  // The sign-in page renders enterprise identity entries for enabled connections; the default is no enabled connections, so tests that do not mock it do not fall into unhandled.
  http.get('/api/auth/sso/providers', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-sso-providers',
    });
  }),
  // Public sign-in page configuration: registration open by default, no default connection, so tests that do not mock it do not auto-start SSO.
  http.get('/api/auth/sso/config', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { registrationEnabled: true, defaultProviderId: null },
      traceId: 'trace-sso-config',
    });
  }),
  // The platform SSO configuration page reads the registration switch and the default connection; registration is open by default, with no default connection.
  http.get('/api/platform/federation/auth-config', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { registrationEnabled: true, defaultProviderId: null },
      traceId: 'trace-federation-auth-config',
    });
  }),
  // The enterprise SSO configuration page shows the current message channel; the default is DingTalk, and tests can override it.
  http.get('/api/platform/im-channels/selection', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { provider: 'DINGTALK' },
      traceId: 'trace-im-selection',
    });
  }),
  http.get('/api/workspaces/mine', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-workspaces-mine',
    });
  }),
  http.get('/api/scheduled-tasks/preview', () => {
    return HttpResponse.json({ success: true, code: '0', message: '', data: [], traceId: 'trace-scheduled-task-preview' });
  }),
  http.get('/api/agents', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-agents-list',
    });
  }),
  http.get('/api/squads', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-squads-list',
    });
  }),
  // The squad detail modal fetches the derived SDLC flows and executors separately from the list.
  http.get('/api/squads/:id', ({ params }) => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        id: Number(params.id),
        name: '',
        description: null,
        ownerId: null,
        version: 0,
        memberAgentIds: [],
        memberCount: 0,
        roleCount: 0,
        executorOnlineCount: 0,
        executorTotalCount: 0,
        sdlcCount: 0,
        sdlcs: [],
        executors: [],
        gmtCreate: null,
      },
      traceId: 'trace-squads-detail',
    });
  }),
  http.get('/api/agents/reviews/count', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: 0,
      traceId: 'trace-agents-reviews-count',
    });
  }),
  http.get('/api/memories/reviews/count', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: 0,
      traceId: 'trace-memories-reviews-count',
    });
  }),
  // The paginator total now comes from the backend count endpoint; the fallback here is 0,
  // and tests that assert a real total override it with server.use.
  http.get('/api/memories/count', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: 0,
      traceId: 'trace-memories-count',
    });
  }),
  http.get('/api/memories/grouped/count', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: 0,
      traceId: 'trace-memories-grouped-count',
    });
  }),
  // The RightPanel progress branch unconditionally fetches debug logs once DebugLogList mounts;
  // the global fallback is an empty list, so tests rendering RightPanel/WorkitemDetailPage do not fall into unhandled.
  http.get('/api/debug-logs', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-debug-logs-list',
    });
  }),
  http.get('/api/dispatches/:dispatchId/guidance', () => HttpResponse.json({
    success: true, code: '0', message: '', data: [], traceId: 'trace-dispatch-guidance',
  })),
  http.get('/api/dispatches/:dispatchId/live-activity', ({ params }) => {
    const dispatchId = Number(params.dispatchId);
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      traceId: null,
      data: {
        schemaVersion: '1',
        dispatchId,
        agentId: null,
        workitemId: null,
        sourceType: 'WORKITEM',
        attempt: 1,
        dispatchStatus: null,
        changed: false,
        lastSeq: 0,
        lastUpdatedAt: null,
        currentAction: null,
        actions: [],
        totalActions: 0,
        truncated: false,
        awaitingRuntime: false,
      },
    });
  }),
  http.get('/api/workitems/:workitemId/watchers', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-workitem-watchers',
    });
  }),
  // The delivery recovery state mounts once each in the detail page header card and the right panel (deduplicated by the same queryKey);
  // tests that render only the right panel without a mock would fall into unhandled. The global fallback is no executions and no restart rounds.
  http.get('/api/workitems/:workitemId/recovery', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: { closed: false, canReopen: true, executions: [], restarts: [] },
      traceId: 'trace-workitem-recovery',
    });
  }),
  // The PRD design entry card on the work item detail page reads the read-only summary on mount; the global fallback is "no design yet",
  // so tests rendering WorkitemDetailPage do not fall into unhandled → the interceptor's 401 handling clearing the auth store.
  // The summary endpoint does not create the aggregate root by design; tests that need a real design override it with server.use.
  http.get('/api/workitems/:workitemId/prd/summary', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: null,
      traceId: 'trace-prd-summary',
    });
  }),
  // Tag editing in the work item list, dashboard, and detail page fetches tags previously used in the current workspace for suggestions;
  // the global fallback is an empty list, and tests that need suggestion data override it with server.use.
  http.get('/api/workitems/tag-options', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-workitem-tag-options',
    });
  }),
  // The advanced filter's creator candidates reuse the workspace members endpoint, with an empty member list by default;
  // tests that need candidates override it with their own member data via server.use.
  http.get('/api/workspaces/current/members', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-workspace-members',
    });
  }),
  http.get('/api/users/me/settings', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [...userSettingStore].map(([key, valueJson]) => ({ key, valueJson })),
      traceId: 'trace-user-settings-list',
    });
  }),
  // The "Enterprise identities" panel in personal settings has no external identity bound by default.
  http.get('/api/users/me/federated-identities', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: [],
      traceId: 'trace-federated-identities',
    });
  }),
  http.get('/api/users/me/settings/:key', ({ params }) => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: userSettingPayload(String(params.key)),
      traceId: 'trace-user-setting-get',
    });
  }),
  http.put('/api/users/me/settings/:key', async ({ params, request }) => {
    const key = String(params.key);
    const body = await request.json() as { valueJson?: string | null } | null;
    userSettingStore.set(key, body?.valueJson ?? null);
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: userSettingPayload(key),
      traceId: 'trace-user-setting-put',
    });
  }),
  http.delete('/api/users/me/settings/:key', ({ params }) => {
    userSettingStore.delete(String(params.key));
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: null,
      traceId: 'trace-user-setting-delete',
    });
  }),
  // The layout queries workspace-guide eligibility once on mount; the global fallback is "not eligible".
  // Guide tests override it with server.use, so unrelated tests do not fail on unhandled requests.
  http.get('/api/workspace-guide', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        eligible: false,
        status: null,
        stage: null,
        substep: null,
        conversationId: null,
        clientMessageId: null,
        version: null,
        globallyDisabled: false,
        capabilityReady: false,
      },
      traceId: 'trace-workspace-guide',
    });
  }),
  // The duplicate work item pre-check has no hits by default, avoiding real network use or unrelated tests failing on unhandled requests.
  http.post('/api/workitems/duplicate-checks', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        checkId: null,
        title: '',
        exactMatches: [],
        exactTotal: 0,
        exactTruncated: false,
        intentEnabled: false,
        intentStatus: null,
        intentMatches: [],
        intentPartial: false,
      },
      traceId: 'trace-duplicate-check',
    });
  }),
  http.get('/api/workspaces/creation-requests/me', () => HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    data: { canCreate: true, pending: false, administratorContacts: null },
    traceId: 'trace-workspace-creation-permission',
  })),
  http.post('/api/workspaces/creation-requests', () => HttpResponse.json({
    success: true,
    code: '0',
    message: '',
    data: { canCreate: false, pending: true, administratorContacts: null },
    traceId: 'trace-workspace-creation-request',
  })),
  http.get('/api/platform/feature-switches', () => {    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        duplicateWorkitemIntentEnabled: false,
        version: 0,
        userRegistrationReviewEnabled: false,
        userRegistrationReviewVersion: 0,
        workspaceCreationDefaultAllowed: true,
        workspaceCreationDefaultAllowedVersion: 0,
      },
      traceId: 'trace-feature-switches',
    });
  }),
  // Email verification policy and mail settings: read on mount by the registration page, personal center, and platform configuration page; disabled by default, and tests override as needed.
  http.get('/api/auth/email-verification/policy', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        verificationEnabled: false,
        suffixRestrictionEnabled: false,
        allowedSuffixes: [],
        codeLength: 6,
        codeTtlSeconds: 600,
        resendIntervalSeconds: 60,
        maxAttempts: 5,
      },
      traceId: null,
    });
  }),
  http.get('/api/platform/mail-settings', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        host: '',
        port: 587,
        security: 'STARTTLS',
        fromAddress: '',
        fromName: '',
        authMode: 'PASSWORD',
        username: '',
        secretConfigured: false,
        activeConfigured: false,
        draftVersion: 0,
        activeVersion: 0,
        tested: false,
        testSuccess: false,
        testedAt: null,
        testResult: null,
        activeTested: false,
      },
      traceId: null,
    });
  }),
  http.get('/api/platform/email-verification/policy', () => {
    return HttpResponse.json({
      success: true,
      code: '0',
      message: '',
      data: {
        verificationEnabled: false,
        forceExistingEnabled: false,
        suffixRestrictionEnabled: false,
        allowedSuffixes: [],
        verificationEnabledAt: null,
        version: 0,
        mailSettingsTested: false,
      },
      traceId: null,
    });
  }),
  // The stage-duration workspace view first probes the read-only overview; the default simulates a legacy backend 404 so the client falls back to a single request, and sharding tests override as needed.
  http.get('/api/insights/stage-duration/plan', () => {
    return HttpResponse.json({ success: false, code: '404', message: 'Not Found', traceId: null }, { status: 404 });
  }),
];
