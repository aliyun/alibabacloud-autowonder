# Scheduler ↔ client executor interaction protocol overview

> This document fully describes the data interaction paths, data formats, signals and interfaces, and the meaning of every action between `auto-wonder` (server / scheduler) and `auto-wonder-client-runtime` (client daemon / executor). Includes sequence diagrams, state machines, and core workflow diagrams.
>
> Corresponding implementation: the current `auto-wonder` server and `auto-wonder-client-runtime` client.

---

## 0. Terms and roles

| Role | Location | Responsibility |
|---|---|---|
| **Scheduler** | Server `auto-wonder` | Packages tasks, selects executors, dispatches, drives the SDLC to schedule the next leg |
| **Executor** | Client daemon | Connects with token identity, launches the local CLI agent, executes per the SDLC, reports back |
| **Work item** | Server | Carrier of requirements/bugs/tasks, with an SDLC and current step |
| **Scheduled task Run** | Server | One instance of a 7×24 scheduled task; uses the same dispatch protocol but isolated by `source_type=SCHEDULED_TASK_RUN` |
| **Dispatch** | Server table `dispatch` | A record of "handing a certain step of a work item to a certain executor of a certain agent" |
| **Task Package** | OSS zip | Snapshot of identity/skills/memory/sdlc/teammate roster/previous-round artifacts |
| **Agent** | Server | A role-based AI worker, possibly with multiple online executors |

Key infrastructure:
- **WebSocket** `/ws/executor` — the **only bidirectional channel** between server and executor (dispatch + report-back).
- **Redis** — executor online table / routing table / agent→executor sets / dispatch locks / cross-node broadcast.
- **OSS** — object storage for task packages and (Phase 2) artifacts; what is dispatched is a **presigned download URL**.

---

## 1. The whole path in one diagram (core workflow)

```
   Human/system                Server auto-wonder (scheduler)                     Redis / OSS            Client daemon (executor)             Local CLI Agent
      │                              │                                          │                          │                            │
      │ Create+assign work item      │                                          │                          │  (starts with executorId   │
      │ to an agent                  │                                          │                          │   +token)                  │
      │─────────────────────────────▶│                                          │  ws://…/ws/executor?exec │◀──────long connection established──────────│
      │                              │  WorkitemAssignedEvent(AFTER_COMMIT)      │  &token →auth→register   │                            │
      │                              │  DispatchAssignmentListener               │  exec:online / agent:execs│                            │
      │                              │  → DispatchService.enqueue → runPending    │                          │                            │
      │                              │    1) Redis dispatch lock (dispatch:lock)  │◀────setIfAbsent──────────│                            │
      │                              │    2) agent online? version?               │                          │                            │
      │                              │    3) ExecutorSelector.select(agentId)     │◀────smembers agent:execs─│                            │
      │                              │    4) PACKAGING: assemble context + zip    │                          │                            │
      │                              │       PackageContextAssembler→TaskPackager │────put zip / presignGet─▶│ OSS                        │
      │                              │    5) DISPATCHED                           │                          │                            │
      │                              │  WsDispatchTransport.dispatch              │                          │                            │
      │                              │   session on this node? direct : Redis bcast│──node:dispatch:broadcast─│                            │
      │                              │            ══════ TASK_DISPATCH ═════════════════════════════════════▶│  dispatch received         │
      │                              │            ◀═════ TASK_ACK ═══════════════════════════════════════════│  acknowledge               │
      │                              │  onAck: DISPATCHED→ACKED                   │                          │  download zip(downloadUrl) │
      │                              │            ◀═════ TASK_PROGRESS ══════════════════════════════════════│◀─unzip/mount capsule───────│
      │                              │  onProgress: ACKED→RUNNING                 │                          │  launch CLI agent, run SDLC ───▶│ scope/implement/test/...   │
      │                              │            ◀═════ TASK_PROGRESS (multiple) ═══════════════════════════│◀─runtime events────────────│
      │                              │                                          │  output: deliverables/patches │◀───────artifacts written─────────────│
      │                              │                                          │  handoff-proposal.json     │                            │
      │                              │            ◀═════ TASK_RESULT ════════════════════════════════════════│  execution finished (success/failure) │
      │                              │  onResult: →SUCCEEDED/FAILED               │                          │                            │
      │                              │  SdlcDriver.onSuccess/onFail → next node    │                          │                            │
      │                              │            ◀═════ TASK_HANDOFF ═══════════════════════════════════════│  handoff: who is next      │
      │                              │  HandoffService: human→stop; agent→record   │                          │                            │
      │                              │                                          │                          │                            │
      │                              │  [Next leg] next step handler=agent, online │                          │                            │
      │                              │  → enqueue+runPending → new TASK_DISPATCH   │─────────────────────────▶│  (may go to another executor) │
      │◀── full-process status to frontend via WS/SSE+pub/sub ─┘                                          │                          │                            │
```

