# Reading MCP execution logs

All tools below require `workspaceId` and use the workspace's `READ_ONLY` permission. `dispatchId` is the ID of a single execution, not the work item ID; historical executions can be read.

| Tool | Parameters (excluding workspaceId) | Returns |
|---|---|---|
| `autowonder.get_dispatch_runtime_trace` | `dispatchId`, optional `afterSeq` | Trace outline, conversations, turns, and action identifiers; prefers the OSS archive, returning LIVE run events when no archive exists |
| `autowonder.get_dispatch_activities` | `dispatchId` | Progress and lifecycle activities ordered by persisted arrival sequence |
| `autowonder.get_dispatch_turn` | `dispatchId`, `traceId` | The archived turn's prompt, systemPrompt, output, and observations; traceId also accepts a turnId |
| `autowonder.get_dispatch_observation` | `dispatchId`, `observationId` | The archived tool or model call's input, output, error, and sub-calls |

For example, first call:

```json
{"name":"autowonder.get_dispatch_runtime_trace","arguments":{"workspaceId":10001,"dispatchId":10490}}
```

Take `traceId` from `sessions[].turns[]` and call `get_dispatch_turn`; take `observationId` from `observations` and call `get_dispatch_observation`. Pass these IDs through as-is; no URL encoding is needed.

`afterSeq` must be non-negative and applies only to LIVE queries: `changed=false` when there are no new events; OSS archives are not filtered by the cursor. The archived outline omits full inputs and outputs; the detail tools read the raw archived content. `ARTIFACT_NOT_FOUND` is returned when details have not been uploaded yet or the specified turn/action does not exist — an empty result never signals success. LIVE data and the recording coverage of different executors may be incomplete; a successful execution does not mean every action was retained.

Personal credentials check current workspace membership on every call. Execution credentials can only read historical executions from the same workspace, the same execution source type, and the same work item or scheduled task run; cross-source access via numerically identical work item IDs and scheduled task run IDs is not possible. Scheduled task runs follow the existing capability switches.

These tools reuse the web trace service; no database migration is required. After deploying the server, MCP clients must refresh their tool list; local testing cannot prove that complete archives of historical executions have been saved in production.