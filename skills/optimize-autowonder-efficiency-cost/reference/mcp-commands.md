# MCP Call Reference

## Update an Agent Definition

> **⚠️ `update_agent_config` is a full replacement, not a partial update.**
> Fields you do not pass are set to null. **You must pass all fields every time**, even if you only want to change one.
> Clearing `roleCode` causes the agent to lose its role identity in the roster → the handoff is rejected by the runtime.

### The safe update flow

```json
// Step 1: first read the current configuration
{
  "method": "tools/call",
  "params": {
    "name": "autowonder.get_agent",
    "arguments": { "workspaceId": <int>, "id": <agentId> }
  }
}
// → record from the response: roleCode, roleName, businessBackground(=soulMd), responsibilities(=agentMd)

// Step 2: full update (merge the fields you want to change + the fields whose original values you keep)
{
  "method": "tools/call",
  "params": {
    "name": "autowonder.update_agent_config",
    "arguments": {
      "workspaceId": <int>,
      "agentId": <agentId>,
      "roleCode": "<required; keep from get_agent or a new value>",
      "roleName": "<required; keep from get_agent or a new value>",
      "soulMd": "<required; the full Business Background text>",
      "agentMd": "<required; the full Scope + Boundaries + Scale text>"
    }
  }
}

// Step 3: submit for review + publish
autowonder.submit_agent_for_review(workspaceId, id)
autowonder.publish_agent(workspaceId, id)

// Step 4: verify
autowonder.get_agent_version(workspaceId, agentId, versionNo=<latest>)
// → confirm roleCode/roleName/businessBackground are non-empty
```

## Update an SDLC Step
```json
{
  "method": "tools/call",
  "params": {
    "name": "autowonder.update_sdlc_step",
    "arguments": {
      "workspaceId": <int>,
      "sdlcId": <int>,
      "stepId": <int>,
      "instructionMd": "<the optimized instruction text>",
      "checklistJson": "[{\"id\":\"...\",\"text\":\"...\"}]",
      "gatePolicyJson": "{\"evidenceRequired\":true, ...}"
    }
  }
}
```

## Notes

### Agent update (dangerous operation)
- **`update_agent_config` is a full replacement** — omitting any field = clearing it. This is not a bug; it is the API semantics
- Required fields: `roleCode`, `roleName`, `soulMd`, `agentMd`. Not passing any one makes that field null
- Consequence of clearing `roleCode`: the agent has no role identity in the roster of subsequent dispatches, and runtime handoff validation rejects handoff requests targeting that roleCode
- After updating, **you must verify**: call `get_agent_version` to confirm the four fields are non-empty
- `update_agent` (not `update_agent_config`) may behave differently, but passing all fields in full is likewise recommended

### SDLC step update (safe operation)
- `update_sdlc_step` **is a partial update** — pass only the fields you want to change; the rest stay unchanged
- When the SDLC is in ACTIVE/ENABLED state, `checklistJson`/`gatePolicyJson` may not be updatable (disable first)
- `instructionMd` can be updated directly in some states (including ENABLED)
- `requiredArtifacts` uses prefix matching: a trailing `/` means a directory prefix (e.g., `"evidence/"`)
- `evidenceRequired: true` = the agent must declare at least one evidenceRef in completion_requested