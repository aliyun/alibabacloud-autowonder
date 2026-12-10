import { apiClient } from '@/shared/api/client';
import { csvParam } from '@/shared/api/csvParam';

export interface ExecutorVO {
  id: number;
  agentId: number;
  agentName: string | null;
  name: string;
  status: string;
  // Legacy data may lack a client type (null); the create entry now requires it; the page must clearly show "Missing client type".
  clientKind: string | null;
  lastConnectIp: string | null;
  // Hostname self-reported by the client when the executor connects (persisted); null when older clients did not report it.
  lastConnectHostname: string | null;
  lastHeartbeat: string | null;
  // client-runtime version reported by the executor heartbeat (stored in Redis); null when older clients did not report it.
  version?: string | null;
  // Current underlying model id reported by the executor heartbeat (stored in Redis); null when older clients did not report it; modelName is the display name the server resolves from the model catalog.
  model?: string | null;
  modelName?: string | null;
  gmtCreate: string;
  lastStartedAt?: string | null;
  restartSupported?: boolean;
  updateRestartSupported?: boolean;
  launchCommandSupported?: boolean;
  restartPolicySupported?: boolean;
  restart?: { requestId: string; status: string; message: string; messageOrigin?: string | null; restartMode?: ExecutorRestartMode | null; issuedAt: string; update: boolean } | null;
  // Whether the connected client understands the EXECUTOR_UPGRADE command; false for older clients, and the button is disabled accordingly.
  upgradeSupported?: boolean;
  // Whether version is a parseable stable release strictly below targetVersion; computed server-side, the frontend no longer compares versions itself.
  upgradeAvailable?: boolean;
  // Whether version and targetVersion can be compared. upgradeAvailable being false has two causes: already at the target version, or the version
  // cannot be parsed (0.2.155-beta.1, dev, never reported); only the former means "no upgrade needed", while the server still accepts a manual upgrade for the latter.
  versionComparable?: boolean;
  // The platform-wide upgrade target version; there is no per-executor override.
  targetVersion?: string | null;
  // The most recent upgrade task; null when an upgrade has never been requested.
  update?: ExecutorUpdateVO | null;
  squadIds?: number[] | null;
  squadNames?: string[] | null;
}

// An executor's upgrade task, rendered on the panel as Pending update / Draining / Updating / Update succeeded / Update failed.
export interface ExecutorUpdateVO {
  taskId: number;
  requestId: string;
  status: 'PENDING' | 'DRAINING' | 'UPDATING' | 'SUCCESS' | 'FAILED' | string;
  currentVersion: string | null;
  targetVersion: string;
  attemptCount: number | null;
  maxAttempts: number | null;
  lastError: string | null;
  source: 'MANUAL' | 'BATCH' | 'AUTO' | string;
  requestedAt: string | null;
  nextAttemptAt: string | null;
  completedAt: string | null;
}

// An executor intentionally skipped during a bulk upgrade, shown together with the skip reason in the result modal.
export interface ExecutorUpdateSkipVO {
  reasonCode?: string | null;
  executorId: number;
  executorName: string | null;
  reason: string;
}

export interface ExecutorUpdateAllResultVO {
  targetVersion: string;
  total: number;
  scheduled: number;
  alreadyUpToDate: number;
  skipped: ExecutorUpdateSkipVO[];
}

export interface RuntimeAutoUpdateVO {
  executorAutoUpdateEnabled: boolean;
  targetVersion: string;
}

// When creating an executor, the startup config is persisted together with the executor; the response echoes the values saved in the database.
export interface IssuedExecutorVO {
  id: number;
  agentId: number;
  name: string;
  /** The plaintext token is visible to administrators only; empty when created by a read-write member, who needs an administrator to retrieve it via the token endpoint. */
  token: string | null;
  clientKind: string;
  memoryMode: string | null;
  maxConcurrentDispatches?: number | null;
  model: string | null;
  reasoningEffort: string | null;
  contextWindow: string | null;
  configVersion: number | null;
}