> In one sentence: **work item assignment → build OSS package → push the download URL over WS directly to the executor matching the token → executor downloads/mounts/executes → reports back status, artifacts, and handoff → scheduler schedules the next leg per the SDLC**, looping until the SDLC ends or hands off to a human.

7×24 Runs and work items use exactly the same `TASK_DISPATCH` / `TASK_ACK` / `TASK_RESULT` frames; the runtime adds no fields and needs no upgrade. The server keeps the historical `workitem_id=runId` for storage and client compatibility while recording `source_type=SCHEDULED_TASK_RUN` in the database; therefore work items and Runs with identical numeric IDs never read each other's comments, artifacts, or dispatches.

### 1.1 Impact of the dual-schema rolling release on executors

- **Wire protocol unchanged.** V037's `source_type` and `normalized_idempotency_key` exist only at the server's storage and query boundaries; `TASK_DISPATCH`, `TASK_ACK`, `TASK_PROGRESS`, `TASK_RESULT`, `TASK_HANDOFF`, `ARTIFACT_UPLOADED`, and `HEARTBEAT` add no source fields, and client Runtimes need no coordinated upgrade.
- **Regular work items continuously available.** Compatible binaries use Legacy Mappers on pre-V037; after DDL completes and they restart, they use Source-aware Mappers. During the rolling window with mixed Legacy/Source-aware nodes in the cluster, the three Scheduled switches must stay off, but regular work item dispatch and callbacks continue on the original protocol. New columns' defaults classify Legacy writes as `WORKITEM`.
- **Capability and switches frozen at startup.** A database upgrade does not make running nodes switch Mappers automatically; the Guard also copies `ENABLED`, `SCANNER_ENABLED`, `CLUSTER_READY` at bean construction, with no hot updates. Every schema or switch change requires rolling-restarting every node and verifying per node.
- **Scheduled boundary fails closed.** When the capability is unavailable, request/callback boundaries such as Daemon HTTP callback, WebSocket inbound, MCP, and Realtime throw `30006` and do not access Scheduled Mappers; regular work item ACK/Progress/Result/comments/Artifact are unaffected. Scanner and Run compensation are background tasks; they do not return `30006` to clients but no-op before Redis/DAO. Executors must not downgrade rejected Scheduled callbacks into work item retries.
- **External cluster attestation.** The release platform must use the orchestration platform's complete serving UID inventory to save per-node capability responses and `V037_READY/SOURCE_AWARE` logs/metrics, with counts matching expected ready replicas; load-balancer sampling and single-node inference do not constitute attestation. Freeze scaling/replacement from collection to activation, otherwise re-verify the full inventory.
- **Atomic cluster activation.** All three environment variables default to `false`. Before rolling out enabled+attestation, freeze only the independently routable Scheduled UI and create/update/enable/run-now HTTP entry points; the shared Daemon, generic MCP tools, and executor WebSocket cannot be claimed to be gateway-filterable by source — they and dispatch credentials are resolved server-side by persisted source. Under the write freeze, machine-verify and archive that Task, Run, Scheduled Dispatch/comment/Artifact/Guidance data are all 0; after all serving nodes verify `available=true`, run the zero-data gate again before lifting the barrier. There are no Scheduled dispatch credentials/callbacks before the first manual Run; the internal Run executes only after the write-entry/UI barrier is lifted atomically. If any node or the zero-data gate fails, keep the barrier; if data already exists, mixed-node activation and the no-data fast rollback are forbidden. The Scanner is published as true separately, last.
- **Safe shutdown.** First block new Tasks/Runs, publish Scanner false and restart/verify all nodes, while keeping enabled and attestation true and keeping shared callbacks, generic MCP access, and existing Scheduled dispatch credentials available so callbacks and compensation can finish. The shutdown gate must separately prove: no non-terminal Scheduled Runs; no non-terminal `SCHEDULED_TASK_RUN` Dispatches (terminal states only `SUCCEEDED/FAILED/TIMEOUT/CANCELED`); no `QUEUED/DELIVERED` Scheduled Guidance/Delivery; release-platform executor callback, durable outbox, and transport pending all 0. All SQL, platform raw responses, and counts must be machine-asserted and archived; Run terminal states alone or an application gauge of 0 is insufficient. Only after everything passes revoke the drained Runs' Scheduled credentials/source-bound access and publish enabled false; before attestation false, rerun the full gate set with a new attempt. Shared generic MCP tools and MCP/WS/Daemon transports stay open for work items throughout; no fictional Scheduled-specific MCP tools are published or revoked. Every switch change restarts/verifies all nodes. An emergency simultaneous shutdown strands Runs; recover callbacks/compensation with source-aware-compatible binaries and `scanner=false, enabled=true, cluster-ready=true`, then reconcile to closure.
- **Binary rollback boundary.** While no Scheduled data has been produced, rollback is only allowed to old versions verified compatible with the additive DDL; once any Scheduled Task/Run/Dispatch/comment/Artifact/Guidance exists, pre-source-type binaries are permanently forbidden and only source-aware-compatible binaries may be used.
- **Active-count evidence.** With the capability off, `scheduled_task_active_runs` safely returns 0 without querying DAOs; this cannot prove the database is drained. Callbacks/compensation must complete while enabled and attestation are still true, with Run, Dispatch, and Guidance database counts plus platform callback/outbox/transport counts as the final shutdown gate.

