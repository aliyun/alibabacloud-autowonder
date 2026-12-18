import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { useAuthStore } from '@/shared/auth/store';
import { createUuidV4 } from '@/shared/lib/uuid';

export interface TemplateRef { templateKey: string; templateVersion: number }
export interface ListenerProperty {
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean';
  description?: string;
  required: boolean;
  primaryKey: boolean;
}
export interface ListenerEvent {
  key: string;
  name: string;
  description?: string;
  stop: boolean;
}
export interface ListenerDefinition {
  name: string;
  description?: string;
  objectName?: string;
  defaultIntervalSeconds: number;
  maxConcurrency: number;
  properties: ListenerProperty[];
  context: string[];
  events: ListenerEvent[];
  script: string;
}
export interface ListenerTemplate extends TemplateRef {
  definition: ListenerDefinition;
  deployed: boolean;
  ready: boolean;
}
export interface ObservedEvent { type: string; id: string; summary?: string }
export interface Preview {
  complete: boolean;
  errorCode?: string;
  events: ObservedEvent[];
  observedAt?: string | number;
  durationMs?: number;
  trialId?: string;
}
export type ListenerRoute =
  | { action: 'notify' | 'comment' | 'record' | 'complete' }
  | { action: 'handoff'; agentRef: string; sdlcRef: string };
export interface ListenerBinding {
  templateRef: TemplateRef;
  onEvent: Record<string, ListenerRoute>;
}
export interface ListenerStepFields { listenerBindings?: ListenerBinding[] }
export type ParametersMap = Record<string, string | number | boolean>;
export interface ContextField { key: string; type: string }
export interface EventHistory extends ObservedEvent {
  action: ListenerRoute['action'];
  status: string;
  createdAt: number;
  finishedAt?: number;
  reason?: string;
  actionError?: string;
  downstreamDispatchId?: string | number;
}
export type ControlAction = 'check_now' | 'pause' | 'resume' | 'stop';
export interface ListenerRun extends TemplateRef {
  listenerRunId: string;
  workitemId: number | string;
  state: string;
  stateVersion: number;
  queryState: string;
  reason?: string;
  round: number;
  target?: ParametersMap;
  registeredAt?: number;
  registrationResult?: string;
  stepCompletedAt?: number;
  lastCheckAt?: number;
  stoppedAt?: number;
  nextActionAt?: number;
  pendingEventCount?: number;
  actionReason?: string;
  actionError?: string;
  lastEventCount?: number;
  durationMs?: number;
  lastResult?: { events: ObservedEvent[] };
  events?: EventHistory[];
  lastSuccessAt?: number;
  nextCheckAt?: number;
  lastError?: string;
  lastActionId?: string;
  downstreamDispatchId?: number | string;
  availableActions?: ControlAction[];
  pendingAction?: boolean;
  receipt?: string;
}
interface Page<T> { items: T[]; nextCursor?: string }
interface ControlResult { accepted?: boolean; code?: string; confirmationRef?: string }
export interface PreviewRequest {
  templateKey: string;
  definition: ListenerDefinition;
  parameters: ParametersMap;
}

async function post<T>(operation: string, args: object): Promise<T> {
  return (await apiClient.post<T>(`/api/listeners/${operation}`, args)).data;
}

async function catalog<T>(operation: string) {
  const items: T[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const page: Page<T> = await post(operation, { cursor, limit: 100 });
    items.push(...page.items);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

export function useListenerCapability() {
  const workspaceId = useAuthStore(state => state.currentWorkspace?.id);
  const query = useQuery({
    queryKey: ['capabilities', 'listeners', workspaceId],
    queryFn: async () => (await apiClient.get<{ available: boolean }>('/api/listeners/capabilities')).data,
    staleTime: 60_000, retry: false,
  });
  return query.data?.available === true;
}

export function useTemplates(enabled = true) {
  const workspaceId = useAuthStore(state => state.currentWorkspace?.id);
  return useQuery({
    queryKey: ['listener-templates', workspaceId],
    enabled, queryFn: () => catalog<ListenerTemplate>('list_listener_templates'),
  });
}

export async function listContext() {
  return (await post<{ items: ContextField[] }>('list_listener_context', {})).items;
}
export const previewListener = (args: PreviewRequest) => post<Preview>('preview_listener', args);
export const registerTemplate = (args: {
  templateKey: string; expectedVersion: number; definition: ListenerDefinition; trialId: string; idempotencyKey: string;
}) => post<ListenerTemplate>('register_listener_template', args);
export const deployTemplate = (args: TemplateRef & { idempotencyKey: string }) =>
  post<ListenerTemplate>('deploy_listener_template', args);
export const listRuns = (workitemId: string | undefined, queryState?: string, cursor?: string) =>
  post<Page<ListenerRun>>('list_listener_runs', {
    scope: workitemId ? 'workitem' : 'workspace', workitemId, queryState, cursor, limit: 20,
  });
export const getRun = (listenerRunId: string) => post<ListenerRun>('get_listener_run', { listenerRunId });
export const controlRun = ({ listenerRunId, stateVersion }: ListenerRun, action: ControlAction, reason: string, confirmationRef?: string) =>
  post<ControlResult>('control_listener_run', {
    listenerRunId, action, reason, expectedVersion: stateVersion, confirmationRef, idempotencyKey: createUuidV4(),
  });