export interface CreateExecutorRequest {
  name: string;
  clientKind: string;
  memoryMode?: string | null;
  maxConcurrentDispatches?: number | null;
  model?: string | null;
  reasoningEffort?: string | null;
  contextWindow?: string | null;
}

export type ExecutorModelCatalogProvider = 'qoder' | 'qodercn';

export interface ExecutorModelCatalogModel {
  id: string;
  name: string;
}

export interface ExecutorModelCatalog {
  provider: ExecutorModelCatalogProvider;
  models: ExecutorModelCatalogModel[];
  lastSuccessfulAt: string | null;
}

// The server-persisted startup config, shared by the page's "Startup command" modal and MCP build_executor_launch_command.
// An executor that has never been configured returns all null with version=1; the first write may carry version=1.
export interface ModelUpgradePolicy {
  enabled: boolean;
  levels: { entryCount: number; model: string }[];
}

export interface ExecutorLaunchConfig {
  modelUpgradePolicy?: ModelUpgradePolicy | null;
  model: string | null;
  reasoningEffort: string | null;
  contextWindow: string | null;
  memoryMode: string | null;
  maxConcurrentDispatches?: number | null;
  runtimeVersion?: string | null;
  runtimeVersionPinned?: boolean | null;
  workspaceRoot?: string | null;
  daemonName?: string | null;
  debug?: boolean | null;
  version: number;
}

export interface UpdateExecutorLaunchConfigRequest {
  modelUpgradePolicy?: ModelUpgradePolicy | null;
  // Only needed for recovery writes of legacy executors missing a type (clientKind NULL/blank): persisted together with the startup config;
  // for executors that already have a type, the backend only accepts the same value (a different value is rejected), so a normal executor's type is never overwritten.
  clientKind?: string;
  model?: string | null;
  reasoningEffort?: string | null;
  contextWindow?: string | null;
  memoryMode?: string | null;
  maxConcurrentDispatches?: number | null;
  version: number;
}

export async function listExecutors(agentId?: number, squadIds?: number[]): Promise<ExecutorVO[]> {
  // Only GET /api/executors accepts squadIds; the per-agent endpoint takes no squad parameter, so
  // ExecutorListPage.visibleExecutors narrows those rows client side.
  if (agentId) {
    const resp = await apiClient.get<ExecutorVO[]>(`/api/agents/${agentId}/executors`);
    return resp.data;
  }
  const resp = await apiClient.get<ExecutorVO[]>('/api/executors', {
    params: { squadIds: csvParam(squadIds) },
  });
  return resp.data;
}

export async function getExecutorModelCatalog(provider: ExecutorModelCatalogProvider): Promise<ExecutorModelCatalog> {
  const resp = await apiClient.get<ExecutorModelCatalog>(`/api/executor-model-catalogs/${provider}`);
  return resp.data;
}

export async function createExecutor(agentId: number, params: CreateExecutorRequest): Promise<IssuedExecutorVO> {
  const resp = await apiClient.post<IssuedExecutorVO>(`/api/agents/${agentId}/executors`, params);
  return resp.data;
}

export async function getExecutorToken(id: number): Promise<string> {
  const resp = await apiClient.get<string>(`/api/executors/${id}/token`);
  return resp.data;
}

export async function getExecutorLaunchConfig(id: number): Promise<ExecutorLaunchConfig> {
  const resp = await apiClient.get<ExecutorLaunchConfig>(`/api/executors/${id}/launch-config`);
  return resp.data;
}

export async function updateExecutorLaunchConfig(
  id: number,
  body: UpdateExecutorLaunchConfigRequest,
): Promise<ExecutorLaunchConfig> {
  const resp = await apiClient.put<ExecutorLaunchConfig>(`/api/executors/${id}/launch-config`, body);
  return resp.data;
}

export async function saveExecutorLaunchCommand(id: number, command: string, version: number): Promise<ExecutorLaunchConfig> {
  const resp = await apiClient.put<ExecutorLaunchConfig>(`/api/executors/${id}/launch-command`, { command, version });
  return resp.data;
}

