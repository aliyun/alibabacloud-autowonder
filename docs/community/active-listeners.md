# Event listeners

A successful step can register objects to follow after delivery. The step still
finishes normally. A trusted executor runs one Node.js check per due object;
the server records events and triggers the actions attached to the original
work item. An empty check requires neither an agent nor a new dispatch.

## Enable checks

1. On existing databases apply [V131](../migration/V131__active_listener.sql)
   before upgrading. Fresh installations include the same tables. The
   application switch `autowonder.listener.enabled` defaults to true.
2. Enable **only trusted workspaces** on a dedicated executor that implements
   `LISTENER_SCRIPT_V2`. This authorizes workspace script authors to run
   local code, **not** a JavaScript sandbox. Use a restricted OS identity,
   read-only accounts for the queried services, and resource/network limits.
   Do not put credentials in a script, test input, evidence, or event summary.
3. Set the executor's `AUTOWONDER_LISTENER_SOURCES_FILE` to an administrator-owned
   JSON file outside job checkouts. Example (replace paths and workspace ID):

```json
{"scriptWorkspaces":[{"workspaceId":7,"node":"/usr/bin/node","home":"/srv/listeners/ws7","path":["/usr/bin"]}]}
```

The home must exist and be distinct from the daemon home. The executor
advertises its authorized workspace IDs on heartbeat. Workers without this
opt-in still handle ordinary deliveries. There is no listener process to run
on each machine, and enabling a listener does not scan old deliveries.

## From the library to a running listener

In **Capabilities → Listeners**, enter a name, an interval of 1–1440 whole
minutes and a positive concurrency limit. Define events first. For example,
use `UPDATED` for new feedback and `DONE` for a terminal result. Mark only
`DONE` as stopping the object. Next define object properties and write or
import the script. A build might use `project` and `buildId` as a composite
key, plus an optional `revision`. Keys are required. With no properties there
is just one object per listener and work item.

Example using a locally installed, read-only CLI. The command is illustrative;
replace it with a real query available to the executor. Check exit status,
pagination and the response format; throw on incomplete reads. Do not
interpolate inputs into shell strings.

```js
async function check(params) {
  const run = require('node:util').promisify(require('node:child_process').execFile);
  const { stdout } = await run('buildctl', [
    'show', '--project', params.project, '--id', params.buildId, '--json'
  ]);
  const build = JSON.parse(stdout);
  if (build.state === 'done') return { events: [{ type: 'DONE', id: params.buildId }] };
  if (build.state !== 'running' || !Array.isArray(build.notes) || build.nextPage)
    throw new Error('Incomplete build result');
  const events = build.notes
    .filter(note => Date.parse(note.updatedAt) >= Date.parse(params.lastSuccessAt))
    .map(note => ({ type: 'UPDATED', id: note.id + ':' + note.updatedAt, summary: note.title }));
  if (events.length > 100) throw new Error('Narrow the query');
  return { events };
}
```

Select the optional `lastSuccessAt` parameter for this example. All parameters
are flat; unchecked system fields and absent optional attributes are omitted.
`workitemId` is a string. `workitemCreatedAt`, `stepCompletedAt`, `since` (first
registration) and `lastSuccessAt` are ISO timestamps. The first successful
window starts at registration. Thereafter the cursor uses the previous
successful check's **start** time. Failed or invalid checks do not advance it.
Use stable nonempty string IDs (≤256 characters), declared event keys and
optional summaries (≤512 characters). Emit at most 100 events, explicitly
prioritizing final states over unrelated changes. Return `{events:[]}` for a
successful check without changes.

**Test** runs the actual script with sample inputs, without creating a
subscription or invoking an event action. **Publish** creates an immutable
version. **Deploy** enables the pinned version for workspace executors;
scripts are delivered on demand, not installed as persistent background jobs.
Readiness requires an online opted-in executor. Edits require a new successful
test. Versions of one listener share a concurrency limit; use a new listener
identity for a different primary key.

