# Phase 5: Apply

## Ask the User

> The optimization plan has been generated; you can review it in `~/aw-diagnosis-{date}/`.
>
> How to apply:
> 1. **Apply automatically via MCP** — I call `update_agent` and `update_sdlc_step`; you just confirm
> 2. **Copy manually** — open the files in the rewrite directory and copy them into the management UI
>
> Which do you choose?

## MCP Automatic Apply Flow

### ⚠️ Key safety rule: `update_agent_config` is a full replacement

**`autowonder.update_agent_config` is not a partial update — fields you do not pass are set to null by the server.**

This means: if you pass only `agentMd` and omit `roleCode`/`roleName`/`soulMd`, those fields are cleared.
The consequence of clearing `roleCode`: the agent loses its role identity in the downstream dispatch's roster, causing the handoff to be rejected by the runtime
("unknown handoff target") and breaking the whole chain.

**Lesson from testing (2026-08-24):** when updating agents 40013/40015 we passed only `agentMd`, resulting in `roleCode=null`.
When CR tried to hand off to QA, the runtime returned `"unknown handoff target \"QA\""` because the roster entry for 40015
had become `{"agentId":40015}` (no roleCode). The agent correctly fell back to handing off to a human, but QA was not dispatched automatically.

### The correct Agent update steps

```
1. First read the current configuration (to get the fields to preserve):
   autowonder.get_agent(workspaceId, id)
   → record: roleCode, roleName, businessBackground(soulMd), responsibilities(agentMd)

2. Merge the fields you want to change into the full payload:
   autowonder.update_agent_config(
     workspaceId,
     agentId,
     roleCode = <the value read from get_agent, or the new value you want>,
     roleName = <the value read from get_agent, or the new value you want>,
     soulMd   = <the value read from get_agent, or the new value you want>,
     agentMd  = <your full optimized text>
   )

3. Submit for review + publish:
   autowonder.submit_agent_for_review(workspaceId, id)
   autowonder.publish_agent(workspaceId, id)

4. Verify (after publishing):
   autowonder.get_agent_version(workspaceId, agentId, versionNo=<latest>)
   → confirm roleCode/roleName/soulMd are non-empty
```

**List of fields that must be passed (every time, no exceptions):**

| Field | Corresponding API parameter | Consequence if cleared |
|---|---|---|
| role code | `roleCode` | roster loses the role identity → handoff fails |
| role name | `roleName` | display anomaly in the management UI |
| Soul.md | `soulMd` | the agent loses its business background (the Business Background section disappears from the system prompt) |
| Agent.md | `agentMd` | the agent loses Scope/Boundaries/Scale |

### SDLC step update (no such risk)

`autowonder.update_sdlc_step` is a **partial update** — pass only the fields you want to change; the rest stay unchanged.
So changing only `instructionMd` does not affect `checklistJson`/`gatePolicyJson`.

```
autowonder.update_sdlc_step(workspaceId, sdlcId, stepId, instructionMd=<new content>)
→ checklistJson / gatePolicyJson keep their original values ✓
```

### The complete apply flow

1. **Agent update** (for each agent):
   - `get_agent` → record roleCode/roleName/soulMd
   - `update_agent_config` → **pass all fields in full** (including unchanged ones)
   - `submit_agent_for_review` → `publish_agent`
   - `get_agent_version` → verify non-empty

2. **SDLC step update** (for each step):
   - `update_sdlc_step` → pass only the fields to change (partial update)

3. If the SDLC is disabled/in draft state, prompt the user to re-enable it after the update

4. Output the apply result:
   ```
   ✓ Agent {name} updated (roleCode={code}, roleName={name}, soulMd={len} chars, agentMd={len} chars)
   ✓ SDLC step {id} "{name}" instructionMd updated
   ...
   ```

## Manual Copy Guidance

> Follow this order:
> 1. Open the AutoWonder management UI → agent management
> 2. Find {name} → edit → paste the content of `agent-profile.md` into the corresponding fields
> 3. Open SDLC management → find the corresponding SDLC → edit the steps
> 4. Paste each step's instructionMd/checklistJson/gatePolicyJson from `sdlc-steps.json` into the corresponding fields

## Verification Prompt

After applying:
> We recommend rerunning the same work item (or a new work item of the same type) to verify the effect.
> After the rerun, give me the new log paths and I can do a before/after comparison analysis.