---

## 2. Component map

### Server (scheduling side)
```
workitem.WorkitemService ──assign──▶ WorkitemAssignedEvent
                                        │ AFTER_COMMIT
                              dispatch.DispatchAssignmentListener
                                        │
                              dispatch.DispatchService  ── enqueue / runPending / onAck / onProgress / onResult / onTimeout
                                        ├── dispatch.ExecutorSelector      (reads Redis agent:execs to select an online executor)
                                        ├── dispatch.PackageContextAssembler (freezes context: identity/skills/memory/sdlc/roster/teammate artifacts)
                                        ├── taskpackage.TaskPackager        (serialize→zip→OSS→presign)
                                        ├── dispatch.DispatchTransport      → websocket.WsDispatchTransport (dispatch)
                                        ├── dispatch.SdlcDriver             (decides next node: NEXT/GOTO/RETRY/HANDOFF_HUMAN/END)
                                        └── dispatch.HandoffService         (human→stop scheduling; agent→record)
websocket.ExecutorWsEndpoint (/ws/executor)  ── onOpen auth → SessionRegistry + PresenceManager(Redis)
websocket.InboundFrameRouter                 ── routes inbound frames → DispatchService / HandoffService / ArtifactService / PresenceManager
```

### Client (execution side)
```
cmd/autowonder-daemon/main.go
   └─ runWsLoop ─ dial(wsclient.Conn) ─ serveWsConn(heartbeat + read loop + ctx cleanup)
        └─ handleWsDispatch: TASK_ACK → executeAssignment → TASK_RESULT → sendWsHandoff
daemon/wsclient/  ── Conn(dial/read/send) · frame codec · AssignmentFromDispatch · HandoffFrameFromFile
runtime/  ── download/verify/mount capsule · engine executes SDLC · artifacts/handoff/learning outputs  (unchanged this round)
providers/ ── claude/codex/... local CLI agent backends                                                 (unchanged this round)
```

---

## 3. Connection and authentication (session establishment)

**Interface**: `GET ws://<server>/ws/executor?executorId=<id>&token=<plainToken>` (`websocket/ExecutorWsEndpoint.java`)

```
Executor daemon                         Server ExecutorWsEndpoint                Redis
     │  Dial ?executorId&token            │                                     │
     │───────────────────────────────────▶│ onOpen                              │
     │                                     │ ExecutorWsAuthenticator.authenticate│
     │                                     │   verify token vs ExecutorDO.tokenRef│
     │                                     │ success→bind executorId/agentId/tenantId│
     │                                     │ SessionRegistry.register            │
     │                                     │ PresenceManager.register ───────────▶ SET exec:online:{id}=node  TTL90s
     │                                     │                                     │ SET exec:route:{id}=node   TTL90s
     │                                     │                                     │ SADD agent:execs:{agentId} {id}
     │◀──── connection ready (no explicit handshake frame) ───────│              │
```

Key points:
- **Executor identity = token.** The process starts with the server-issued one-time `executorId + token` (`ExecutorController.create → IssuedExecutorVO`). The server uses it to push dispatches **directly** to this session.
- The registered `agent:execs:{agentId}` is exactly the key `ExecutorSelector` reads when scheduling — **only with an online executor can a dispatch happen**.
- Keep-alive: the client periodically sends `HEARTBEAT`; the server's `PresenceManager.heartbeat` refreshes the TTL (90s); after a disconnect the TTL expires, keys lapse automatically, and no more dispatches occur.
- Client configuration: `AUTOWONDER_SERVER_WS_URL`, `AUTOWONDER_EXECUTOR_ID`, `AUTOWONDER_EXECUTOR_TOKEN`, `AUTOWONDER_PROVIDER` (`daemon/config`).

---