export type ExecutorRestartMode = 'WHEN_IDLE' | 'FORCE';

export async function applyExecutorLaunchCommand(id: number, version: number, restartMode: ExecutorRestartMode): Promise<ExecutorVO['restart']> {
  const resp = await apiClient.post<ExecutorVO['restart']>(`/api/executors/${id}/launch-command/apply`, { version, restartMode });
  return resp.data;
}

// Command generation only accepts output-format options: launch values always come from the database config; the frontend no longer assembles the command itself.
export type StartupOs = 'posix' | 'windows';
export type DebugShell = 'bash' | 'powershell';

export interface ExecutorLaunchCommandRequest {
  os?: StartupOs;
  debug?: boolean;
  shell?: DebugShell;
}

export interface ExecutorLaunchCommandVO {
  executorId: number;
  clientKind: string;
  provider: string;
  memoryMode: string;
  maxConcurrentDispatches?: number;
  model: string | null;
  reasoningEffort: string | null;
  contextWindow: string | null;
  wsUrl: string;
  runtimeVersion: string;
  os: StartupOs;
  debug: boolean;
  shell: DebugShell | null;
  command: string;
}

export async function buildExecutorLaunchCommand(
  id: number,
  body: ExecutorLaunchCommandRequest = {},
): Promise<ExecutorLaunchCommandVO> {
  const resp = await apiClient.post<ExecutorLaunchCommandVO>(`/api/executors/${id}/launch-command`, body);
  return resp.data;
}

export async function previewExecutorLaunchCommand(
  id: number,
  body: ExecutorLaunchCommandRequest & { config: UpdateExecutorLaunchConfigRequest },
): Promise<ExecutorLaunchCommandVO> {
  const resp = await apiClient.post<ExecutorLaunchCommandVO>(`/api/executors/${id}/launch-command/preview`, body);
  return resp.data;
}

export async function deleteExecutor(id: number): Promise<void> {
  await apiClient.delete(`/api/executors/${id}`);
}

export async function restartExecutor(id: number, update = false): Promise<ExecutorVO['restart']> {
  const resp = await apiClient.post<ExecutorVO['restart']>(`/api/executors/${id}/restart`, { update });
  return resp.data;
}

// One-click update of a single executor: the target version is determined by the server's platform-wide config; the caller passes no version.
export async function updateExecutor(id: number): Promise<ExecutorUpdateVO> {
  const resp = await apiClient.post<ExecutorUpdateVO>(`/api/executors/${id}/update`);
  return resp.data;
}

// One-click update-all: squadIds matches the list page's current filter, so "all" means the executors the operator can currently see.
// Skipped executors are not errors; they are echoed in the result together with the reason.
export async function updateAllExecutors(squadIds?: number[]): Promise<ExecutorUpdateAllResultVO> {
  const resp = await apiClient.post<ExecutorUpdateAllResultVO>('/api/executors/update-all', null, {
    params: { squadIds: csvParam(squadIds) },
  });
  return resp.data;
}

// Read the platform-wide automatic upgrade switch. Any logged-in user can read it; the panel shows the current status to everyone.
// The switch itself is a deployment config in the server's application.yml (enabled by default); there is no write endpoint.
export async function getRuntimeAutoUpdate(): Promise<RuntimeAutoUpdateVO> {
  const resp = await apiClient.get<RuntimeAutoUpdateVO>('/api/platform/runtime-auto-update');
  return resp.data;
}

export async function getModelUpgradePolicy(id: number): Promise<ExecutorLaunchConfig> {
  const resp = await apiClient.get<ExecutorLaunchConfig>(`/api/executors/${id}/model-upgrade-policy`);
  return resp.data;
}

export async function updateModelUpgradePolicy(id: number, policy: ModelUpgradePolicy, version: number): Promise<ExecutorLaunchConfig> {
  const resp = await apiClient.put<ExecutorLaunchConfig>(`/api/executors/${id}/model-upgrade-policy`, { modelUpgradePolicy: policy, version });
  return resp.data;
}
