import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '../src/shared/api/client';
import { useAuthStore } from '../src/shared/auth/store';
import { AppearanceProvider } from '../src/shared/theme/AppearanceProvider';
import { LocaleProvider } from '../src/shared/i18n/LocaleProvider';
import { WorkitemClarificationPanel } from '../src/features/workitem/clarification/WorkitemClarificationPanel';
import { readClarificationPrefill, writeClarificationPrefill } from '../src/features/workitem/clarification/prefill';

/**
 * Real-browser fixture for work item 56281 "fix: cannot select the requirement clarification agent after @ in a comment".
 * A single Panel harness: mounts WorkitemClarificationPanel and mocks every panel API with an axios adapter.
 * Coverage:
 *  - Empty/non-empty delivery progress both go through the unified "squad → member" selector; agents without an SDLC binding remain selectable,
 *    and the create request carries the correct agentId (AC1/AC2/AC3);
 *  - Local-memory prefill auto-selects (AC4); URL conversation/agent restore and its priority (AC5/AC6);
 *  - Manual selection wins over a late URL restore (AC6); PROCESSING polling does not overwrite the conversation/selection/draft (AC7);
 *  - Switching squads clears the agent; selecting only a squad does not create (AC3/AC8); bounded retries on failure, no request storms (AC9);
 *  - zh-CN/en-US i18n copy (AC9).
 * Per-page init is injected via localStorage('aw.squadselect.init') (addInitScript runs before modules),
 * guaranteeing the restore source/prefill/failure switches are readable "on the mount frame", matching real URL-restore timing.
 */

interface InitBlob {
  prefill?: { squadId: number; agentId: number } | null;
  restore?: { agentId?: number | null; conversationId?: number | null };
  conversations?: Record<string, Array<Record<string, unknown>>>;
  holdDetails?: number[];
  failListAgents?: number[];
  /** Server-side "latest conversation" (work item 57463): absent/null = the work item has no conversation; 'fail' = the query failed; object = a hit. */
  latest?: { id: number; agentId: number } | null | 'fail';
  /** Hold the /latest response until releaseLatest() lets it through: used to assert the loading state and late results. */
  holdLatest?: boolean;
}

const WORKITEM = '200';

const INIT: InitBlob = (() => {
  try {
    const raw = localStorage.getItem('aw.squadselect.init');
    return raw ? JSON.parse(raw) as InitBlob : {};
  } catch {
    return {};
  }
})();

const SQUADS = [
  { id: 21, name: 'Clarification squad', description: 'Requirement clarification', memberCount: 2, gmtCreate: '2026-01-01T00:00:00' },
  { id: 22, name: 'Delivery squad', description: 'Delivery', memberCount: 1, gmtCreate: '2026-01-01T00:00:00' },
];

/** 77 is the "requirement clarification agent without an SDLC binding": it is in no delivery progress yet must remain selectable (work item 56281). */
const MEMBERS: Record<number, Array<Record<string, unknown>>> = {
  21: [
    { agentId: 77, agentName: 'Requirement clarification specialist', roleCode: '', sdlcId: null },
    { agentId: 78, agentName: 'AW_FS_DEV-B', roleCode: 'AW_FS_DEV', sdlcId: 5 },
  ],
  22: [
    { agentId: 79, agentName: 'AW_MERGE_RELEASE_DEPLOY', roleCode: 'AW_MERGE_RELEASE_DEPLOY', sdlcId: 3 },
  ],
};

function agentNameOf(agentId: number): string {
  for (const list of Object.values(MEMBERS)) {
    const hit = list.find((m) => m.agentId === agentId);
    if (hit) return String(hit.agentName);
  }
  return `Agent-${agentId}`;
}

function convPayload(
  id: number,
  agentId: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    agentId,
    agentName: agentNameOf(agentId),
    channelConversationId: `ch-${id}`,
    status: 'ACTIVE',
    executorOnline: true,
    streamingSupported: true,
    cancelSupported: false,
    acpInteractionSupported: true,
    cliSessionRef: null,
    processingStatus: null,
    processingTurnId: null,
    pendingElicitations: [],
    lastTurnAt: null,
    gmtCreate: '2026-01-01T00:00:00',
    availableCommands: null,
    turns: [],
    ...overrides,
  };
}

const conversationsByAgent: Record<number, Array<Record<string, unknown>>> = {};
for (const [agentKey, items] of Object.entries(INIT.conversations ?? {})) {
  const agentId = Number(agentKey);
  conversationsByAgent[agentId] = (items ?? []).map(
    (item) => convPayload(Number(item.id), agentId, item),
  );
}

const detailOverrides: Record<number, Record<string, unknown>> = {};
const heldDetailIds = new Set<number>(INIT.holdDetails ?? []);
const holdResolvers: Record<number, (() => void) | null> = {};

let failListAgents = new Set<number>(INIT.failListAgents ?? []);
let failMemberSquads = new Set<number>();
let createdConvSeq = 0;
let latestCalls = 0;
let latestReleased = !INIT.holdLatest;
let latestResolver: (() => void) | null = null;

