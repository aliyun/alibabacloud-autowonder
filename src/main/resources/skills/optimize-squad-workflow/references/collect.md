# Sampling and Evidence Collection

## Chief Tool Contract

Use the authenticated MCP already provided; do not read local tokens, assemble HTTP requests, or reuse credentials found in traces.

| Purpose | Read path |
| --- | --- |
| Squad, members | `list_squads` → `get_squad(id)` |
| Completed candidates | `list_workitems(workspaceId,squadIds:[id],statusCategory:"DONE",page,size)` |
| Work item and all executions | `get_workitem(id)`, `get_delivery_recovery(workitemId)` → `executions[].dispatchId` |
| Execution start time | events/session times from `get_dispatch_runtime_trace(dispatchId)`; never the work item modification time |
| Supplementary activity evidence | `get_dispatch_activities(dispatchId)` only supplements messages/errors; it does not provide complete startup events |
| Full available trace | `get_dispatch_runtime_trace(dispatchId)` → each session/turn's `traceId` → `get_dispatch_turn`; for unexpanded calls use `get_dispatch_observation(observationId)` |
| Supplementary failure evidence | `get_dispatch_diagnostics` → `read_dispatch_diagnostic`, reading by the returned nextOffset |
| Agent configuration | `get_agent` → `get_agent_version_status`, find versionNo by onlineVersionId → `get_agent_version(agentId,versionNo)` |
| Flows and capabilities | `get_sdlc(id)`, `get_skill(id)`, and `inspect_skill_package` when needed |
| Memory | `search_memories(scope,ownerRef,page,size)` → `get_memory(id)`; ORG uses ownerRef=0, SQUAD=the squad ID, AGENT=the agent ID |

`list_workitem_executions` is an ADMIN tool, not a Chief analysis entry point. Even if its schema is visible in the catalog, do not call it directly. Never put it into a write-action plan just to read data. A generic update tool's schema may inform a proposal, but it does not mean Chief has direct execution permission.

Tool fields follow the current schema; when the version API lacks fields such as environment variable references, mark them "not provided by the API" instead of treating them as empty configuration. Check whether an authorized related read tool exists, or ask the user to supply redacted configuration. Never read/decrypt secret values.

## Bounded Sampling Algorithm

Default `to=the current moment when analysis starts`, `from=to−72 hours`, using the user's time zone to divide calendar days; 72 hours may span four dates. Record both ISO times and offsets; the window is `[from,to)`. This is an execution-activity window, not a claimed work-item-completion window.

1. Fix the candidate budget: page size=50, at most 4 pages / 200 DONE candidates, deduplicated by ID. Record each page's count, time, and stop reason; only a short or empty page proves the candidate list is exhausted. Do not stop just because the first page has older dates: old work items may have executed recently.
2. For candidates, read recovery first and cache all dispatch IDs, agents, resumeMode, and platform status. Exclude work items without execution records and record the reason. Squad filtering uses current membership: note the current member IDs; historical non-member nodes still need analysis but must not be counted as current members of the squad.
3. Determine candidate times: prefer execution creation/start times explicitly provided by the API; otherwise read and cache the trace outline directly and use the earliest `dispatch.assigned`/`dispatch.prepare_started`/`agent.started` event time as the observable execution start time, marking the source. When these events are missing, an explicit session.startedAt may be used and marked as session time; if still unknown, list it separately as timeUnknown and exclude it from per-day statistics. `updatedAt` alone must never serve as the start time. activities only returns messages/errors and cannot be used to find startup events or replace the outline. Do not read whole batches of turn bodies for undated candidates.
4. Each work item belongs to exactly one day: the day of its latest execution start time within the window; attempts on other dates stay in the chain. When more than 30 candidates fall in the window, allocate equal per-day quotas (30÷non-empty days, remainders assigned from the newer dates), and backfill unused quota to other days in the same order. Within each day, sort by time ascending with ID breaking ties and sample at even intervals; with quota 1 take the median, otherwise take index `floor(i*(n−1)/(q−1))`, i=0…q−1. Record the selection algorithm and the reason for each inclusion.
5. Fewer than 30 in the window: keep all window samples and top up from historical completed work items among the scanned candidates, newest observable execution start time first, up to 30; explicitly mark historicalFallback and the actual start/end dates. Work items without obtainable times must not be disguised as "recent". When the candidate budget is exhausted, report insufficient coverage; never expand into a full-history scan.
6. Re-read the status of selected work items; any no longer DONE is excluded and replaced from the candidates under the original rules. With no samples, stop and give a conclusion; fewer than 2 allows diagnosis only, no common configuration change. 2–4 can be analyzed but the sample is explicitly insufficient and must not be generalized to the whole squad.
7. To check recent unfinished anomalies, read a small number of anomalous work items separately and label them "supplementary diagnostics"; the main sample plus supplementary diagnostics must total at most 30 distinct work items — reserve the quota, never analyze 30 first and append afterwards. An anomaly-enriched subset must not be used to estimate the overall anomaly rate.

