# Phase 0: Environment Self-Check

## Check MCP

```bash
# Try calling the autowonder MCP to list workspaces
curl -s "<MCP_URL>" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | head -1
```

If it fails, prompt the user:

> The autowonder MCP is not connected. Configure the autowonder MCP using the method for your client (Claude Code / Qoder / Codex / Cursor, etc.); refer to the corresponding client documentation for the exact setup.
>
> What MCP does: ① fetch the current SDLC/Agent configuration ② fetch work item comments ③ apply changes with one click after optimization.
> Analysis can be completed without MCP (the logs contain enough information), but the optimization plan can only be applied manually.

## Check Logs

Ask the user for the log paths. If the user says "haven't run it yet", give startup guidance:

> Follow these steps to start the executors and collect logs:
>
> 1. Go to the platform's **executor page**, click "Launch command" for each agent's executor in the chain, and copy the **debug-mode command** (the platform has already generated the log file name)
> 2. Restart the corresponding client executor with the copied command, one terminal per executor
> 3. Dispatch a work item to your squad in the AutoWonder management UI
> 4. Wait for the whole chain to complete (the last agent hands off to a human)
> 5. Tell me the paths of each log file

## Verify Logs Are Readable

```bash
# Confirm the logs contain dispatch events
grep -c "event dispatch.assigned" ~/aw-dev.log
grep -c "event dispatch.completed" ~/aw-dev.log
```

If `dispatch.assigned` is present but `dispatch.completed` is not → the task has not finished or it failed.

## Readiness Conditions

- [ ] At least one log file is readable and contains a complete dispatch lifecycle
- [ ] (Optional) MCP connected successfully

Once satisfied, proceed to Phase 1.