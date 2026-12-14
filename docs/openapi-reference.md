# AutoWonder OpenAPI Reference

> The complete system management API list, for external system integration.

## General notes

| Item | Description |
|------|------|
| Base URL | `https://{host}:7001` |
| Authentication | Bearer JWT Token (obtained via `/api/auth/login`) |
| Request headers | `Authorization: Bearer <accessToken>`, `Content-Type: application/json` |
| Workspace context | The JWT carries the current workspace; switching workspaces requires calling `/api/workspaces/{id}/switch` for a new token |
| Unified response format | `{ "success": true, "code": "OK", "data": <T>, "message": "" }` |
| Pagination convention | `page` (starts at 1), `size` (default 20) |
| Access control | Workspace members use the three access levels `READ_ONLY < READ_WRITE < ADMIN`; identity tags do not participate in authorization |

---

## 1. Authentication (Auth)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/auth/register` | Public | Register |
| POST | `/api/auth/login` | Public | Log in |
| POST | `/api/auth/logout` | Login only | Log out |

### POST /api/auth/register
```json
// Request
{ "username": "string", "password": "string", "email": "string", "nickname": "string" }
// Response: UserVO
{ "id": 1, "username": "...", "email": "...", "nickname": "..." }
```

### POST /api/auth/login
```json
// Request
{ "username": "string", "password": "string" }
// Response: LoginResponse
{ "accessToken": "jwt...", "refreshToken": "...", "expiresIn": 7200, "user": { UserVO } }
```

### POST /api/auth/logout
```json
// Request
{ "refreshToken": "string" }
```

---

## 2. Workspace management (Workspace)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/workspaces` | Login only | Create a workspace |
| GET | `/api/workspaces/mine` | Login only | List workspaces I have joined |
| POST | `/api/workspaces/{id}/switch` | Login only | Switch the current workspace (returns a new token) |
| GET | `/api/workspaces/current` | READ_ONLY | Get current workspace information |
| GET | `/api/workspaces/current/membership` | READ_ONLY | Get the current member's access level and identity tags |
| GET | `/api/workspaces/current/members` | ADMIN | List workspace members |
| GET | `/api/workspaces/current/member-candidates` | ADMIN | Search global users available to add |
| POST | `/api/workspaces/current/members` | ADMIN | Add a member, default `READ_ONLY` |
| DELETE | `/api/workspaces/current/members/{userId}` | ADMIN | Remove a member |
| PUT | `/api/workspaces/current/members/{userId}/access-level` | ADMIN | Change a member's access level |
| PUT | `/api/workspaces/current/members/{userId}/identity-tags` | ADMIN | Change a member's identity tags |
| POST | `/api/workspaces/current/owner/transfer` | ADMIN | Transfer workspace ownership |

### POST /api/workspaces
```json
// Request
{ "name": "string", "description": "string", "background": "string" }
// Response: WorkspaceVO
```

### POST /api/workspaces/{id}/switch
```json
// Response: SwitchWorkspaceResponse
{ "accessToken": "new-jwt...", "accessLevel": "READ_ONLY|READ_WRITE|ADMIN" }
```

### POST /api/workspaces/current/members
```json
// Request
{ "userId": 10001 }
```

### PUT /api/workspaces/current/members/{userId}/access-level
```json
{ "accessLevel": "READ_ONLY|READ_WRITE|ADMIN" }
```

### PUT /api/workspaces/current/members/{userId}/identity-tags
```json
{ "identityTags": ["Requirement admin", "Clarifier"] }
```

---

## 3. Workspace access levels

| Level | Capabilities |
|------|------|
| READ_ONLY | View workspace business data, logs, insights, comments, and artifacts |
| READ_WRITE | Includes read-only capabilities, plus creating, modifying, deleting, reviewing, and running workspace business |
| ADMIN | Includes read-write capabilities, plus managing members, owner, system settings, external integrations, and executors |

Identity tags are only for task collaboration and people identification; they grant no access capabilities. Long-lived MCP tokens are **users' personal assets**: they are not bound to a workspace and store no per-token permission ceiling; when calling workspace-domain tools, the membership level resolved in real time by `(workspaceId, userId)` is the effective level. Work item dispatch tokens are fixed at `READ_WRITE` and remain constrained by the work item, dispatch, and validity period.

### Long-lived MCP tokens (personal assets)

| Method | Path | Access requirement | Description |
|------|------|----------|------|
| POST | `/api/mcp/tokens` | Own resources (login only; no current workspace required) | Create your own long-lived personal token |
| GET | `/api/mcp/tokens` | Own resources (login only; no current workspace required) | List all your personal tokens |
| DELETE | `/api/mcp/tokens/{id}` | Own resources (login only; no current workspace required) | Revoke your token |
| GET | `/api/mcp/tokens/tools` | Own resources (login only; no current workspace required) | Get the MCP tool catalog |
| GET | `/api/mcp/tokens/platform-skills` | Own resources (login only; no current workspace required) | Get the platform skill catalog |

```json
// POST /api/mcp/tokens
{ "name": "Codex" }
// Response: IssuedMcpTokenVO; the plaintext token is returned only once
{ "id": 10000, "name": "Codex", "tokenPrefix": "awmcp_abcd", "token": "awmcp_..." }
```

The request body no longer accepts `accessLevel`, and the response no longer returns `accessLevel` / `effectiveAccessLevel`.

#### Connection flow

