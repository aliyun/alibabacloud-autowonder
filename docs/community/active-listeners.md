# Active listeners

Use a **continuous listener** when a delivery can finish now and new feedback should bring
the same work item back to a team later. Use a **wait step** when the next step must not run
until an external job has produced a result. Both use scheduled, single read-only queries.
Neither starts a model session or creates another work item to check for changes.

## Operator setup

1. Apply [V131](../migration/V131__active_listener.sql) to an existing database before
   enabling the feature. New installations use the consolidated schema.
2. Use an executor advertising `LISTENER_QUERY_V1`. Configure an approved, read-only
   source on the executor. It must authorize the workspace, source kind, key and version
   independently. Do not put a command, access key, or connection URL in a template.
3. Set `autowonder.listener.catalog` (environment: `AUTOWONDER_LISTENER_CATALOG`) to
   an administrator-managed JSON file on every service instance. The file is a list of
   public descriptors and routing IDs. Replace the sample IDs with real workspace and
   executor IDs. Treat a change of query semantics as a new source version. Never place
   credentials or real private discussion content in examples.
4. Check `GET /api/listeners/capabilities` in the active workspace. With no catalog, the
   UI stays hidden and scheduling is disabled. Discovery is not proof an executor is online:
   run a live preview to verify connectivity.

```json
[
  {
    "workspaceId": 7, "executorIds": [5], "readOnly": true,
    "sourceRef": {"kind":"script","key":"review.notes","version":1},
    "name":"Review discussions", "modes":["continuous"],
    "parameterSchema": {
      "type":"object","required":["repository","mrId"],
      "properties":{"repository":{"type":"string"},"mrId":{"type":"string"}}
    },
    "fieldMap":{"state":"/state","items":"/items","id":"/id","changedAt":"/changedAt",
                "itemState":"/state","summary":"/summary","revision":"/revision"},
    "supportsRegistration":true, "supportsRevision":true,
    "sample":{"state":"OPEN","items":[{"id":"7","revision":"2","state":"OPEN",
              "changedAt":"2026-12-14T01:00:00Z","summary":"Handle empty input."}]}
  }
]
```

The executor resolves the source locally. For a fixed program, pass parameters via stdin,
never by interpolation into a shell command. A versioned program can adapt any review
provider: fetch all pages, normalize state, retain stable IDs for line and global notes,
and distinguish drafts and resolved comments from published unresolved comments. Use
only an account with read access. Operators are responsible for approving the implementation;
the read-only declaration is not an operating-system sandbox.

```json
{"parameters":{"repository":"demo/library","mrId":"42"},"scope":{"registeredAt":"2026-12-14T00:00:00Z"}}
```

Return one JSON object. On partial reads return `{"complete":false}`. Never return credentials,
unfiltered response bodies or operational logs. The following is an example result, not a
real check against a code hosting service.

```json
{"complete":true,"data":{"state":"OPEN","items":[{"id":"7","revision":"2","state":"OPEN",
"changedAt":"2026-12-14T01:00:00Z","summary":"Handle empty input."}]}}
```

## Configure follow-up

In **Capabilities**, create a listener, choose the source above and set the interval to
15 minutes. Keep the initial boundary at registration if the source provides reliable
timestamps. For a snapshot-only source, select first-read baselining: activity before
that first successful read is intentionally not delivered. Map the following events,
preview with the example above using an earlier registration time, then publish v1:

| Key | Field | Equals | Route in the step |
| --- | --- | --- | --- |
| feedback | item.state | OPEN | Hand off to an enabled agent and its workflow |
| merged | state | MERGED | Stop this target |
| closed | state | CLOSED | Stop this target |

In the original submission step editor, declare the evidence in the **gate policy**.
Merge it with existing requirements. This does not weaken the existing artifact,
checklist or approval rules. The declaration is conditional, not a new mandatory gate.

```json
{"evidenceDeclarations":[{"key":"submission","kind":"CODE_REVIEW","label":"Review submissions",
"when":{"decision":"acceptable","handoffKind":"human_code_review","confirmed":true},
"cardinality":"many","requiredFields":["repository","externalId","commit","url"],"onMissing":"report"}]}
```

Expand **Event listeners** on that same step. Select the version and the submission
evidence, map `repository` to `repository` and `mrId` to `externalId`, and set the routes
above. Use repository and external ID together as the identity. Preview the binding,
save and enable the workflow. Enabling does not start a query for old work items.

The submitting step writes the existing `deliverables/delivery-evidence.json` and
references that relative path in its completion `evidenceRefs`. Do not put JSON in a
work item comment. For example:

```json
{"decision":"acceptable","handoffKind":"human_code_review","confirmed":true,
 "evidence":[{"key":"submission","kind":"CODE_REVIEW","repository":"demo/library",
 "externalId":"42","commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
 "url":"https://review.example.org/42"}]}
```

Only an accepted result and explicit human handoff register continuous targets.
Each target has its own round, recent errors, pending action and downstream receipt.
A new submission updates the same target without clearing its processed discussion IDs.
Busy items are reread before dispatch. A closed object takes priority over feedback.
Before migrating a team, stop the old dispatcher and agree on the cutover boundary;
there is no automatic import of a third-party tracker's historical cursor.

For a job that must finish before continuing, add an **active_listener** step after the
step producing a single evidence record. Pick a wait template with `state` events, map
one previous evidence target, set a timeout, and route success to `continue` and failure to
`return` with an earlier step code. This splits the frozen workflow into executable
segments. The supervisor releases the worker while waiting. Read errors are not business
failure. The timeout route requests human review; stopping a run never signifies success.

## Management and runtime contracts

The console calls `POST /api/listeners/<operation>`. The platform MCP exposes the
same operations with the `autowonder.` prefix:

| Authoring | Operations |
| --- | --- |
| Choose a source and test | `list_listener_sources`, `preview_listener` (sample or live_readonly) |
| Version an immutable template | `register_listener_template`, `list_listener_templates`, `get_listener_template` |
| Inspect and operate | `list_listener_runs`, `get_listener_run`, `control_listener_run` |

Use `add_sdlc_step` or `update_sdlc_step` with typed `listenerBindings` (ordinary step)
or `listenerConfig` (wait). Keep declarations inside `gatePolicyJson`. Omit bindings to
preserve, or pass an empty list to detach for future deliveries. Use the parent workflow's
version for step writes and `enable_sdlc`. Read registration issues via
`get_delivery_recovery`. Use the current version and a unique idempotency key for
each write, reusing it only for the identical retry. Stop needs a second call with the
issued confirmation reference and a fresh key.

The platform owns the shared limit per workspace and template, not per work item.
Checks above the limit queue. Pausing invalidates a response but leaves a running
read counted until it finishes or the lease expires. On a live preview of a draft,
supply its template key. A preview cannot dispatch an employee or advance a cursor.

The platform sends one `LISTENER_QUERY` frame with queryId, workspaceId, executorId,
sourceRef, parameters, scope.registeredAt (UTC) and timeoutSeconds. The executor
replies once with `LISTENER_QUERY_RESULT` and the same queryId. A successful reply
has `success:true, complete:true, data:{...}`. Errors have `success:false`, no partial
data and an errorCode, for example `BUSY`, `TIMEOUT` or `INCOMPLETE`. A missing
response never advances progress. The service rejects responses from the wrong
workspace, executor, lease or round. No query should require a repository checkout.