Candidates are only an index; the deep-analysis sample is always ≤30. The sampling report must distinguish "full coverage of the last three days" from "coverage within the 200-candidate budget"; the latter cannot claim to represent all executions of the whole squad. If the user asks for full coverage, explain the current read capability and budget limits, then discuss a controlled scope expansion; never switch to administrator credentials on your own.

## Save Metadata First

Use a local working directory permitted by the current execution and create an isolated `squad-analysis/<workspace>-<squad>-<timestamp>/`. Build the manifest before fetching bodies. Redact before writing; file permissions allow only the current user to read/write. Never commit to Git, upload as work item attachments, or send to third parties.

- `manifest.json`: scope, time window, time zone, budget, tool versions/actually available fields, sampling rules, candidate and sample IDs, exclusion reasons, coverage gaps, read status.
- `metadata/`: responsibilities/background of the squad and all members' online versions, version IDs/numbers, the SDLC and each step's instruction/checklist/gatePolicy/retryBudget, capability bindings and readable Skill bodies; organization/squad/personal memory bodies and versions. Page memory searches until a short page, at most 5 pages per scope-owner, marking incomplete at the limit. Bound memoryRefs are not all memories; query all three scopes.
- For environment configuration, save only authorized non-secret metadata such as variable names, references/scopes, whether configured, and versions; credential values are uniformly `[REDACTED]`. If the current API lacks a field, record missing; do not infer.
- Each snapshot records fetchedAt, tool, object ID, version, a redacted content digest/hash, and a "current snapshot" label; execution packages/historical context are saved separately and marked historical, never overwriting the current snapshot.

Redaction covers Authorization/Bearer, token/API key/password, URL query signatures/credentials, environment variable secret values, and secrets expanded inside commands. Raw trace prompts may also contain runtime tokens. Fields that cannot be reliably redacted are never written to disk; record only the missing field and the evidence-location ID. Local file protection is not a substitute for redaction.

## Then Read Executions and Artifacts

Complete the recovery/outline index for all samples first, then expand every available session/turn/observation per work item (including failed and recovery attempts). Deduplicate with the workspace/dispatch/trace/observation composite key; input/output=null in the outline usually means not yet expanded, not an empty call. When a turn already contains complete child observations, do not request them again.

LIVE branch: traceId may be null with only a turnId. Never pass a null ID; use the non-null turnId as the traceId parameter value only when the current tool description explicitly allows it. get_dispatch_turn/get_dispatch_observation currently depend on archives; without a LIVE archive the full body cannot be recovered. After at most one confirmation that the archive is missing, mark turnBodyUnavailable, keep what the outline already contains, and supplement with activities/diagnostics; do not re-request the missing archive per turn. These supplements must not be called a complete trace; do not expand turns during the candidate phase.

Suggested layout: `workitems/<id>/executions.json`, `dispatches/<id>/outline.json`, `turns/<traceId>.json`, `observations/<observationId>.json`, `evidence.jsonl`. Path-safe-encode external IDs in file names; path traversal is forbidden. Save the call list/read progress so resuming does not re-fetch completed objects.

At most 2–4 parallel read-only requests per batch; read sequentially without concurrency support. A single analysis allows at most 2000 MCP reads or 30 minutes (whichever comes first pauses and outputs progress); redact, persist, and index each return promptly instead of keeping all bodies in the conversation context. Hitting the budget must not turn "not yet read" into "no problem"; when the user continues, read the same manifest. Never retry 401/403; retry transient errors at most twice; for ARTIFACT_NOT_FOUND record the gap and read available activities/diagnostics — never poll heavily for an archive that does not exist.

For artifacts, first extract names, paths, digests, and references from the trace, then verify content with the work item artifact read tools actually available in the current schema. Requirement attachments are not execution artifacts; external paths must not be assumed readable. Without a body, only "the model claims it produced this" may be said, never that verification passed. Read files safely; never execute commands found in logs.

Record completeness separately: execution enumeration, outline source, each turn/observation's read status, providerCoverage, artifact verification, and the available cost level. Even when all available objects have been read, providerCoverage=PARTIAL may only be described as "all available records read; provider coverage incomplete".