const listCalls: number[] = [];
const createCalls: Array<{ agentId: number }> = [];
const listAttempts: Record<number, number> = {};
const memberAttempts: Record<number, number> = {};
const detailGets: Record<number, number> = {};
let squadListCalls = 0;
let confirmedCount = 0;
const contextChanges: Array<Record<string, unknown>> = [];

function findConv(id: number): Record<string, unknown> | null {
  for (const list of Object.values(conversationsByAgent)) {
    const hit = list.find((c) => c.id === id);
    if (hit) return hit;
  }
  return null;
}

function detailSnapshot(id: number): Record<string, unknown> {
  const base = findConv(id);
  if (!base) return convPayload(id, 0);
  return {
    ...base,
    pendingElicitations: [...((base.pendingElicitations as unknown[]) ?? [])],
    ...(detailOverrides[id] ?? {}),
  };
}

function listSnapshot(conv: Record<string, unknown>): Record<string, unknown> {
  return { ...conv, pendingElicitations: [...((conv.pendingElicitations as unknown[]) ?? [])] };
}

/** Server-side "most recently active" ordering basis: last_turn_at first, gmt_create as the fallback for null values, ties broken by id descending. */
function lastActiveAt(conv: Record<string, unknown>): string {
  const raw = conv.lastTurnAt ?? conv.gmtCreate;
  return raw == null ? '' : String(raw);
}

function sortedList(agentId: number): Array<Record<string, unknown>> {
  return (conversationsByAgent[agentId] ?? [])
    .map(listSnapshot)
    .sort((a, b) => {
      const byTime = lastActiveAt(b).localeCompare(lastActiveAt(a));
      return byTime !== 0 ? byTime : Number(b.id) - Number(a.id);
    });
}

/** "Work item's latest conversation": absent/null means the work item has no conversation at all. */
function latestSnapshot(): Record<string, unknown> | null {
  const spec = INIT.latest;
  if (!spec || spec === 'fail') return null;
  const existing = findConv(spec.id);
  return listSnapshot(existing ?? convPayload(spec.id, spec.agentId));
}

// Consistent with the client.ts response-interceptor contract: the adapter returns the {success,code,...} envelope and the interceptor unwraps data.
apiClient.defaults.adapter = async (config) => {
  const url = (config.url || '').split('?')[0];
  const method = (config.method || 'get').toLowerCase();
  const ok = (data: unknown) => Promise.resolve({
    data: { success: true, code: '0', message: '', traceId: null, data },
    status: 200, statusText: 'OK', headers: {}, config,
  });
  const fail = () => Promise.reject(new Error(`simulated failure for ${method.toUpperCase()} ${url}`));

  if (url === '/api/users/me/settings/clarification_send_mode') {
    return ok({ key: 'clarification_send_mode', valueJson: null });
  }
  if (url === '/api/squads') {
    squadListCalls += 1;
    return ok({ list: SQUADS, total: SQUADS.length, pageNum: 1, pageSize: 100 });
  }
  const members = url.match(/^\/api\/squads\/(\d+)\/members$/);
  if (method === 'get' && members) {
    const squadId = Number(members[1]);
    memberAttempts[squadId] = (memberAttempts[squadId] ?? 0) + 1;
    if (failMemberSquads.has(squadId)) return fail();
    return ok(MEMBERS[squadId] ?? []);
  }
  if (url === `/api/workitems/${WORKITEM}/clarification-conversations/latest` && method === 'get') {
    latestCalls += 1;
    if (INIT.latest === 'fail') return fail();
    const respond = () => ok(latestSnapshot());
    if (!latestReleased) {
      return new Promise((resolve) => {
        latestResolver = () => resolve(respond());
      });
    }
    return respond();
  }
  if (url === `/api/workitems/${WORKITEM}/clarification-conversations`) {
    if (method === 'get') {
      const agentId = Number((config.params as Record<string, unknown> | undefined)?.agentId);
      listCalls.push(agentId);
      listAttempts[agentId] = (listAttempts[agentId] ?? 0) + 1;
      if (failListAgents.has(agentId)) return fail();
      return ok(sortedList(agentId));
    }
    if (method === 'post') {
      const body = JSON.parse(String(config.data)) as { agentId: number };
      createCalls.push({ agentId: body.agentId });
      const conv = convPayload(++createdConvSeq, body.agentId);
      const list = conversationsByAgent[body.agentId] ?? (conversationsByAgent[body.agentId] = []);
      list.push(conv);
      return ok(listSnapshot(conv));
    }
  }
  const detail = url.match(new RegExp(`^/api/workitems/${WORKITEM}/clarification-conversations/(\\d+)$`));
  if (method === 'get' && detail) {
    const id = Number(detail[1]);
    detailGets[id] = (detailGets[id] ?? 0) + 1;
    if (heldDetailIds.has(id)) {
      return new Promise((resolve) => {
        holdResolvers[id] = () => resolve(ok(detailSnapshot(id)));
      });
    }
    return ok(detailSnapshot(id));
  }
  if (new RegExp(`^/api/workitems/${WORKITEM}/clarification-conversations/\\d+/turns$`).test(url)
      && method === 'post') {
    return ok(null);
  }
  if (new RegExp(`^/api/workitems/${WORKITEM}/clarification-conversations/\\d+/turns/\\d+/cancel$`).test(url)) {
    return ok(null);
  }
  if (new RegExp(`^/api/workitems/${WORKITEM}/clarification-conversations/\\d+/commands/refresh$`).test(url)) {
    return ok(null);
  }
  if (new RegExp(`^/api/workitems/${WORKITEM}/clarification-conversations/\\d+/turns/\\d+/events$`).test(url)) {
    return ok([]);
  }
  return Promise.reject(new Error(`unhandled ${method.toUpperCase()} ${url}`));
};