1. Create a personal token under "Personal settings -> MCP tokens" (no need to select a workspace first).
2. Call `autowonder.list_projects` to discover the workspaces you can access and your permission levels.
3. Pass `workspaceId` (required, positive integer) when calling workspace-domain tools.
4. Permissions follow your real-time membership level in that `workspaceId`: leaving the workspace or being downgraded takes effect immediately.

`autowonder.list_projects`, `autowonder.inspect_skill_package`, `autowonder.list_platform_skills`
do not access workspace data and need no `workspaceId`; all other tools require `workspaceId`.

A missing `workspaceId` or a non-positive-integer `workspaceId` returns `PARAM_INVALID`; not being a valid member of the target workspace returns `WORKSPACE_NOT_MEMBER`;
an insufficient membership level returns `NO_PERMISSION`.

Dispatch / conversation tokens remain locked to their own workspace: omitting `workspaceId` uses that workspace, and passing another workspace's
`workspaceId` returns `NO_PERMISSION`.

The client MCP endpoint prefers the "Deployment domain" saved in platform branding configuration (`domain` in `PUT /api/platform/branding`), falling back to the deployment property `autowonder.public-base-url` when unset; saving the domain takes effect immediately without a restart. Workspace administrators cannot modify this address. The WebSocket address in executor startup commands is derived from the same address.

### Platform branding configuration

| Method | Path | Access requirement | Description |
|------|------|----------|------|
| GET | `/api/platform/branding/public` | Public | Get public branding and the canonical MCP endpoint |
| GET | `/api/platform/branding/logo` | Public | Get the logo |
| GET | `/api/platform/branding` | ADMIN | Get branding management configuration |
| PUT | `/api/platform/branding` | ADMIN | Update the platform name, theme color, and display domain |
| POST | `/api/platform/branding/logo` | ADMIN | Upload the logo |

```json
// PUT /api/platform/branding
{ "platformName": "AutoWonder", "themeKey": "aliyun-orange",
  "primaryColor": "#f97316", "domain": "https://auto-wonder.example.com" }
```

`mcpBaseUrl` is dynamically derived from the branding configuration's `domain` and the deployment property `autowonder.public-base-url` (the domain when configured, otherwise the deployment address); it is not a field of the branding update request and cannot be rewritten directly through the branding update API. The value changes immediately after saving or clearing `domain`.

---

## 4. Agent management (Agent)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/agents` | READ_WRITE | Create an agent |
| GET | `/api/agents/{id}` | READ_ONLY | Get agent details |
| GET | `/api/agents` | READ_ONLY | List agents |
| PUT | `/api/agents/{id}/config` | READ_WRITE | Edit configuration (produces a new draft version) |
| POST | `/api/agents/{id}/submit` | READ_WRITE | Submit for approval |
| POST | `/api/agents/{id}/approve` | READ_WRITE | Approve |
| POST | `/api/agents/{id}/reject` | READ_WRITE | Reject |
| POST | `/api/agents/{id}/rollback` | READ_WRITE | Roll back to a specified version |
| POST | `/api/agents/{id}/offline` | READ_WRITE | Take offline |
| GET | `/api/agents/{id}/versions` | READ_ONLY | Version list |
| GET | `/api/agents/{id}/versions/{versionNo}` | READ_ONLY | Get a specified version |
| POST | `/api/agents/{id}/repos` | READ_WRITE | Add repository permission |
| DELETE | `/api/agents/{id}/repos/{repoId}` | READ_WRITE | Remove repository permission |
| POST | `/api/agents/{id}/skills` | READ_WRITE | Bind a skill |
| DELETE | `/api/agents/{id}/skills/{skillId}` | READ_WRITE | Unbind a skill |
| POST | `/api/agents/{id}/memories` | READ_WRITE | Bind a memory |
| DELETE | `/api/agents/{id}/memories/{memoryId}` | READ_WRITE | Unbind a memory |
| GET | `/api/agents/{id}/memories` | READ_ONLY | Get the bound memory list |
| GET | `/api/agents/{id}/squads` | READ_ONLY | Get the squads it belongs to |

### POST /api/agents
```json
// Request
{ "name": "string", "avatarUrl": "string", "roleName": "string", "roleCode": "string",
  "businessBackground": "string", "responsibilities": "string" }
// Response: AgentVO
```

### PUT /api/agents/{id}/config
```json
// Request
{ "roleName": "string", "roleCode": "string", "businessBackground": "string",
  "responsibilities": "string", "sdlcId": 1,
  "evolutionMode": "MANUAL|ASSISTED|AUTO_PROPOSAL" }
// Response: AgentVersionVO
```

`evolutionMode` controls the server-side self-evolution entry after this agent uploads a `learning_delta`:

| Mode | Effect |
|---|---|
| MANUAL | Only saves the artifact; no automatic Memory accumulation and no automatic Evolution Proposal |
| ASSISTED | Default mode. Automatically generates pending-review Memory / Proposals; Proposals enter Bayesian Trial but never write active assets automatically |
| AUTO_PROPOSAL | Automatically generates candidates that enter Bayesian Trial; after a Trial reaches ADOPT an explicit release is possible, still never silently writing active assets |

### POST /api/agents/{id}/approve | /reject
```json
{ "comment": "string" }
```

### POST /api/agents/{id}/rollback
```json
{ "versionNo": 2 }
```

### POST /api/agents/{id}/repos
```json
{ "repoId": 1, "permLevel": "READ|WRITE" }
```

### POST /api/agents/{id}/skills
```json
{ "skillId": 1 }
```

### POST /api/agents/{id}/memories
```json
{ "memoryId": 1, "source": "MANUAL|AUTO" }
```