## 4. Full sequence diagram (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    actor U as Human/system
    participant WS as Server WS endpoint
    participant DS as DispatchService
    participant SEL as ExecutorSelector
    participant PKG as PackageContextAssembler+TaskPackager
    participant OSS as OSS
    participant TR as WsDispatchTransport
    participant EX as Client executor (daemon)
    participant AG as Local CLI Agent
    participant SD as SdlcDriver

    Note over EX,WS: Executor has established the /ws/executor long connection with executorId+token (online registration in Redis)

    U->>DS: Assign work item to agent (WorkitemAssignedEvent)
    DS->>DS: enqueue → runPending (Redis dispatch lock)
    DS->>SEL: select(agentId)
    SEL-->>DS: executorId (online)
    DS->>PKG: assemble + build (PACKAGING)
    PKG->>OSS: put(zip)
    OSS-->>PKG: ossRef
    PKG->>OSS: presignGet
    OSS-->>PKG: downloadUrl(600s)
    DS->>DS: set status DISPATCHED
    DS->>TR: dispatch(DispatchDO, pkg)
    TR->>EX: TASK_DISPATCH {dispatchId,tenantId,workitemId,attempt,downloadUrl,md5,size}
    EX->>WS: TASK_ACK {dispatchId}
    WS->>DS: onAck (DISPATCHED→ACKED)
    EX->>OSS: GET downloadUrl (download zip)
    EX->>EX: unzip + mount capsule (identity/sdlc/skills/memory/repos/roster/teammates)
    EX->>WS: TASK_PROGRESS {dispatchId}
    WS->>DS: onProgress (ACKED→RUNNING)
    EX->>AG: launch CLI, execute step by step per sdlc.json
    loop executing
        AG-->>EX: runtime events (step.*/agent.progress)
        EX->>WS: TASK_PROGRESS {dispatchId, resultSummary}
    end
    AG-->>EX: produces deliverables/patches/evidence + handoff-proposal.json + learning_delta
    EX->>WS: TASK_RESULT {dispatchId, success, resultSummary, error}
    WS->>DS: onResult (→SUCCEEDED/FAILED)
    DS->>SD: onSuccess/onFail
    SD-->>DS: DriveResult (ENQUEUE next / RETRY / STOP)
    EX->>WS: TASK_HANDOFF {dispatchId, workitemId, to, toType, nextRole, reason}
    WS->>DS: HandoffService.handle (human→assignee=HUMAN stop; agent→record)
    alt next step handler=agent and online
        DS->>DS: enqueue + runPending (next leg)
        DS->>TR: dispatch(...)
        TR->>EX: new round of TASK_DISPATCH (may go to another executor)
    else human / no online agent
        DS->>DS: set assignee=HUMAN, stop automatic scheduling
    end