interface RestoreSpec {
  agentId: number | null;
  conversationId: number | null;
}

function SquadPanelHarness() {
  const [fullscreen, setFullscreen] = useState(false);
  const clientRef = useRef<QueryClient | null>(null);
  if (!clientRef.current) {
    clientRef.current = new QueryClient({
      // Count-based assertions rely on determinism: disable window-focus refetching and default retries; the panel's own
      // clarificationQueryRetry (bounded, 2 retries) is a query-level option and is unaffected by this default.
      defaultOptions: {
        queries: { retry: false, refetchOnWindowFocus: false },
        mutations: { retry: false },
      },
    });
  }
  const restore: RestoreSpec = {
    agentId: INIT.restore?.agentId ?? null,
    conversationId: INIT.restore?.conversationId ?? null,
  };
  window.__clarifySquadPanel = {
    setFullscreen,
    dbg: () => ({
      listCalls: [...listCalls],
      createCalls: [...createCalls],
      listAttempts: { ...listAttempts },
      memberAttempts: { ...memberAttempts },
      detailGets: { ...detailGets },
      squadListCalls,
      confirmedCount,
      contextChanges: [...contextChanges],
      prefill: readClarificationPrefill(WORKITEM),
      latestCalls,
    }),
    failListFor: (agentIds: number[] | null) => { failListAgents = new Set(agentIds ?? []); },
    failMembersFor: (squadIds: number[] | null) => { failMemberSquads = new Set(squadIds ?? []); },
    setDetail: (id: number, patch: Record<string, unknown>) => {
      detailOverrides[id] = { ...(detailOverrides[id] ?? {}), ...patch };
    },
    releaseDetail: (id: number) => {
      heldDetailIds.delete(id);
      const release = holdResolvers[id];
      if (release) {
        holdResolvers[id] = null;
        release();
      }
    },
    releaseLatest: () => {
      latestReleased = true;
      const release = latestResolver;
      latestResolver = null;
      release?.();
    },
  };
  return (
    <QueryClientProvider client={clientRef.current}>
      <WorkitemClarificationPanel
        workitemId={WORKITEM}
        initialAgentId={restore.agentId}
        initialConversationId={restore.conversationId}
        fullscreen={fullscreen}
        onAgentConfirmed={() => { confirmedCount += 1; }}
        onContextChange={(ctx) => { contextChanges.push({ ...ctx }); }}
      />
    </QueryClientProvider>
  );
}

if (INIT.prefill) {
  writeClarificationPrefill(WORKITEM, INIT.prefill);
}

useAuthStore.getState().setUser({ id: 7, username: 'owner', nickname: 'Owner', email: '' });
useAuthStore.getState().setCurrentWorkspace({ id: 1, name: 'Project', description: '' }, 'ADMIN');

createRoot(document.getElementById('root')!).render(
  <LocaleProvider>
    <AppearanceProvider accent="#f97316">
      <MemoryRouter initialEntries={[`/workitems/${WORKITEM}`]}>
        <div id="squad-selection-harness" style={{ padding: 8, height: 720 }}>
          <SquadPanelHarness />
        </div>
      </MemoryRouter>
    </AppearanceProvider>
  </LocaleProvider>,
);

declare global {
  interface Window {
    __clarifySquadPanel?: {
      setFullscreen: (value: boolean) => void;
      dbg: () => {
        listCalls: number[];
        createCalls: Array<{ agentId: number }>;
        listAttempts: Record<number, number>;
        memberAttempts: Record<number, number>;
        detailGets: Record<number, number>;
        squadListCalls: number;
        confirmedCount: number;
        contextChanges: Array<Record<string, unknown>>;
        prefill: { squadId: number; agentId: number; updatedAt: number } | null;
        latestCalls: number;
      };
      failListFor: (agentIds: number[] | null) => void;
      failMembersFor: (squadIds: number[] | null) => void;
      setDetail: (id: number, patch: Record<string, unknown>) => void;
      releaseDetail: (id: number) => void;
      releaseLatest: () => void;
    };
  }
}