### GET /api/agents?status=&page=1&size=20
| Parameter | Type | Required | Description |
|------|------|------|------|
| status | string | No | Filter by status |
| page | int | No | Page number (default 1) |
| size | int | No | Items per page (default 20) |

---

## 5. Squad management (Squad)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/squads` | READ_WRITE | Create a squad |
| GET | `/api/squads/{id}` | READ_ONLY | Get a squad |
| GET | `/api/squads` | READ_ONLY | List squads |
| PUT | `/api/squads/{id}` | READ_WRITE | Update a squad |
| DELETE | `/api/squads/{id}` | READ_WRITE | Delete a squad |
| GET | `/api/squads/{id}/members` | READ_ONLY | List squad members (agents) |
| POST | `/api/squads/{id}/members` | READ_WRITE | Add members |
| DELETE | `/api/squads/{id}/members/{agentId}` | READ_WRITE | Remove a member |
| GET | `/api/squads/{id}/copy-check` | READ_ONLY | Copy feasibility check (dependencies and member versions) |
| GET | `/api/squads/{id}/copy-targets` | READ_ONLY | List target workspaces available for copying (`keyword`/`page`/`size`) |
| POST | `/api/squads/{id}/copy` | READ_WRITE | Copy the squad and associated configuration across workspaces |

### POST /api/squads
```json
{ "name": "string", "description": "string", "ownerId": 1 }
```

### PUT /api/squads/{id}
```json
{ "name": "string", "description": "string", "ownerId": 1, "debugLogEnabled": true }
```
> `debugLogEnabled` is optional; when omitted/null the current database value is kept (COALESCE). Once enabled, every dispatch turn of the squad's agents collects full debug logs, effective from the next turn (the switch is frozen into the dispatch row at dispatch packaging; mid-flight changes do not affect already-created dispatches). The SquadVO returned by GET /api/squads and GET /api/squads/{id} includes the `debugLogEnabled` boolean field.

### POST /api/squads/{id}/members
```json
{ "agentIds": [1, 2, 3] }
```
> Written only after batch validation: if any id is not a non-deleted agent in this workspace, the whole batch is rejected (15004); no partial joins.