On an existing SDLC step, open **Event listening**, choose the version, map
each event to an action and save. Enable the flow. No special step, agent
prompt, field mapping or extra receipt is required. A listener can record,
comment, notify the owner, dispatch to an employee's enabled workflow, or
request work-item completion on a terminal event. The work item shows
objects, recent events, pending actions, failures and the next check time.

## How registration works

The server takes bindings from the frozen workflow. It enqueues them on
accepted delivery, without waiting for an external system. It matches the
completed step's existing `evidenceRefs` with artifacts owned by the same
workspace, work item and dispatch. A final hand-back to an agent or a
fallback assignment is not a formal review submission. Missing receipts
and late uploads get bounded retries. No reads of historic deliveries or
conversation text are needed.

Use JSON records (including array entries) or ordinary Markdown tables.
For instance, the following table and JSON describe the same object:

| project | buildId | revision |
| --- | --- | --- |
| sample | b-7 | 12 |

```json
{"builds":[{"project":"sample","buildId":"b-7","revision":12}]}
```

Names must match the declared properties. In this example project and
buildId are strings; revision is an integer. Do not rely on parsing prose or
fenced examples. Each row stands alone: invalid keys and contradictory
values for one object are reported, never inferred from a separate row.
Valid sibling objects still register. Use at most 32 referenced Markdown
or JSON files of 256 KiB each, with up to 2048 records per file.

Identity is workspace + work item + listener key + sorted typed primary
key values. An updated revision refreshes the same object without resetting
its registration time, cursor, schedule, actions or event history. A newer
template cannot silently take over an old subscription. Stopped objects
stay stopped. An object's first check is one interval after registration;
manual checks do not shift the cadence. Excess work queues in due-time
order within each listener. No check runs twice concurrently on an object.

The server records each (object, type, id) once, in the same transaction
as the cursor. Actions are retried independently. Feedback for the same
work item, agent and workflow is grouped, and delayed feedback is rechecked
before dispatch. Work already underway and pending human approvals take
precedence. A completion action waits for all objects to request completion,
not just to stop. Unresolved registration problems block automatic completion.
Closing the work item stops its objects.

## MCP

Use an authenticated workspace credential and the `autowonder.` prefix.
A dispatch credential cannot manage listeners. Preview executes code and
requires write access. Use a new `idempotencyKey` per mutation, reusing
it only for an identical retry.

| Operation | Tools |
| --- | --- |
| Context and versions | `list_listener_context`, `list_listener_templates`, `get_listener_template` |
| Test and publish | `preview_listener` with templateKey, definition and parameters; then `register_listener_template` with the same definition, trialId, templateKey, expectedVersion (0 to create) and idempotencyKey. The actor-scoped receipt expires in 30 minutes. |
| Deploy | `deploy_listener_template` with templateKey, templateVersion and idempotencyKey. Read back deployed and ready separately. |
| Bind | `preview_listener_binding` validates a binding without executing; `get_sdlc`, `add_sdlc_step`, `update_sdlc_step`, `enable_sdlc` use the normal flow version. Disable an enabled listener flow before editing. Omit listenerBindings to preserve it, or send [] to remove it. |
| Inspect and control | `get_delivery_recovery`, `list_listener_runs`, `get_listener_run`, `control_listener_run`. A manual stop requires the returned confirmationRef and a new idempotencyKey. |

A binding uses just a pinned version and an action per declared event:

```json
{
  "templateRef":{"templateKey":"build","templateVersion":1},
  "onEvent":{
    "UPDATED":{"action":"handoff","agentRef":"12","sdlcRef":"34"},
    "DONE":{"action":"complete"}
  }
}
```

The other actions are `record`, `notify` and `comment`. The workspace defines
the employee and its enabled workflow. An inactive or incompatible target
does not silently route to someone else.