```

---

## 5. Signal / frame catalog (data formats + actions)

All frames are JSON text with a `type` discriminator. **Downlink** = server→executor, **uplink** = executor→server.

### 5.1 Downlink: `TASK_DISPATCH` (server→executor)
- **Interface/source**: `websocket/WsDispatchTransport.buildFrame`; direct send if this node holds the session, otherwise publish to Redis `node:dispatch:broadcast` for targeted delivery by the session-holding node's `NodeMailboxListener`.
- **Trigger**: a dispatch enters `DISPATCHED`.
- **Format**:
```json
{
  "type": "TASK_DISPATCH",
  "dispatchId": 300001,
  "executorId": 900001,
  "tenantId": 100001,
  "workitemId": 500001,
  "attempt": 1,
  "downloadUrl": "https://oss.example/presigned/....zip",
  "md5": "3bb338675acb7bd6fb050e6415a3d3a6",
  "size": 20481,
  "debugLog": { "enabled": true, "maxBytes": 209715200 }
}
```
- **Executor action**: `wsclient.DecodeDispatch` → `AssignmentFromDispatch` (numeric ids to strings, `provider` from local config) → assemble `dispatch.DispatchAssignment` → reply `TASK_ACK` → write the assignment file → `executeAssignment` (download per `downloadUrl`, build the capsule directory under `tenant/workitem/dispatch/attempt`).
- **debugLog section (optional)**: sent only when the dispatch row froze `debug_log_enabled=1` at packaging **and** the executor heartbeat's `protocolFeatures` declares `DEBUG_LOG_V1` (`WsDispatchTransport.buildFrame` → `applyDebugLogDirective`); capability-probe errors only degrade to not sending (warn `reason=DEBUG_LOG_NEGOTIATE_ERROR`) and never affect `TASK_DISPATCH` delivery. `maxBytes` is the per-turn log hard cap (default 200MB=209715200); the runtime truncates beyond it and reports `truncated=true`. When not sent, the frame has no `debugLog` key and old runtimes are entirely unaffected. After receiving `enabled=true`, the runtime calls `POST /api/daemon/dispatches/{dispatchId}/debug-log-upload?token={executorToken}` during turn-end finalization to request direct-upload signing (see §5.8); best-effort throughout, never affecting TASK_RESULT semantics.

> Note: before downloading, the client must know `tenantId/workitemId/attempt/dispatchId` (to build the capsule) + `downloadUrl`+`md5` (to fetch the package). Identity/skills/memory/sdlc/roster are all **inside the package** (see §6).

### 5.2 Uplink: `TASK_ACK` (executor→server)
```json
{ "type": "TASK_ACK", "dispatchId": 300001 }
```
- **Server action**: `InboundFrameRouter → DispatchService.onAck`: `DISPATCHED → ACKED` (idempotent; terminal states ignored).

### 5.3 Uplink: `TASK_PROGRESS` (executor→server)
```json
{ "type": "TASK_PROGRESS", "dispatchId": 300001, "resultSummary": "step.started" }
```
- **Trigger**: a runtime event hits `shouldReportRuntimeEvent` (`step.*`, `agent.progress`, package verification, upload, terminal states, etc.).
- **Server action**: `onProgress`: `ACKED/DISPATCHED → RUNNING` (idempotent; no-op once RUNNING), and writes structured runtime events to `dispatch_runtime_event` so the work item detail page can show real-time progress by the agent's internal SDLC steps.
- **Compatibility format**: the server prefers top-level frame fields and also accepts JSON inside the `log` field; `stepOrder/stepId/stepName` map SDLC steps, `message/error/detailJson` display execution details.

### 5.4 Uplink: `TASK_RESULT` (executor→server)
```json
{ "type": "TASK_RESULT", "dispatchId": 300001, "success": true, "resultSummary": "Completed and produced deliverables", "error": "", "debugLog": { "status": "UPLOADED", "channel": "DIRECT", "sizeBytes": 123, "sha256": "<64hex>", "truncated": false, "error": null } }
```
- **Trigger**: execution finished. `success = (RunState == completed)`; on failure `error` carries the failure information.
- **Server action**: `onResult`: set `SUCCEEDED/FAILED` → call `SdlcDriver.onSuccess/onFail` for a `DriveResult` → `act()`:
  - `ENQUEUE` → `enqueue + runPending` (**schedule the next leg**)
  - `RETRY` → same work item and step, attempt+1 (within budget)
  - `STOP` → end
- **debugLog section (optional, best-effort)**: `InboundFrameRouter.recordDebugLogReport` calls `DebugLogService.recordTaskResultReport` after `onResult` and before the `accepted` decision, converging the `debug_log` row to UPLOADED/FAILED (insert-or-update, recording `channel`/`sizeBytes`/`sha256`/`truncated`/`error`; `channel` follows the DIRECT/RELAY whitelist; with `status=UPLOADED`, `error` may be non-empty — a Writer Close finalization note, and consumers must not infer failure from it). Placing it before the `accepted` decision lets duplicate deliveries (row already terminal) finalize too. This section is a pure auxiliary path: silent return when the dispatch does not exist, debug is not enabled, or ownership (tenant/executor) mismatches; warn when `status` is not UPLOADED/FAILED (`reason=DEBUG_LOG_REPORT_BAD_STATUS`); warn when the dispatch is non-terminal and no existing row (`reason=DEBUG_LOG_REPORT_DISPATCH_NOT_TERMINAL`); none affect the result path; parse or persistence failures only log a warn (`reason=DEBUG_LOG_REPORT_IGNORED`) and never affect result confirmation or ACK.

### 5.5 Uplink: `TASK_HANDOFF` (executor→server) — handing off the next hop
```json
{
  "type": "TASK_HANDOFF",
  "dispatchId": 300001,
  "workitemId": 500001,
  "to": "reviewer",
  "toType": "AGENT",
  "nextRole": "reviewer",
  "reason": "Coding and self-testing complete; handing off to review"
}
```
- **Source (client)**: execution artifact `handoff-proposal.json` (`runtime/artifacts`, fields `nextOwner/nextRole/summary`) → `wsclient.HandoffFrameFromFile`. `to` is a **name/role string** (not a numeric userId); `toType` defaults to `AGENT`.
- **Server action**: `InboundFrameRouter → HandoffService.handle(tenantId, workitemId, to, toType)`:
  - `toType=HUMAN` → work item `assignee=HUMAN` (ref set to null, mirroring `SdlcDriver.assignHuman`), **stop automatic scheduling**;
  - `toType=AGENT` (or other) → **record only**; the agent's next leg is still driven by `TASK_RESULT → onResult → SdlcDriver` (Phase 1 minimal-intrusion decision).

### 5.6 Uplink: `HEARTBEAT` (executor→server)
```json
{ "type": "HEARTBEAT", "protocolFeatures": ["TASK_PACKAGE_SIGNATURE_V1", "DEBUG_LOG_V1"] }
```
- **Server action**: `PresenceManager.heartbeat` refreshes `exec:online`/`exec:route` TTLs (90s). Capability bits in `protocolFeatures` (including `DEBUG_LOG_V1`) are recorded by `PresenceManager` (`exec:protocol-features:{executorId}`, TTL 90s, refreshed with heartbeats) as the negotiation basis for whether TASK_DISPATCH carries the `debugLog` section.

### 5.7 Uplink: `ARTIFACT_UPLOADED` (executor→server) — Phase 2 accumulation channel
```json
{
  "type": "ARTIFACT_UPLOADED",
  "dispatchId": 300001, "workitemId": 500001,
  "name": "deliverables/report.md", "artifactType": "DELIVERABLE",
  "ossRef": "oss://autowonder-artifact/....", "size": 1024, "metaJson": "{}"
}
```
- **Server action**: `ArtifactService.record` (persists `ArtifactDO`).
- **Status**: the server handler is ready; **client upload logic belongs to Phase 2** (the current main loop does not send this frame).

### 5.8 Debug log direct-upload signing (HTTP, executor token)

`POST /api/daemon/dispatches/{dispatchId}/debug-log-upload?token={executorToken}` (`DebugLogUploadController`)

- **Trigger**: after the runtime turn ends (SUCCEEDED/FAILED/TIMEOUT/CANCELED all upload) and gzip+sha256 completes, before TASK_RESULT is sent — the database terminal state is driven precisely by TASK_RESULT, so this request necessarily happens while the dispatch is still non-terminal (before the 2026-09-21 work item 55510 fix, the old gate always returned 409 here, causing permanent log loss).
- **Authentication**: query `token` (executor static token), validated through the same chain as `DaemonUploadAuthenticator.authenticateDetailed` (dispatchId → executor → TokenService.validate), bound to the current executor's ownership.
- **Request body**: `{"sizeBytes":123,"sha256":"<64hex>","truncated":false,"dispatchStatus":"SUCCEEDED"}` (`dispatchStatus` ∈ SUCCEEDED/FAILED/TIMEOUT/CANCELED, the executor's local execution result).
- **Finalization-phase signing**: while the dispatch has not yet persisted a terminal state, signing is allowed when all three hold (without changing dispatch state or fabricating terminal states): ① authentication passes (executor ownership); ② the dispatch has been delivered to the executor (DISPATCHED/ACKED/RUNNING, covering the races of ACK in flight and zero-progress failure within a turn); ③ the request body declares a legal terminal `dispatchStatus`. Signing upserts the `debug_log` row as a PENDING snapshot (`dispatch_status` temporarily stores the declared value); final values converge via TASK_RESULT's `recordTaskResultReport` or the 24h reconciliation, aligned with the artifacts relay channel semantics (`relayTarget` does not check terminal states). The pause family (PAUSING/PAUSED/PAUSE_FAILED/WAITING_FOR_PAUSE) and undelivered states (PENDING/PACKAGING) do not constitute the finalization phase and keep 409 — pause paths must not be uploaded as terminal states.
- **200**: `{"objectKey":"debug/123/DevAgent-run-1.log.gz","uploadUrl":"https://...","expiresAt":"2026-09-04T12:34:56Z","alreadyUploaded":false}`; when already UPLOADED, `uploadUrl:null, expiresAt:null, alreadyUploaded:true` (idempotent). At this moment the server computes `run_no`, generates the canonical `objectKey`, registers `debug_log(PENDING)`, and `presignPut`s (public endpoint, TTL 20 minutes); the runtime then HTTP PUTs directly to `uploadUrl` (Content-Type: application/gzip); on 403/expiry it may re-request once.
- **Errors** (validation order fixed 404→403→409→422→400; the runtime's 4xx classification depends on this order, which must not be reordered): 400 invalid request body (`dispatchStatus` not in the enum, negative `sizeBytes`, `sha256` not bare 64-digit hex); 403 token/ownership mismatch; 404 dispatch does not exist; 409 dispatch not terminal and finalization-phase signing not satisfied (pause family, undelivered states, or declared status not a legal terminal state/missing body); 422 debug not enabled for this dispatch; 503 signing failure (DB/OSS exception, response body single key `error`, no storage details leaked). The runtime classifies by status code (best-effort, never affecting the dispatch/result path): 4xx→business rejection, record `error` and stop, no retry, no relay; 5xx/network unreachable→retry signing once, and if still failing degrade to the artifacts relay channel.
- **Relay fallback**: when direct upload is network-unreachable, reuse the existing artifact relay channel `POST /api/daemon/dispatches/{id}/artifacts?token=` (`DaemonArtifactController`), file path `debug/{roleCode}-{dispatchId}.log.gz`, filesMetadata with sha256+sizeBytes; the server's `classify` recognizes the `debug/` prefix → `DEBUG_LOG` type, skips auditing, and rearranges the storage key into the same canonical objectKey as direct upload (receipts use the existing per-file ACCEPTED/REJECTED mechanism; dispatches without debug enabled return `DEBUG_LOG_DISABLED`).
- **Reconciliation**: `debug_log` rows stuck in PENDING over 24h are converged by a server scheduled task (`DebugLogReconciliationTask`) — `storage.exists` true → UPLOADED, otherwise FAILED.

### Signal summary table

| Frame | Direction | Trigger | Server handling | State side effects |
|---|---|---|---|---|
| `TASK_DISPATCH` | Downlink | dispatch enters DISPATCHED | — | — |
| `TASK_ACK` | Uplink | dispatch received | `onAck` | DISPATCHED→ACKED |
| `TASK_PROGRESS` | Uplink | runtime event | `onProgress` | ACKED→RUNNING |
| `TASK_RESULT` | Uplink | execution finished | `onResult`+`SdlcDriver`+debugLog section persistence (optional) | →SUCCEEDED/FAILED + schedule next leg |
| `TASK_HANDOFF` | Uplink | handoff artifact after finish | `HandoffService` | human→stop / agent→record |
| `HEARTBEAT` | Uplink | periodic (≈30s) | `PresenceManager` | refresh online TTL |
| `ARTIFACT_UPLOADED` | Uplink | after artifact upload (Phase 2) | `ArtifactService` | persist ArtifactDO |

---

## 6. Task package format (OSS zip, `autoWonder.taskPackage.v1`)

Packaged by `taskpackage/TaskPackager`, with the download URL from `presignGet`. After downloading and unzipping, the client **mounts it in place** as the execution specification (capsule).

```
<dispatch>.zip
├── manifest.json            # see below, schemaVersion=autoWonder.taskPackage.v1 + fileDigests (per-file sha256)
├── workitem.md              # work item title + body
├── clarification.md         # requirement clarification material (optional)
├── identity.json            # agent identity: name/roleCode/responsibilities/operating rules
├── sdlc.json                # current SDLC step definitions + artifact contract + completion gates
├── skills.json              # skill list (+ skills/<name>/SKILL.md ...)
├── repos.json               # repositories + credentials/checkout method
├── roster.json              # teammate roster: agent squad + relevant humans  ← basis for client handoff decisions
├── memory/<type>.md         # memory
└── teammates/<role>/…       # previous-round completed teammates' conclusion.md + artifacts/*
```

`manifest.json` (key fields):
```json
{
  "schemaVersion": "autoWonder.taskPackage.v1",
  "packageId": "pkg_300001",
  "tenantId": "100001", "workitemId": "500001", "workType": "BUGFIX",
  "dispatchId": "300001", "attempt": 1, "idempotencyKey": "500001:700001:1",
  "sdlcId": "600001", "sdlcStepId": "700001",
  "agentId": "200001", "agentVersionId": "200101", "executorId": "900001",
  "roleCode": "backend_fixer", "roleName": "Backend fix engineer",
  "createdAt": 1752131275121,
  "fileDigests": { "workitem.md": "sha256:…", "identity.json": "sha256:…", "...": "…" },
  "teammates": [ { "roleName": "Reviewer", "agentId": 200002, "dispatchId": 300000, "dir": "Reviewer" } ]
}
```

`roster.json` (basis for the client agent's handoff next-hop decision):
```json
{
  "digitalTeammates": [ { "agentId": 200002, "roleCode": "reviewer", "roleName": "Reviewer" } ],
  "humanTeammates":   [ { "userId": 42, "relation": "assignee" } ]
}
```

> Integrity (Phase 1): the whole package uses `md5` (sent with the `TASK_DISPATCH` frame); `fileDigests` are per-file sha256 (excluding the manifest itself). Whole-package sha256 verification is Phase 2.

---

## 7. State machines

### 7.1 Server dispatch states (`DispatchStatus`)
```
        enqueue           runPending          transport            onAck        onProgress       onResult(success)
 ∅ ───────────▶ PENDING ─────────▶ PACKAGING ─────────▶ DISPATCHED ──────▶ ACKED ──────▶ RUNNING ──────────────▶ SUCCEEDED
                   │                   │                    │                                 │  onResult(fail)
                   │                   │                    │                                 └──────────────────▶ FAILED
                   │  agent offline / no executor / packaging failure                          onTimeout ─────────▶ TIMEOUT
                   └──────────────────────────────────────▶ FAILED                            cancel   ─────────▶ CANCELED