### GET /api/squads/{id}/copy-check
```json
// Response: CopyCheckResultVO
// { "eligible": false,
//   "missingOnlineVersions": [ { "agentId": 9, "agentName": "Draft agent" } ],
//   "missingDependencies": [ "agent#40474", "skill#3" ] }
```
> `eligible` is true only when all members have online versions and there are no dangling dependencies; `missingDependencies` lists invalid references (agent#/skill#/plugin#/environment_variable#/sdlc#).

### POST /api/squads/{id}/copy
```json
{ "requestId": "string(<=64)", "targetWorkspaceIds": [2, 3] }
// Response: CopySquadResultVO
// { "requestId": "string", "results": [ { "workspaceId": 2, "workspaceName": "string",
//   "success": true, "squadId": 15, "errorCode": null, "message": null } ] }
```
> Idempotent: replaying the same `requestId` returns the existing result; a mismatched request fingerprint (source workspace + squad + target set) rejects the whole request (35005).
> Independent transaction per target: a single target's failure (35004/35006) does not affect the others; failed targets' resource cleanup status is recorded in the operation record.
> Copied content: the squad, members, agents' online versions, workflows and steps, capabilities (skills/MCP packages), referenced environment variables and executors;
> secrets undergo reference rewriting only (decrypt → re-encrypt); plaintext never enters responses, logs, or operation records. At most 20 target workspaces; an empty target list returns 35002, exceeding the limit returns 35008.

---

## 6. Work item management (Workitem)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/workitems` | READ_WRITE | Create a work item |
| GET | `/api/workitems/{id}` | READ_ONLY | Get work item details |
| GET | `/api/workitems` | READ_ONLY | List work items |
| POST | `/api/workitems/{id}/transition` | READ_WRITE | Status transition |
| PUT | `/api/workitems/{id}/assignee` | READ_WRITE | Assign/dispatch |
| PUT | `/api/workitems/{id}/content` | READ_WRITE | Update title/content |
| POST | `/api/workitems/{id}/comments` | READ_WRITE | Add a comment |
| GET | `/api/workitems/{id}/comments` | READ_ONLY | Get the comment list |
| GET | `/api/workitems/{id}/timeline` | READ_ONLY | Event timeline |
| GET | `/api/workitems/{id}/unified-timeline` | READ_ONLY | Unified timeline (comments + events) |
| GET | `/api/workitems/{id}/delivery-progress` | READ_ONLY | Delivery progress |
| GET | `/api/workitems/{id}/participants` | READ_ONLY | Participant list |
| POST | `/api/workitems/{id}/external-sync` | READ_WRITE | Sync to an external system |

### POST /api/workitems
```json
{ "workType": "TASK|BUG|STORY", "title": "string", "contentMd": "markdown...", "priority": 1 }
// Response: WorkitemVO
```

### GET /api/workitems
| Parameter | Type | Required | Description |
|------|------|------|------|
| workType | string | No | TASK / BUG / STORY |
| statusNodeId | long | No | Filter by status node |
| assigneeType | string | No | AGENT / SQUAD |
| assigneeRef | long | No | Assignee object ID |
| page | int | No | Default 1 |
| size | int | No | Default 20 |

### POST /api/workitems/{id}/transition
```json
{ "toNodeId": 3 }
```

### PUT /api/workitems/{id}/assignee
```json
{ "assigneeType": "AGENT|SQUAD", "assigneeRef": 1, "sdlcId": 1, "squadId": 2 }
```

### PUT /api/workitems/{id}/content
```json
{ "title": "string", "contentMd": "string" }
```

### POST /api/workitems/{id}/comments
```json
{ "contentMd": "comment content in markdown" }
```

---

## 7. Work item clarification (Clarification)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/workitems/{workitemId}/clarification` | READ_ONLY | Get the clarification document |
| PUT | `/api/workitems/{workitemId}/clarification` | READ_WRITE | Update the clarification document |

### PUT /api/workitems/{workitemId}/clarification
```json
{ "contentMd": "string" }
```

---

## 8. Dispatch records (Dispatch)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/dispatches` | READ_ONLY | List dispatch records |
| GET | `/api/dispatches/{id}` | READ_ONLY | Get a single dispatch's details |

### GET /api/dispatches
| Parameter | Type | Required | Description |
|------|------|------|------|
| page | int | No | Default 1 |
| page_size | int | No | Default 50 |
| status | string | No | Status filter |
| agent_id | long | No | Filter by agent |
| workitem_id | long | No | Filter by work item |
| time_range | string | No | Time range (default 30d) |

---

## 9. Executor management (Executor)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/agents/{agentId}/executors` | ADMIN | Create an executor for an agent |
| GET | `/api/agents/{agentId}/executors` | READ_ONLY | List an agent's executors |
| GET | `/api/executors` | READ_ONLY | List all executors |
| GET | `/api/executors/{id}/token` | ADMIN | Get the executor token |
| DELETE | `/api/executors/{id}` | ADMIN | Delete an executor |

### POST /api/agents/{agentId}/executors
```json
{ "name": "string", "clientKind": "CLAUDE_CODE|CUSTOM" }
// Response: IssuedExecutorVO (includes the token, visible only at creation)
```

---

## 10. Repository management (Repository)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/repos` | READ_WRITE | Create a repository |
| POST | `/api/repos/test-connection` | READ_WRITE | Test repository connection |
| GET | `/api/repos` | READ_ONLY | List repositories |
| GET | `/api/repos/{id}` | READ_ONLY | Get repository details |
| PUT | `/api/repos/{id}` | READ_WRITE | Update a repository |
| DELETE | `/api/repos/{id}` | READ_WRITE | Delete a repository |
| POST | `/api/repos/{id}/scan` | READ_WRITE | Trigger a repository scan |
| GET | `/api/repos/{id}/conclusion` | READ_ONLY | Get the scan conclusion |
| PUT | `/api/repos/{id}/conclusion` | READ_WRITE | Update the scan conclusion |
| GET | `/api/repos/relations` | READ_ONLY | List repository relations |
| POST | `/api/repos/relations` | READ_WRITE | Create a repository relation |
| DELETE | `/api/repos/relations/{id}` | READ_WRITE | Delete a repository relation |

### POST /api/repos
```json
{ "name": "string", "url": "git@...", "defaultBranch": "master", "description": "string" }
```

### POST /api/repos/test-connection
```json
{ "name": "string", "url": "git@...", "defaultBranch": "master" }
// Reuses the local machine's git permissions; accepts no credentials
// Response: RepoConnectionTestResult
```

### PUT /api/repos/{id}/conclusion
```json
{ "purpose": "string", "keyBusiness": "string", "upstreams": "string",
  "downstreams": "string", "summaryMd": "string" }
```

### POST /api/repos/relations
```json
{ "fromRepoId": 1, "toRepoId": 2, "relationType": "DEPENDS_ON|UPSTREAM|DOWNSTREAM",
  "description": "string", "aiSessionId": 1 }
```

### GET /api/repos/relations?repoId=1
| Parameter | Type | Required | Description |
|------|------|------|------|
| repoId | long | No | Filter by repository; omit to return all in the workspace |

---

## 11. Skill management (Skill)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/skills` | READ_WRITE | Create a skill |
| GET | `/api/skills/{id}` | READ_ONLY | Get a skill |
| GET | `/api/skills` | READ_ONLY | List skills |
| PUT | `/api/skills/{id}` | READ_WRITE | Update a skill |
| DELETE | `/api/skills/{id}` | READ_WRITE | Delete a skill |

### POST /api/skills
```json
{ "type": "MCP_SERVER|TOOL|PROMPT", "name": "string",
  "installSpec": "npm:@org/pkg | url:https://...", "description": "string" }
```

### GET /api/skills?type=&page=1&size=20

---

## 12. Memory management (Memory)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/memories` | READ_WRITE | Create a memory |
| GET | `/api/memories` | READ_ONLY | List memories |
| GET | `/api/memories/{id}` | READ_ONLY | Get memory details |
| PUT | `/api/memories/{id}` | READ_WRITE | Update a memory |
| DELETE | `/api/memories/{id}` | READ_WRITE | Delete a memory |
| POST | `/api/memories/{id}/review` | READ_WRITE | Review a memory |
| GET | `/api/memories/reviews` | READ_ONLY | Pending-review memory list |
| POST | `/api/memories/from-artifact` | READ_WRITE | Import a memory from an artifact |

### POST /api/memories
```json
{ "scope": "ORG|SQUAD|AGENT", "ownerRef": 1, "type": "FACT|RULE|PROCESS",
  "title": "string", "contentMd": "string" }
```

### GET /api/memories
| Parameter | Type | Required | Description |
|------|------|------|------|
| scope | string | No | ORG / SQUAD / AGENT |
| ownerRef | long | No | Owner object ID |
| type | string | No | FACT / RULE / PROCESS |
| status | string | No | PENDING / APPROVED / REJECTED |
| page | int | No | Default 1 |
| size | int | No | Default 20 |

### POST /api/memories/{id}/review
```json
{ "decision": "ADOPT|REJECT", "editedContentMd": "string (optional revision)",
  "scope": "ORG|SQUAD|AGENT", "ownerRef": 1, "comment": "string" }
```

Pending-review memories produced by `memory_delta` default to `scope=AGENT, ownerRef=<reportingAgentId>`. During review, `scope/ownerRef` can keep the memory at agent level or promote it to a squad/workspace-global memory. If the agent's `evolutionMode=MANUAL`, `memory_delta` is retained only as an artifact and does not enter the pending-review memory pool.

### POST /api/memories/from-artifact
```json
{ "artifactId": 1, "scope": "ORG", "ownerRef": null,
  "title": "string", "contentMd": "string", "type": "FACT" }
```

### MCP memory tools

While executing SDLC steps, agents read and write the same memory store directly through the built-in `autowonder` MCP server, without going through learning delta files: `autowonder.create_memory` / `search_memories` / `get_memory` / `update_memory` / `deprecate_memory` / `delete_memory`. Memories written via MCP have `source=MCP`, `status=PENDING`; provenance (`dispatchId` / `workitemId` / `agentId`) is derived server-side from the dispatch token and written to `sourceRef`. They coexist in parallel with the `LEARNING_DELTA` source and share the same review queue. Tool inputs/outputs and call examples: [MCP Memory Management](mcp-memory-management.md).

Personal MCP memory operations use the current memory page's topic/index services: regular members can read; users with workspace write access who are administrators or hold WRITE grants on the target store can edit. Operations are audited as USER; edit/delete require expectedVersion and idempotencyKey and do not use the legacy PENDING review flow. Personal token parameters and examples: [Personal MCP memory management](personal-mcp-memory.md).

### MCP collaboration and configuration tools

Work item watching and collaboration queries, environment variable listing/editing and binding, agent memory binding, squad information updates, skill package file viewing/download and MCP connection testing, and executor model upgrade policy and launch command preview are all exposed as built-in `autowonder` MCP tools; permission and sanitization boundaries: [MCP collaboration and configuration tools](mcp-collaboration-and-config-tools.md).

---

## 13. SDLC workflow management (Software Delivery Lifecycle)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/sdlcs` | READ_WRITE | Create an SDLC workflow |
| GET | `/api/sdlcs/{id}` | READ_ONLY | Get workflow details |
| GET | `/api/sdlcs` | READ_ONLY | List workflows |
| PUT | `/api/sdlcs/{id}` | READ_WRITE | Update a workflow |
| DELETE | `/api/sdlcs/{id}` | READ_WRITE | Delete a workflow |
| POST | `/api/sdlcs/{id}/steps` | READ_WRITE | Add a step |
| PUT | `/api/sdlcs/{id}/steps/{stepId}` | READ_WRITE | Update a step |
| DELETE | `/api/sdlcs/{id}/steps/{stepId}` | READ_WRITE | Delete a step |
| PUT | `/api/sdlcs/{id}/steps/reorder` | READ_WRITE | Reorder steps |
| POST | `/api/sdlcs/{id}/enable` | READ_WRITE | Enable a workflow |
| POST | `/api/sdlcs/{id}/disable` | READ_WRITE | Disable a workflow |

### POST /api/sdlcs
```json
{ "name": "string", "description": "string", "workType": "TASK|BUG|STORY" }
```

### GET /api/sdlcs?workType=&status=&page=1&size=20

### POST /api/sdlcs/{id}/steps
```json
{ "stepOrder": 1, "name": "string", "kind": "AI|MANUAL|GATE",
  "instructionMd": "string", "checklistJson": "string", "gatePolicyJson": "string",
  "required": true, "timeoutSeconds": 3600, "retryBudget": 3,
  "code": "unique-step-code", "handlerType": "AGENT|SQUAD",
  "handlerRoleRef": "string", "statusOnEnterCode": "IN_PROGRESS",
  "onSuccess": "NEXT|COMPLETE", "onFail": "RETRY|BLOCK" }
```

### PUT /api/sdlcs/{id}/steps/reorder
```json
{ "stepIds": [3, 1, 2] }
```

### POST /api/sdlcs/{id}/enable?statusTemplateId=1

---

## 14. Status template management (Status Template)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/status-templates?workType=TASK` | READ_ONLY | List templates |
| GET | `/api/status-templates/{id}` | READ_ONLY | Get template details |
| POST | `/api/status-templates` | READ_WRITE | Create a template |
| PUT | `/api/status-templates/{id}` | READ_WRITE | Update a template |
| DELETE | `/api/status-templates/{id}` | READ_WRITE | Delete a template |
| GET | `/api/status-templates/{id}/nodes` | READ_ONLY | List status nodes |
| POST | `/api/status-templates/{id}/nodes` | READ_WRITE | Create a node |
| PUT | `/api/status-templates/{id}/nodes/{nodeId}` | READ_WRITE | Update a node |
| DELETE | `/api/status-templates/{id}/nodes/{nodeId}` | READ_WRITE | Delete a node |
| GET | `/api/status-templates/{id}/transitions` | READ_ONLY | List transition rules |
| POST | `/api/status-templates/{id}/transitions` | READ_WRITE | Create a transition |
| PUT | `/api/status-templates/{id}/transitions/{tid}` | READ_WRITE | Update a transition |
| DELETE | `/api/status-templates/{id}/transitions/{tid}` | READ_WRITE | Delete a transition |

### POST /api/status-templates
```json
{ "workType": "TASK", "name": "Default task flow" }
```

### POST /api/status-templates/{id}/nodes
```json
{ "code": "IN_PROGRESS", "name": "In progress", "category": "TODO|IN_PROGRESS|DONE", "sort": 1 }
```

### POST /api/status-templates/{id}/transitions
```json
{ "fromNodeId": 1, "toNodeId": 2, "name": "Start processing" }
```

---

## 15. AI sessions (AI Session)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/ai/sessions` | READ_WRITE | Create an AI session |
| GET | `/api/ai/sessions/{id}` | READ_ONLY | Get session details |
| POST | `/api/ai/sessions/{id}/messages` | READ_WRITE | Append a message |
| POST | `/api/ai/sessions/{id}/confirm` | READ_WRITE | Confirm the result |
| POST | `/api/ai/sessions/{id}/cancel` | READ_WRITE | Cancel the session |

### POST /api/ai/sessions
```json
{ "scene": "REPO_SCAN|WORKITEM_ASSIST", "bizRefType": "REPO|WORKITEM",
  "bizRefId": 1, "input": "user input content" }
// Response: Long (sessionId)
```

### POST /api/ai/sessions/{id}/messages
```json
{ "content": "appended message content" }
```

### POST /api/ai/sessions/{id}/confirm
```json
{ "resultJson": "{\"accepted\": true, ...}" }
```

---

## 16. Artifact management (Artifact)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/workitems/{id}/artifacts` | READ_ONLY | List a work item's artifacts |
| GET | `/api/artifacts/{id}/download` | READ_ONLY | Get an artifact download URL |

### Daemon upload APIs (internal)

| Method | Path | Authentication | Description |
|------|------|----------|------|
| POST | `/api/daemon/dispatches/{dispatchId}/artifacts` | Daemon/dispatch credentials | Executor uploads artifacts |
| POST | `/api/daemon/dispatches/{dispatchId}/debug-log-upload` | Daemon/dispatch credentials | Debug log direct-upload signing (returns objectKey + presignPut uploadUrl, TTL 20min) |

Parameters: `token` (query), `idempotencyKey` (query, optional), `filesMetadata` (query, JSON array), `files` (multipart)

debug-log-upload request body: `{ "sizeBytes": 123, "sha256": "<64hex>", "truncated": false, "dispatchStatus": "SUCCEEDED|FAILED|TIMEOUT|CANCELED" }`; response: `{ "objectKey", "uploadUrl", "expiresAt", "alreadyUploaded" }` (when already UPLOADED, uploadUrl/expiresAt are null and alreadyUploaded=true, idempotent); errors (validation order fixed 404→403→409→422→400): 400 invalid body (dispatchStatus not in the enum / negative sizeBytes / sha256 not bare 64-digit hex), 403 token/ownership mismatch, 404 dispatch does not exist, 409 not terminal, 422 debug not enabled, 503 signing failure (DB/OSS exception). When direct upload is unreachable, the relay fallback reuses the uplink artifacts channel with file path `debug/{roleCode}-{dispatchId}.log.gz`; the server recognizes the `debug/` prefix → DEBUG_LOG type and rearranges it into the same canonical objectKey as direct upload.

### Debug log queries

| Method | Path | Access requirement | Description |
|------|------|----------|------|
| GET | `/api/debug-logs` | READ_ONLY | Query debug log registrations by execution subject/agent/time (UPLOADED rows include a presignGet download URL, TTL 10min) |

Parameters: `sourceType` (WORKITEM|SCHEDULED_TASK_RUN, required), `sourceId` (required), `agentId` (optional), `since` (epoch ms, optional), `page` (default 1), `size` (default 50, max 200). Response data is `DebugLogVO[]`: `{ id, sourceType, sourceId, dispatchId, agentId, runNo, dispatchStatus, objectKey, sizeBytes, sha256, truncated, uploadChannel, status, errorMessage, gmtCreate, downloadUrl }` (downloadUrl is non-null only for UPLOADED rows).

---

## 17. Notification management (Notification)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/notifications` | Own resources | List notifications |
| GET | `/api/notifications/unread-count` | Own resources | Unread count |
| POST | `/api/notifications/{id}/read` | Own resources | Mark as read |
| POST | `/api/notifications/read-all` | Own resources | Mark all as read |
| GET | `/api/notifications/prefs` | Own resources | Get notification preferences |
| PUT | `/api/notifications/prefs` | Own resources | Update notification preferences |

### GET /api/notifications?status=UNREAD&page=1&size=20

### PUT /api/notifications/prefs
```json
{ "items": [
    { "type": "DISPATCH_COMPLETE", "inApp": true, "dingtalk": false },
    { "type": "WORKITEM_ASSIGNED", "inApp": true, "dingtalk": true }
] }
```

---

## 18. AI usage management (AI Usage)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/ai-usage` | READ_ONLY | Usage list |
| GET | `/api/ai-usage/quota` | ADMIN | Get the quota |
| PUT | `/api/ai-usage/quota` | ADMIN | Update the quota |

### GET /api/ai-usage?period=2024-07

### PUT /api/ai-usage/quota
```json
{ "maxCalls": 10000, "maxTokens": 5000000, "concurrencyLimit": 5 }
```

---

## 19. Insights panel (Insights)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/insights/metrics` | READ_ONLY | Aggregated metrics |
| GET | `/api/insights/audit` | READ_ONLY | Risk audit |
| GET | `/api/insights/workers` | READ_ONLY | Worker list |

### GET /api/insights/metrics?worker_id=1&time_range=30d
### GET /api/insights/audit?page=1&page_size=50&risk_level=HIGH&worker_id=1&time_range=30d

---

## 20. Audit logs (Audit Log)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/audit-logs` | READ_ONLY | Search audit logs |
| GET | `/api/audit-logs/count` | READ_ONLY | Log count |

### GET /api/audit-logs
| Parameter | Type | Required | Description |
|------|------|------|------|
| module | string | No | Module |
| action | string | No | Action |
| actorId | long | No | Operator |
| targetType | string | No | Target type |
| targetId | long | No | Target ID |
| startTime | string | No | Start time |
| endTime | string | No | End time |
| keyword | string | No | Keyword |
| page | int | No | Default 1 |
| size | int | No | Default 20 |

---

## 21. System settings (System Settings)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/settings/{group}` | ADMIN | Get a settings group |
| PUT | `/api/settings/{group}` | ADMIN | Update a settings group |

### PUT /api/settings/{group}
```json
{ "items": [
    { "key": "concurrent_dispatches", "valueJson": "5", "secret": false },
    { "key": "api_key", "valueJson": "\"sk-xxx\"", "secret": true }
] }
```

---

## 22. External integration — Aone (Integration)

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/integrations/aone/bindings/test` | ADMIN | Test the Aone connection |
| POST | `/api/integrations/aone/bindings` | ADMIN | Create a binding |
| GET | `/api/integrations/aone/bindings` | ADMIN | List bindings |
| POST | `/api/integrations/aone/projects/search` | ADMIN | Search Aone projects |
| POST | `/api/integrations/aone/projects/{projectId}/members` | ADMIN | List project members |
| POST | `/api/integrations/aone/bindings/{id}/sync-now` | ADMIN | Sync now |
| POST | `/api/integrations/aone/outbox/dispatch-now` | ADMIN | Manually trigger the outbox |

### POST /api/integrations/aone/bindings
```json
{ "baseUrl": "https://{aone-host}", "clientKey": "string",
  "accessSecret": "string", "regionId": "string",
  "externalProjectId": "string", "externalProjectName": "string",
  "writebackStaffId": "string", "pollIntervalSeconds": 300, "enabled": true }
```

### POST /api/integrations/aone/bindings/{id}/sync-now
```json
{ "issueIds": ["ISSUE-123", "ISSUE-456"] }
```

---

## 23. Self-evolution Trial (Evolution Trial)

The main self-evolution path is the Bayesian Trial: `/api/evolution/orchestrate` creates a candidate that enters `TRIAL`. Subsequent real tasks write candidate outcomes back as evidence, and the server compares the candidate posterior against the baseline posterior frozen when the Trial was created. The new version recommends generating a stable `taskPatternKey` from `taskType + primaryRepoGroup + operation`, and supports Bayesian credit assignment across multiple assets involved in the same task via `assetUsage`.

| Method | Path | Access requirement | Description |
|------|------|------|------|
| POST | `/api/evolution/orchestrate` | READ_WRITE | Record root evidence; after the Bayesian policy triggers, create a proposal and enter Trial |
| POST | `/api/evolution/proposals/{id}/trial/start` | READ_WRITE | Manually put an existing proposal into Trial |
| POST | `/api/evolution/proposals/{id}/trial/evidence` | READ_WRITE | Record the candidate's PASS/FAIL in a real task |
| POST | `/api/evolution/proposals/{id}/trial/decide` | READ_WRITE | Decide CONTINUE_TRIAL / ADOPT / REJECT from the Bayesian posterior |
| POST | `/api/evolution/proposals/{id}/release` | READ_WRITE | Write active assets only after replay PASS or Trial ADOPT |

### POST /api/evolution/proposals/{id}/trial/evidence
```json
{ "rawOutcome": "PASS|FAIL", "sourceType": "AUTHORITATIVE_SYSTEM|HUMAN_REVIEW",
  "sourceRef": "dispatch:123", "idempotencyKey": "dispatch:123:trial",
  "evidenceJson": "{\"summary\":\"real task outcome\"}" }
```

The Trial decision response includes:

```json
{
  "decision": "CONTINUE_TRIAL|ADOPT|REJECT",
  "posteriorWinProbability": 0.92,
  "posteriorLoseProbability": 0.03,
  "expectedLift": 0.18
}
```

## 24. External work item generic reporting API v1

| Method | Path | Permission | Description |
|------|------|------|------|
| POST | `/api/v1/external/workitems/import` | workitem:write | External systems actively report standardized work items |
| GET | `/api/v1/external/workitems/import-records` | workitem:read | Query import records |

### POST /api/v1/external/workitems/import

`sourceSystem + externalWorkitemId` is the idempotency identifier. On duplicate reports, `updateExisting` defaults to `true`, updating only local content such as title/body without resetting local workflow state; passing `false` skips the update and returns `duplicate=true`.

`fieldMappings` keys are external field names in `extensions`, values are standard field names. When standard fields are missing, the import service fills `sourceSystem`, `externalWorkitemId`, `externalProjectId`, `title`, `description`, `type`, `priority`, `assignee`, `creator`, `status`, `sourceUrl`, etc. from `extensions` per the mappings; the mappings themselves are persisted with the import record for traceability.

```json
{
  "sourceSystem": "JIRA",
  "externalWorkitemId": "PROJ-123",
  "externalProjectId": "PROJ",
  "title": "Unclear prompt when payment fails",
  "description": "After a payment timeout, the user cannot tell whether to retry.",
  "type": "BUG",
  "priority": 1,
  "assignee": "zhangsan",
  "creator": "lisi",
  "status": "Open",
  "sourceUrl": "https://jira.example.com/browse/PROJ-123",
  "attachments": [
    { "name": "screenshot.png", "url": "https://files.example.com/screenshot.png", "contentType": "image/png", "size": 1024 }
  ],
  "fieldMappings": { "severity": "priority" },
  "extensions": { "severity": "S1", "component": "payment" },
  "updateExisting": true,
  "requestId": "req-20260719-001"
}
```

Successful response:

```json
{
  "workitemId": 10001,
  "importRecordId": 10000,
  "sourceSystem": "JIRA",
  "externalWorkitemId": "PROJ-123",
  "created": true,
  "updated": false,
  "duplicate": false
}
```

Explicit error responses follow the unified `Result`: not signed in `10401`, no permission `10403`, missing `sourceSystem/externalWorkitemId/title/type` returns `10001`, unsupported type returns `13001`, all with `traceId`.

### GET /api/v1/external/workitems/import-records

Query parameters: `sourceSystem`, `externalWorkitemId`, `status`, `page`, `size`. `status` can be `CREATED`, `UPDATED`, `DUPLICATE`, `FAILED`.

Returned records include the source system, external work item ID, local work item ID, request ID, import status, failure reason, original link, and import time. Status write-back, processing-result reporting, and webhooks can be extended on the existing integration outbox/provider mechanisms.

---

## 25. Aone deploy branch auto-quit (Aone Deploy)

After a branch is merged and deleted, changes in the Aone CD pipeline do not quit automatically; the next "release version" fails with `CODE_PLATFORM_BRANCH_NOT_FOUND` and blocks subsequent stages. This API group views the configuration and manually triggers one round of the "deleted-branch auto-quit" inspection; the scheduled inspection is driven by `autowonder.aone-deploy.fixed-delay-ms`, with a Redis lock ensuring only one run across nodes.

| Method | Path | Access requirement | Description |
|------|------|------|------|
| GET | `/api/aone-deploy/config` | ADMIN | View the effective configuration (credentials masked) |
| POST | `/api/aone-deploy/stale-branch-quit/run` | ADMIN | Manually run one inspection round |

The feature is off by default (`enabled=false`) and in dry-run by default (`dry-run=true`). All endpoints, paths, and credentials come from `autowonder.aone-deploy.*` configuration; the code contains no environment addresses or secrets.

### GET /api/aone-deploy/config

Returns `ready` (whether all required items are present), `missingRequirements` (the missing-item list, e.g. `base-url`, `access-secret|credential-ref`, `quit-path`), `clientKey` (masked), `credentialConfigured` (whether the service secret is configured, boolean echo only), plus normalized runtime knobs such as `pipelineIds`, `protectedCrIds`, `protectedBranches`, `retryDelaysMs`, `quitBatchSize`, `probeTimeoutSeconds`, `lockTtlMs`. The service secret plaintext is never echoed under any circumstances.

### POST /api/aone-deploy/stale-branch-quit/run

| Parameter | Type | Required | Description |
|------|------|------|------|
| dryRun | boolean | No | Overrides the dry-run switch in configuration; when omitted, `autowonder.aone-deploy.dry-run` applies |

Successful response:

```json
{
  "executed": true,
  "dryRun": false,
  "repoUrl": "git@example.invalid:group/auto-wonder.git",
  "branchSnapshotAvailable": true,
  "scannedPipelines": 2,
  "scannedChanges": 41,
  "staleCount": 2,
  "plannedCount": 0,
  "quitCount": 2,
  "failedCount": 0,
  "protectedCount": 0,
  "keptCount": 38,
  "unknownCount": 1,
  "items": [
    { "pipelineId": 422, "crId": 35937385, "status": "INTG", "branch": "feat/xxx",
      "branchState": "MISSING", "decision": "QUIT", "reason": "Remote branch deleted", "success": true }
  ],
  "errors": []
}
```

`branchState` values: `EXISTS` (still on the remote), `MISSING` (confirmed deleted — the only state that gets quit), `UNKNOWN` (the change has no branch information; never guessed). `decision` values: `QUIT`, `PLANNED` (dry-run hit), `KEEP`, `PROTECTED` (hit the protected-change or protected-branch list), `SKIPPED`, `QUIT_FAILED`.

When not executed, `executed=false` and `skipReason` is `DISABLED` or `NOT_CONFIGURED` (the latter with `missingRequirements`). When the remote branch snapshot is unavailable, the round aborts immediately: `branchSnapshotAvailable=false`, `quitCount=0`, and no change is quit by mistake.

Every inspection round writes one audit log: module `INTEGRATION`, action `AONE_STALE_BRANCH_AUTO_QUIT`, targetType `aone_pipeline`, eventType `QUIT`, `DRY_RUN`, or `ABORTED`, with detail containing the counts and the actually quit `quitCrIds`.

---

## Access level quick reference

| Access requirement | Description |
|----------|------|
| Public | No login required |
| Login only | Requires a valid user session; independent of the current workspace access level |
| READ_ONLY | Requires the current user to be a valid workspace member |
| READ_WRITE | Requires the current member to be at least read-write |
| ADMIN | Requires the current member to be an administrator |
| Own resources | Notification read marks, creating/listing/revoking your own MCP tokens; not subject to the workspace level ladder |
