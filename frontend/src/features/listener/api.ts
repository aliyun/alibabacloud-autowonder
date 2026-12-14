import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';
import { useAuthStore } from '@/shared/auth/store';
import { createUuidV4 } from '@/shared/lib/uuid';

export type ListenerMode = 'continuous' | 'wait';
export interface TemplateRef { templateKey: string; templateVersion: number }
export interface SourceRef { key: string; version: number; kind: 'connector' | 'executor' | 'script' }
export interface ParameterSchema {
  type: 'object';
  properties: Record<string, { type: string; description?: string }>;
  required?: string[];
  additionalProperties?: boolean;
}
export const fieldNames = ['state', 'items', 'id', 'revision', 'changedAt', 'itemState', 'summary'] as const;
export type FieldMap = Partial<Record<typeof fieldNames[number], string>>;
export interface ListenerSource {
  sourceRef: SourceRef;
  name: string;
  parameterSchema: ParameterSchema;
  fieldMap?: FieldMap;
  modes?: ListenerMode[];
  supportsRegistration?: boolean;
  supportsRevision?: boolean;
  sample?: Record<string, unknown>;
}
export interface ListenerEvent {
  key: string;
  name: string;
  when: { field: 'state' | 'item.state'; op: 'eq'; value: string };
}
export interface ListenerDefinition {
  name: string;
  description?: string;
  mode: ListenerMode;
  defaultIntervalSeconds: number;
  maxConcurrency: number;
  sourceRef: SourceRef;
  parameterSchema: ParameterSchema;
  fieldMap: FieldMap;
  startBoundary?: 'registration' | 'snapshot';
  trackRevision?: boolean;
  events: ListenerEvent[];
}
export interface ListenerTemplate extends TemplateRef { definition: ListenerDefinition }
export interface Preview {
  complete: boolean;
  errorCode?: string;
  events?: { key: string; id?: string; summary?: string }[];
  excluded?: { id: string; reason: string; state?: string }[];
  observedAt?: string;
}
export type ListenerRoute =
  | { action: 'notify' | 'comment' | 'stop_target' | 'continue' | 'request_human_review' }
  | { action: 'return'; stepCode: string }
  | { action: 'handoff'; agentRef: string; sdlcRef: string; instruction: string; busyPolicy: 'coalesce' };
interface Binding {
  templateRef: TemplateRef;
  parameterBindings: Record<string, { field: string }>;
  pollIntervalSeconds: number;
  onEvent: Record<string, ListenerRoute>;
}
export interface ListenerBinding extends Binding {
  bindingKey: string;
  targets: { from: 'evidence'; key: string; each: boolean; keyFields: string[] };
}
export interface ListenerConfig extends Binding {
  target: { from: 'previous_evidence'; key: string };
  onTimeout: { action: 'request_human_review' };
}
export interface ListenerStepFields {
  listenerBindings?: ListenerBinding[];
  listenerConfig?: ListenerConfig | null;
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
  target?: Record<string, string | number>;
  lastSuccessAt?: number;
  nextCheckAt?: number;
  lastError?: string;
  lastActionId?: string;
  downstreamDispatchId?: number | string;
  availableActions?: ControlAction[];
  pendingAction?: boolean;
  deadline?: number;
  receipt?: string;
}
interface Page<T> { items: T[]; nextCursor?: string }
interface ControlResult { accepted?: boolean; code?: string; confirmationRef?: string }
interface PreviewRequest {
  templateKey: string;
  definition: ListenerDefinition;
  parameters: Record<string, unknown>;
  mode: 'sample' | 'live_readonly';
  sample?: Record<string, unknown>;
  registeredAt?: string;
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

export function useTemplates() {
  const workspaceId = useAuthStore(state => state.currentWorkspace?.id);
  return useQuery({
    queryKey: ['listener-templates', workspaceId],
    queryFn: () => catalog<ListenerTemplate>('list_listener_templates'),
  });
}

export const listSources = () => catalog<ListenerSource>('list_listener_sources');
export const getTemplate = ({ templateKey, templateVersion }: TemplateRef) =>
  post<ListenerTemplate>('get_listener_template', { templateKey, templateVersion });
export const previewListener = (args: PreviewRequest) => post<Preview>('preview_listener', args);
export const registerTemplate = (args: { templateKey: string; expectedVersion: number; definition: ListenerDefinition; idempotencyKey: string }) =>
  post<TemplateRef>('register_listener_template', args);
export const listRuns = (workitemId: string | undefined, queryState?: string, cursor?: string) =>
  post<Page<ListenerRun>>('list_listener_runs', {
    scope: workitemId ? 'workitem' : 'workspace', workitemId, queryState, cursor, limit: 20,
  });
export const getRun = (listenerRunId: string) => post<ListenerRun>('get_listener_run', { listenerRunId });
export const controlRun = ({ listenerRunId, stateVersion }: ListenerRun, action: ControlAction, reason: string, confirmationRef?: string) =>
  post<ControlResult>('control_listener_run', {
    listenerRunId, action, reason, expectedVersion: stateVersion, confirmationRef, idempotencyKey: createUuidV4(),
  });