```

### 7.2 Client RunState → server state (`CollapseRunState`)
```
assigned                         → DISPATCHED
preparing/package_ready/workspace_ready → ACKED
running/collecting/uploading/blocked/recovering → RUNNING
completed → SUCCEEDED   failed → FAILED   cancelled → CANCELED   timed_out → TIMEOUT
```
> Client internal states are finer; externally they "collapse" via frames into coarse server states, and the frontend only cares about user-visible changes.

### 7.3 SDLC next-node decision (`SdlcDriver`)
```
onSuccess(step):  onSuccess action =
    END        → STOP
    GOTO_STEP  → advance to target step
    NEXT_STEP  → advance to next step by stepOrder
  After advancing to the target step:
    handlerType=AGENT and role resolves to an online agent → DriveResult.ENQUEUE(step, agentId)   → continue scheduling
    otherwise (human / no online agent)                    → assignee=HUMAN, STOP                → stop scheduling

onFail(step):   onFail action =
    RETRY(max)      → DriveResult.RETRY   (attempt+1, within budget)
    GOTO_STEP       → advance to target step
    END_FAIL        → STOP
    HANDOFF_HUMAN   → assignee=HUMAN, STOP
```

---

## 8. Handoff and "the scheduler owns the next leg"

- **Who decides the next hop**: the client agent understands and selects `nextOwner` from the package's `roster.json` (agent squad + relevant humans), writes `handoff-proposal.json`, and reports via `TASK_HANDOFF`.
- **How the server transitions (Phase 1 minimal intrusion)**:
  - Agent next leg: `TASK_RESULT → onResult → SdlcDriver` automatically `enqueue+runPending` per SDLC steps + role resolution to an online agent (PRD §7 "decide the next node per the SDLC: agent→continue scheduling"). `TASK_HANDOFF(AGENT)` records the client's choice.
  - Human next leg: `TASK_HANDOFF(HUMAN)` → `assignee=HUMAN`, stop automatic scheduling.
- **Loop**: the next leg is another `TASK_DISPATCH` (possibly landing on another executor of that role), closing the loop until SDLC END / handoff to a human.

> Evolution (Phase 2): let the client-selected target **authoritatively** drive the agent's next leg (`TASK_HANDOFF(AGENT)` directly enqueues the specified agent), and let `runtime` artifacts carry `toType` to actually trigger human handoff. See §11.

---

## 9. Interface / endpoint reference

| Purpose | Protocol | Location |
|---|---|---|
| Executor connection (bidirectional signaling) | WS | `GET /ws/executor?executorId&token` |
| Dispatch delivery | WS frame | `TASK_DISPATCH` |
| Report ack/progress/result/handoff/heartbeat | WS frames | `TASK_ACK` / `TASK_PROGRESS` / `TASK_RESULT` / `TASK_HANDOFF` / `HEARTBEAT` |
| Artifact reporting (Phase 2) | WS frame | `ARTIFACT_UPLOADED` |
| Task package download | HTTPS | OSS presigned URL (with `TASK_DISPATCH.downloadUrl`) |
| Executor token issuance | REST | `POST /api/agents/{agentId}/executors` (`ExecutorController`) |
| Artifact query/download (frontend) | REST | `GET /api/workitems/{id}/artifacts`, `GET /api/artifacts/{id}/download` |

Redis keys: `exec:online:{executorId}`, `exec:route:{executorId}`, `agent:execs:{agentId}`, `dispatch:lock:{dispatchId}`, broadcast channel `node:dispatch:broadcast`.

---

## 10. Error handling and boundaries

| Scenario | Behavior |
|---|---|
| Token invalid / auth failure | Server closes the connection with `VIOLATED_POLICY`; client reconnects with exponential backoff (1s→×2→≤30s) |
| Executor disconnect | `exec:online` TTL expires→no more dispatches; re-registers after reconnect |
| No online executor | `runPending` takes the `NO_EXECUTOR` failure branch→ `SdlcDriver.onFail` |
| Duplicate dispatch | `dispatch:lock` Redis lock + `idempotencyKey` idempotency; client idempotent on the same `dispatchId` |
| Download/execution failure | Client sends `TASK_RESULT{success:false,error}`→server failure branch (retry/human per SDLC) |
| Server graceful shutdown / ctx cancellation | Client `serveWsConn` watches ctx; on cancellation closes the connection to unblock the read loop and exits to reconnect |
| WS and HTTP coexistence | Client `runWsLoop` and `runServerLoop` are mutually exclusive (WS configured → use WS) |
| Cross-node session | Target session on another service node→Redis broadcast→session-holding node's `NodeMailboxListener` delivers |
| Scheduled request/callback capability not ready | Server throws `30006` after identifying the Scheduled source; does not access Scheduled Mappers or reroute callbacks to regular work items |
| Scanner/Run compensation capability not ready | Background tasks no-op before Redis locks and DAOs; no `30006` to return to clients |

During rolling upgrades, if the capability endpoint reads `LEGACY`, `V037_PARTIAL`, or is unreachable, executors can still process regular work items. The Scheduled UI/API must stay off; Scheduled dispatches must not be sent just because one node has seen V037. On `INCONSISTENT`, that service node must not carry business traffic.

---

## 11. Phase 2 leftovers (not in the current main loop)

1. **Artifact/memory accumulation**: the client uploads artifacts/`learning_delta`/observability to OSS and sends `ARTIFACT_UPLOADED`; the server integrates memory/repo-map/worker-profile/skill.
2. **Whole-package integrity**: add whole-package `sha256` to the `TASK_DISPATCH` frame; the client sets `ExpectedSHA256` for anchored verification (currently only md5 is sent, without strict verification).
3. **Human handoff landing**: `runtime` artifacts write `toType` so `TASK_HANDOFF` can trigger the human branch (currently always `AGENT`).
4. **Authoritative handoff drive**: `TASK_HANDOFF(AGENT)` directly enqueues the next leg to the client-selected target (replacing pure SDLC role resolution).

---

## Appendix: mapping to code

- Dispatch frames and delivery: `websocket/WsDispatchTransport.java`, `websocket/frame/TaskDispatchFrame.java`, `websocket/NodeMailboxListener.java`
- Inbound routing: `websocket/InboundFrameRouter.java`, `websocket/frame/Task*Frame.java`
- Scheduling core: `dispatch/DispatchService.java`, `dispatch/ExecutorSelector.java`, `dispatch/SdlcDriver.java`, `dispatch/HandoffService.java`
- Packaging: `dispatch/PackageContextAssembler.java`, `taskpackage/TaskPackager.java`, `taskpackage/PackageContext.java`
- Connection and presence: `websocket/ExecutorWsEndpoint.java`, `websocket/ExecutorWsAuthenticator.java`, `websocket/PresenceManager.java`, `websocket/SessionRegistry.java`
- Client: `daemon/wsclient/*.go`, `cmd/autowonder-daemon/main.go`, `protocol/dispatch/types.go`, `protocol/packagecontract/types.go`
